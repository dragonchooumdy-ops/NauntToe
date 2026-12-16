import {useEffect, useRef, useState} from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Clock,
  Download,
  Film,
  FolderKanban,
  Loader2,
  RefreshCw,
  Video,
  XCircle,
} from 'lucide-react';
import {
  fetchProjectById,
  fetchSubtitlesText,
  renderProjectApi,
  startProjectRecapApi,
  verifyAndDownloadFinalMp4,
} from '../lib/api';
import {
  formatDuration,
  formatFileSize,
  formatTimestampPrecise,
  getStatusLabel,
} from '../lib/format';
import type {
  NaraVoiceOption,
  NavTab,
  PipelineStageStatus,
  RecapProject,
} from '../types/recap';

interface ProcessPageProps {
  project: RecapProject | null;
  voices: NaraVoiceOption[];
  onNavigate: (tab: NavTab) => void;
  onProjectUpdated: (project: RecapProject) => void;
}

const ACTIVE_STATUSES = new Set([
  'queued',
  'extracting_audio',
  'transcribing',
  'understanding',
  'scripting',
  'synthesizing',
  'subtitling',
  'rendering',
]);

function StageIcon({status}: {status: PipelineStageStatus}) {
  if (status === 'completed') {
    return (
      <CheckCircle2
        className="w-5 h-5 text-cyan-400 shrink-0 mt-0.5"
        aria-hidden="true"
      />
    );
  }
  if (status === 'in_progress') {
    return (
      <Loader2
        className="w-5 h-5 text-cyan-300 animate-spin shrink-0 mt-0.5"
        aria-hidden="true"
      />
    );
  }
  if (status === 'failed' || status === 'blocked') {
    return (
      <XCircle
        className="w-5 h-5 text-red-400 shrink-0 mt-0.5"
        aria-hidden="true"
      />
    );
  }
  return (
    <Clock
      className="w-5 h-5 text-slate-500 shrink-0 mt-0.5"
      aria-hidden="true"
    />
  );
}

function getStageBadgeText(status: PipelineStageStatus): string {
  switch (status) {
    case 'completed':
      return 'Complete';
    case 'in_progress':
      return 'Running';
    case 'failed':
      return 'Failed';
    case 'blocked':
      return 'Blocked';
    default:
      return 'Pending';
  }
}

