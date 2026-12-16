import {useEffect, useState} from 'react';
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
  XCircle,
} from 'lucide-react';
import {
  fetchProjectById,
  fetchSubtitlesText,
  startProjectRecapApi,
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
  const [retrying, setRetrying] = useState(false);
  const [retryError, setRetryError] = useState<string | null>(null);
  const [srtPreview, setSrtPreview] = useState<string | null>(null);
  const [showSrt, setShowSrt] = useState(false);

  const isRunning = Boolean(project && ACTIVE_STATUSES.has(project.status));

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
    }, 1500);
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

  async function handleRetry() {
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
        error instanceof Error ? error.message : 'Unable to retry pipeline.',
      );
    } finally {
      setRetrying(false);
    }
  }

  const voiceLabel =
    voices.find((v) => v.id === project?.settings.voiceId)?.label ??
    project?.settings.voiceId ??
    'Shoon (Female)';

  const canRetry = Boolean(
    project &&
      (project.status === 'error' ||
        project.status === 'blocked' ||
        project.status === 'uploaded' ||
        project.status === 'ready_for_render') &&
      !isRunning,
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl md:text-2xl font-bold text-white">Process</h1>
          <p className="text-xs md:text-sm text-slate-400">
            Live pipeline execution, Burmese recap segments, Nara Mini v1 audio, and SRT subtitles.
          </p>
        </div>

        <div className="flex items-center gap-2">
          {canRetry && (
            <button
              type="button"
              disabled={retrying}
              onClick={handleRetry}
              className="min-h-[44px] px-4 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap disabled:opacity-50"
            >
              <RefreshCw className="w-4 h-4" aria-hidden="true" />
              <span>
                {retrying
                  ? 'Starting...'
                  : project?.status === 'ready_for_render'
                    ? 'Re-run Pipeline'
                    : 'Retry'}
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
          className="rounded-xl bg-red-950/50 border border-red-700/70 p-4 text-sm text-red-200"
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
          <div className="space-y-1 text-sm">
            <p className="font-semibold text-red-100">
              {project.status === 'blocked' ? 'Pipeline Blocked' : 'Pipeline Error'}
            </p>
            <p className="text-red-200/90">{project.errorMessage}</p>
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
              Upload a video in Studio or open an existing project to start or inspect processing.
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
                  <dd className="font-medium text-cyan-300">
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

              <p className="text-xs text-slate-400 pt-1 leading-relaxed">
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

            {/* 7-Stage Pipeline Progress */}
            <div className="lg:col-span-7 rounded-2xl bg-[#0B1325] border border-slate-800/90 divide-y divide-slate-800/70">
              {project.pipelineStages.map((stage, idx) => {
                const hasMeasurableProgress =
                  typeof stage.progressCurrent === 'number' &&
                  typeof stage.progressTotal === 'number' &&
                  stage.progressTotal > 0;

                return (
                  <div
                    key={stage.id}
                    className="p-4 md:p-5 flex items-start justify-between gap-4"
                  >
                    <div className="flex items-start gap-3.5 min-w-0">
                      <StageIcon status={stage.status} />
                      <div className="space-y-1 min-w-0">
                        <p className="text-sm font-semibold text-white">
                          <span className="font-mono text-slate-400 mr-2">
                            {String(idx + 1).padStart(2, '0')}.
                          </span>
                          {stage.label}
                        </p>
                        <p className="text-xs md:text-sm text-slate-400 break-words">
                          {stage.detail}
                        </p>
                        {hasMeasurableProgress && (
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

          {/* Segment-Based Burmese Recap & Measured Audio Timing */}
          {project.segments.length > 0 && (
            <section className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-base md:text-lg font-semibold text-white">
                  Burmese Recap Segments ({project.segments.length})
                </h2>
                {project.storySummary && (
                  <p className="text-xs text-slate-400 max-w-2xl">
                    {project.storySummary}
                  </p>
                )}
              </div>

              <div className="rounded-2xl bg-[#0B1325] border border-slate-800/90 divide-y divide-slate-800/70">
                {project.segments.map((seg) => (
                  <div key={seg.id} className="p-4 md:p-5 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono text-slate-400">
                      <span>
                        Segment {seg.index + 1} · Source{' '}
                        {formatTimestampPrecise(seg.sourceStartSeconds)}–
                        {formatTimestampPrecise(seg.sourceEndSeconds)}
                      </span>
                      <span className="text-cyan-300">
                        Voiceover{' '}
                        {formatTimestampPrecise(seg.timelineStartSeconds)}–
                        {formatTimestampPrecise(seg.timelineEndSeconds)} (
                        {seg.audioDurationSeconds.toFixed(2)}s)
                      </span>
                    </div>

                    <p className="text-sm md:text-base text-white leading-relaxed">
                      {seg.burmeseText}
                    </p>

                    <p className="text-xs text-slate-400 leading-relaxed">
                      Source: {seg.originalTranscript}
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
                ))}
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