export function ProcessPage({
  project,
  voices,
  onNavigate,
  onProjectUpdated,
}: ProcessPageProps) {
  const finalVideoRef = useRef<HTMLVideoElement | null>(null);
  const finalPlaybackTimeRef = useRef<number>(0);
  const lastPreviewUrlRef = useRef<string | null>(null);

  const [retrying, setRetrying] = useState(false);
  const [renderingOnly, setRenderingOnly] = useState(false);
  const [retryError, setRetryError] = useState<string | null>(null);
  const [downloadingMp4, setDownloadingMp4] = useState(false);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [finalPlaybackSeconds, setFinalPlaybackSeconds] = useState(0);
  const [srtPreview, setSrtPreview] = useState<string | null>(null);
  const [showSrt, setShowSrt] = useState(false);

  const isRunning = Boolean(project && ACTIVE_STATUSES.has(project.status));

  const finalPreviewSrc =
    project?.status === 'completed' && project.finalMp4Url
      ? `${project.finalMp4Url}?v=${encodeURIComponent(project.updatedAt)}`
      : null;

  // Reset stored final preview position only when switching projects or when final video is re-rendered
  useEffect(() => {
    if (lastPreviewUrlRef.current !== finalPreviewSrc) {
      lastPreviewUrlRef.current = finalPreviewSrc;
      finalPlaybackTimeRef.current = 0;
      setFinalPlaybackSeconds(0);
      setPreviewError(null);
      setDownloadError(null);
    }
  }, [finalPreviewSrc]);

  // Poll real backend pipeline progress while active
  useEffect(() => {
    if (!project || !isRunning) {
      return;
    }
    const timer = window.setInterval(() => {
      void fetchProjectById(project.id)
        .then((fresh) => onProjectUpdated(fresh))
        .catch(() => {
          // Keep polling quietly on transient hiccup
        });
    }, 1200);
    return () => window.clearInterval(timer);
  }, [project?.id, isRunning, onProjectUpdated]);

  // Load SRT preview when subtitles are created
  useEffect(() => {
    if (!project?.subtitleUrl) {
      setSrtPreview(null);
      return;
    }
    void fetchSubtitlesText(project.id)
      .then((text) => setSrtPreview(text))
      .catch(() => setSrtPreview(null));
  }, [project?.id, project?.subtitleUrl]);

  async function handleRetryFull() {
    if (!project) {
      return;
    }
    setRetrying(true);
    setRetryError(null);
    try {
      const res = await startProjectRecapApi(project.id, project.settings);
      onProjectUpdated(res.project);
    } catch (error) {
      setRetryError(
        error instanceof Error ? error.message : 'Unable to start pipeline.',
      );
    } finally {
      setRetrying(false);
    }
  }

  async function handleRenderOnly() {
    if (!project) {
      return;
    }
    setRenderingOnly(true);
    setRetryError(null);
    try {
      const res = await renderProjectApi(project.id, project.settings);
      onProjectUpdated(res.project);
    } catch (error) {
      setRetryError(
        error instanceof Error ? error.message : 'Unable to render final MP4.',
      );
    } finally {
      setRenderingOnly(false);
    }
  }

  async function handleDownloadFinalMp4() {
    if (!project?.finalDownloadUrl) {
      return;
    }
    setDownloadingMp4(true);
    setDownloadError(null);
    try {
      const asciiSlug =
        project.title
          .normalize('NFKD')
          .replace(/[^\x20-\x7E]/g, '')
          .replace(/[^a-zA-Z0-9_-]+/g, '_')
          .replace(/^_+|_+$/g, '') || 'nt_recap';
      await verifyAndDownloadFinalMp4(
        project.finalDownloadUrl,
        `${asciiSlug}_nt_recap.mp4`,
      );
    } catch (error) {
      setDownloadError(
        error instanceof Error ? error.message : 'MP4 download failed.',
      );
    } finally {
      setDownloadingMp4(false);
    }
  }

  const voiceLabel =
    voices.find((v) => v.id === project?.settings.voiceId)?.label ??
    project?.settings.voiceId ??
    'Shoon (Female)';

  const hasPart2Artifacts = Boolean(
    project?.combinedVoiceoverUrl && project.segments.length > 0,
  );

  const canRenderOnly = Boolean(
    project &&
      hasPart2Artifacts &&
      !isRunning &&
      (project.status === 'ready_for_render' ||
        project.status === 'completed' ||
        project.status === 'error'),
  );

  const canRetryFull = Boolean(
    project &&
      !isRunning &&
      (project.status === 'error' ||
        project.status === 'blocked' ||
        project.status === 'uploaded' ||
        project.status === 'ready_for_render' ||
        project.status === 'completed'),
  );

  const conflictSegments = (project?.segments ?? []).filter((s) => s.timingConflict);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-xl md:text-2xl font-bold text-white">Process</h1>
          <p className="text-xs md:text-sm text-slate-400">
            Live pipeline execution, MP4 rendering, final preview, and download.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canRenderOnly && (
            <button
              type="button"
              disabled={renderingOnly || retrying}
              onClick={handleRenderOnly}
              className="min-h-[44px] px-4 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap disabled:opacity-50"
            >
              <Video className="w-4 h-4" aria-hidden="true" />
              <span>
                {renderingOnly
                  ? 'Starting Render...'
                  : project?.status === 'completed'
                    ? 'Re-render MP4'
                    : project?.status === 'error'
                      ? 'Retry Render'
                      : 'Render MP4'}
              </span>
            </button>
          )}
          {canRetryFull && (
            <button
              type="button"
              disabled={retrying || renderingOnly}
              onClick={handleRetryFull}
              className="min-h-[44px] px-4 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap disabled:opacity-50"
            >
              <RefreshCw className="w-4 h-4" aria-hidden="true" />
              <span>
                {retrying
                  ? 'Starting...'
                  : project?.status === 'completed'
                    ? 'Re-run All'
                    : 'Retry All'}
              </span>
            </button>
          )}
          <button
            type="button"
            onClick={() => onNavigate('studio')}
            className="min-h-[44px] px-4 rounded-xl bg-[#0B1325] hover:bg-[#101C36] border border-slate-800 text-slate-200 text-sm font-medium inline-flex items-center gap-2 whitespace-nowrap"
          >
            <ArrowLeft className="w-4 h-4 text-cyan-400" aria-hidden="true" />
            <span>Back to Studio</span>
          </button>
        </div>
      </div>

      {retryError && (
        <div
          role="alert"
          className="rounded-xl bg-red-950/50 border border-red-700/70 p-4 text-sm text-red-200 break-words"
        >
          {retryError}
        </div>
      )}

      {project?.errorMessage && (
        <div
          role="alert"
          className="rounded-2xl bg-red-950/50 border border-red-700/70 p-4 flex items-start gap-3 text-red-200"
        >
          <AlertCircle className="w-5 h-5 text-red-400 shrink-0 mt-0.5" aria-hidden="true" />
          <div className="space-y-1 text-sm min-w-0">
            <p className="font-semibold text-red-100">
              {project.status === 'blocked' ? 'Pipeline Blocked' : 'Pipeline Error'}
            </p>
            <p className="text-red-200/90 break-words">{project.errorMessage}</p>
          </div>
        </div>
      )}

      {conflictSegments.length > 0 && (
        <div
          role="status"
          className="rounded-2xl bg-amber-950/40 border border-amber-700/60 p-4 flex items-start gap-3 text-amber-200"
        >
          <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
          <div className="space-y-1 text-xs md:text-sm min-w-0">
            <p className="font-semibold text-amber-100">
              Synchronization Notice ({conflictSegments.length} segment
              {conflictSegments.length > 1 ? 's' : ''})
            </p>
            <p className="text-amber-200/90 leading-relaxed">
              Spoken Myanmar narration exceeded the original scene window and was placed sequentially without overlapping other segments.
            </p>
          </div>
        </div>
      )}

      {!project ? (
        <div className="rounded-2xl bg-[#0B1325] border border-slate-800/90 p-6 md:p-8 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-white">
              No active project selected
            </h2>
            <p className="text-sm text-slate-400">
              Upload a video in Studio or open an existing project to inspect processing or preview the final MP4.
            </p>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => onNavigate('studio')}
              className="min-h-[44px] px-4 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-sm font-semibold whitespace-nowrap"
            >
              Open Studio
            </button>
            <button
              type="button"
              onClick={() => onNavigate('projects')}
              className="min-h-[44px] px-4 rounded-xl bg-[#101C36] hover:bg-[#16264A] border border-slate-700 text-slate-200 text-sm font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <FolderKanban className="w-4 h-4" aria-hidden="true" />
              <span>Projects</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-6">
          {/* MANDATORY FINAL MP4 PREVIEW & DOWNLOAD (when completed and FFprobe validated) */}
          {project.status === 'completed' && finalPreviewSrc && (
            <section
              aria-label="Final Rendered Video Preview"
              className="rounded-2xl bg-[#0B1325] border border-cyan-500/40 overflow-hidden"
            >
              <div className="px-4 py-3.5 md:px-5 border-b border-slate-800/80 flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="text-base md:text-lg font-semibold text-white">
                    Final Rendered Recap (MP4)
                  </h2>
                  <p className="text-xs text-cyan-300">
                    Synchronized Nara Mini v1 voiceover
                    {project.settings.subtitlesEnabled
                      ? ' + Myanmar Unicode subtitles'
                      : ''}{' '}
                    · Validated with FFprobe
                  </p>
                </div>

                <button
                  type="button"
                  disabled={downloadingMp4}
                  onClick={handleDownloadFinalMp4}
                  className="min-h-[46px] px-5 rounded-xl bg-blue-600 hover:bg-blue-500 active:bg-blue-700 disabled:opacity-50 text-white text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap focus-visible:outline-2 focus-visible:outline-cyan-400"
                >
                  <Download className="w-4 h-4 text-cyan-200" aria-hidden="true" />
                  <span>{downloadingMp4 ? 'Preparing Download...' : 'Download MP4'}</span>
                </button>
              </div>

              {downloadError && (
                <div
                  role="alert"
                  className="mx-4 mt-4 rounded-xl bg-red-950/50 border border-red-700/70 p-3.5 text-xs md:text-sm text-red-200 break-words"
                >
                  {downloadError}
                </div>
              )}

              {previewError ? (
                <div
                  role="alert"
                  className="m-4 rounded-xl bg-red-950/50 border border-red-700/70 p-4 text-sm text-red-200"
                >
                  {previewError}
                </div>
              ) : (
                <div className="w-full py-3 px-3 flex justify-center bg-[#0B1325]">
                  <div className="relative mx-auto w-[min(100%,calc(52dvh*9/16))] lg:w-[min(100%,calc(58dvh*9/16),320px)] aspect-[9/16] overflow-hidden rounded-xl">
                    <video
                      ref={finalVideoRef}
                      src={finalPreviewSrc}
                      controls
                      playsInline
                      preload="metadata"
                      onLoadedMetadata={() => {
                        const video = finalVideoRef.current;
                        if (
                          video &&
                          finalPlaybackTimeRef.current > 0 &&
                          Math.abs(video.currentTime - finalPlaybackTimeRef.current) > 0.4
                        ) {
                          try {
                            video.currentTime = finalPlaybackTimeRef.current;
                          } catch {
                            // ignore seek error on initial load
                          }
                        }
                      }}
                      onTimeUpdate={() => {
                        if (finalVideoRef.current) {
                          finalPlaybackTimeRef.current = finalVideoRef.current.currentTime;
                          setFinalPlaybackSeconds(finalVideoRef.current.currentTime);
                        }
                      }}
                      onError={() =>
                        setPreviewError(
                          'Unable to load final MP4 video preview in this browser. Try downloading the MP4 file directly.',
                        )
                      }
                      className="w-full h-full object-contain block"
                    />
                  </div>
                </div>
              )}

              <div className="px-4 py-3 md:px-5 bg-[#0B1325] border-t border-slate-800/80 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-300 font-mono">
                <span>
                  {formatDuration(finalPlaybackSeconds)} /{' '}
                  {project.finalVideoDurationSeconds
                    ? formatDuration(project.finalVideoDurationSeconds)
                    : '--:--'}
                </span>
                <div className="flex flex-wrap items-center gap-2 text-slate-400">
                  {project.finalWidth && project.finalHeight && (
                    <span>
                      {project.finalWidth}×{project.finalHeight}
                    </span>
                  )}
                  {project.finalFileSize ? (
                    <span>· {formatFileSize(project.finalFileSize)}</span>
                  ) : null}
                  {project.finalVideoCodec && project.finalAudioCodec && (
                    <span>
                      · {project.finalVideoCodec.toUpperCase()} /{' '}
                      {project.finalAudioCodec.toUpperCase()}
                    </span>
                  )}
                </div>
              </div>
            </section>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Active Project Summary */}
            <div className="lg:col-span-5 rounded-2xl bg-[#0B1325] border border-slate-800/90 p-5 space-y-4">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-xl bg-[#101C36] border border-slate-800 flex items-center justify-center shrink-0">
                  <Film className="w-5 h-5 text-cyan-400" aria-hidden="true" />
                </div>
                <div className="min-w-0 space-y-1">
                  <h2 className="text-base font-semibold text-white truncate">
                    {project.title}
                  </h2>
                  <p className="text-xs text-slate-400 font-mono truncate">
                    {project.filename} · {formatFileSize(project.fileSize)} ·{' '}
                    {project.durationSeconds > 0
                      ? formatDuration(project.durationSeconds)
                      : '--:--'}
                  </p>
                </div>
              </div>

              <div className="h-px bg-slate-800/80" />

              <dl className="space-y-2.5 text-sm">
                <div className="flex justify-between gap-4">
                  <dt className="text-slate-400">Status</dt>
                  <dd className="font-medium text-cyan-300 text-right">
                    {getStatusLabel(project.status)}
                  </dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt className="text-slate-400">Language</dt>
                  <dd className="text-slate-100">Myanmar</dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt className="text-slate-400">TTS Engine</dt>
                  <dd className="text-slate-100">Nara Mini v1</dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt className="text-slate-400">Voice</dt>
                  <dd className="text-slate-100 text-right">{voiceLabel}</dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt className="text-slate-400">Subtitles</dt>
                  <dd className="text-slate-100">
                    {project.settings.subtitlesEnabled
                      ? `Enabled (${project.settings.subtitleFontSize})`
                      : 'Disabled'}
                  </dd>
                </div>
              </dl>

              <p className="text-xs text-slate-400 pt-1 leading-relaxed break-words">
                {project.statusNote}
              </p>

              {/* Combined Synchronized Voiceover Preview & SRT Download */}
              {(project.combinedVoiceoverUrl || project.subtitleUrl) && (
                <div className="pt-2 space-y-3 border-t border-slate-800/80">
                  {project.combinedVoiceoverUrl && (
                    <div className="space-y-1.5">
                      <p className="text-xs font-medium text-slate-300">
                        Synchronized Burmese Voiceover Track
                      </p>
                      <audio
                        controls
                        src={project.combinedVoiceoverUrl}
                        className="w-full h-10"
                      />
                    </div>
                  )}

                  {project.subtitleUrl && (
                    <div className="flex flex-wrap items-center gap-2">
                      <a
                        href={`${project.subtitleUrl}?download=1`}
                        className="min-h-[42px] px-3.5 rounded-xl bg-[#101C36] hover:bg-[#16264A] border border-slate-700 text-cyan-300 text-xs font-medium inline-flex items-center gap-1.5"
                      >
                        <Download className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Download SRT</span>
                      </a>
                      <button
                        type="button"
                        onClick={() => setShowSrt((v) => !v)}
                        className="min-h-[42px] px-3.5 rounded-xl bg-[#101C36] hover:bg-[#16264A] border border-slate-800 text-slate-200 text-xs font-medium"
                      >
                        {showSrt ? 'Hide SRT' : 'View SRT'}
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* 12-Stage Pipeline Progress (Part 2 AI + Part 3 FFmpeg Render & Validation) */}
            <div className="lg:col-span-7 rounded-2xl bg-[#0B1325] border border-slate-800/90 divide-y divide-slate-800/70">
              {project.pipelineStages.map((stage, idx) => {
                const isPercentProgress =
                  stage.id === 'encode_mp4' &&
                  typeof stage.progressCurrent === 'number' &&
                  stage.progressTotal === 100;
                const hasSegmentProgress =
                  stage.id !== 'encode_mp4' &&
                  typeof stage.progressCurrent === 'number' &&
                  typeof stage.progressTotal === 'number' &&
                  stage.progressTotal > 0;

                return (
                  <div
                    key={stage.id}
                    className="p-4 md:p-5 flex items-start justify-between gap-4"
                  >
                    <div className="flex items-start gap-3.5 min-w-0 flex-1">
                      <StageIcon status={stage.status} />
                      <div className="space-y-1.5 min-w-0 flex-1">
                        <p className="text-sm font-semibold text-white">
                          <span className="font-mono text-slate-400 mr-2">
                            {String(idx + 1).padStart(2, '0')}.
                          </span>
                          {stage.label}
                        </p>
                        <p className="text-xs md:text-sm text-slate-400 break-words">
                          {stage.detail}
                        </p>
                        {isPercentProgress && stage.status === 'in_progress' && (
                          <div className="space-y-1 pt-0.5 max-w-xs">
                            <div className="h-1.5 w-full bg-slate-800 rounded-full overflow-hidden">
                              <div
                                className="h-full bg-cyan-400 transition-all duration-200"
                                style={{width: `${stage.progressCurrent}%`}}
                              />
                            </div>
                          </div>
                        )}
                        {hasSegmentProgress && (
                          <p className="text-xs font-mono text-cyan-300">
                            {stage.progressCurrent} / {stage.progressTotal} segments
                          </p>
                        )}
                      </div>
                    </div>

                    <span
                      className={`text-xs font-medium whitespace-nowrap shrink-0 ${
                        stage.status === 'completed'
                          ? 'text-cyan-300'
                          : stage.status === 'in_progress'
                            ? 'text-blue-300'
                            : stage.status === 'failed' || stage.status === 'blocked'
                              ? 'text-red-300'
                              : 'text-slate-500'
                      }`}
                    >
                      {getStageBadgeText(stage.status)}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          {/* SRT Preview Box */}
          {showSrt && srtPreview && (
            <div className="rounded-2xl bg-[#0B1325] border border-slate-800/90 p-5 space-y-3">
              <h3 className="text-sm font-semibold text-white">
                Myanmar Unicode SRT Subtitles
              </h3>
              <pre className="text-xs font-mono text-slate-200 bg-[#060B16] border border-slate-800 rounded-xl p-4 overflow-x-auto whitespace-pre-wrap">
                {srtPreview}
              </pre>
            </div>
          )}

          {/* Segment-Based Burmese Dialogue & Measured Audio Timing */}
          {project.segments.length > 0 && (
            <section className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-base md:text-lg font-semibold text-white">
                  Burmese Dialogue Segments ({project.segments.length})
                </h2>
                {project.storySummary && (
                  <p className="text-xs text-slate-400 max-w-2xl">
                    {project.storySummary}
                  </p>
                )}
              </div>

              <div className="rounded-2xl bg-[#0B1325] border border-slate-800/90 divide-y divide-slate-800/70">
                {project.segments.map((seg) => {
                  const origDur =
                    seg.originalDurationSeconds ??
                    Math.max(0, seg.sourceEndSeconds - seg.sourceStartSeconds);
                  return (
                    <div key={seg.id} className="p-4 md:p-5 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono text-slate-400">
                        <span>
                          Segment {seg.index + 1}
                          {seg.speakerId ? ` · Speaker ${seg.speakerId}` : ''} · Original{' '}
                          {formatTimestampPrecise(seg.sourceStartSeconds)}–
                          {formatTimestampPrecise(seg.sourceEndSeconds)} ({origDur.toFixed(2)}s)
                        </span>
                        <span className="text-cyan-300">
                          Voiceover{' '}
                          {formatTimestampPrecise(seg.timelineStartSeconds)}–
                          {formatTimestampPrecise(seg.timelineEndSeconds)} (
                          {seg.audioDurationSeconds.toFixed(2)}s)
                          {seg.rewriteAttempts && seg.rewriteAttempts > 0
                            ? ` · ${seg.rewriteAttempts} concise fit`
                            : ''}
                          {seg.compressionRatioApplied && seg.compressionRatioApplied > 1.01
                            ? ` · ${seg.compressionRatioApplied.toFixed(2)}x tempo`
                            : ''}
                        </span>
                      </div>

                      <p className="text-sm md:text-base text-white leading-relaxed">
                        {seg.burmeseText}
                      </p>

                      <p className="text-xs text-slate-400 leading-relaxed">
                        Original Dialogue: {seg.originalTranscript}
                      </p>

                      {seg.timingConflict && seg.timingNote && (
                        <p className="text-xs text-amber-300 flex items-start gap-1.5">
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                          <span>{seg.timingNote}</span>
                        </p>
                      )}

                      {seg.audioUrl && (
                        <audio
                          controls
                          preload="none"
                          src={seg.audioUrl}
                          className="w-full max-w-md h-9"
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
}

