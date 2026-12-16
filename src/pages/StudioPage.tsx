import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
} from 'react';
import {
  AlertCircle,
  Check,
  Film,
  Play,
  RefreshCw,
  Trash2,
  Upload,
} from 'lucide-react';
import {updateProjectApi, uploadVideoProject} from '../lib/api';
import {
  formatDuration,
  formatFileSize,
} from '../lib/format';
import {
  computeRenderedVideoRect,
  computeSubtitleMetrics,
  wrapMyanmarSubtitleLinesShared,
} from '../../shared/subtitleLayout';
import {convertUnicodeToZawgyiSafe} from '../../shared/zawgyi';
import type {
  NaraVoiceOption,
  RecapProject,
  StudioSettings,
  SubtitleColor,
  SubtitleFontSize,
} from '../types/recap';

interface StudioPageProps {
  activeProject: RecapProject | null;
  settings: StudioSettings;
  voices: NaraVoiceOption[];
  onSettingsChange: (next: StudioSettings) => void;
  onProjectSaved: (project: RecapProject) => void;
  onProjectCleared: () => void;
  onStartRecap: (project: RecapProject) => Promise<void>;
}

const ALLOWED_EXTENSIONS = ['.mp4', '.mov'];
const MAX_CLIENT_BYTES = 500 * 1024 * 1024;

const SUBTITLE_COLOR_OPTIONS: Array<{
  value: SubtitleColor;
  label: string;
}> = [
  {value: '#FFFFFF', label: 'White'},
  {value: '#FACC15', label: 'Warm Yellow'},
  {value: '#67E8F9', label: 'Soft Cyan'},
];

const SUBTITLE_SIZE_OPTIONS: Array<{
  value: SubtitleFontSize;
  label: string;
}> = [
  {value: 'small', label: 'Small'},
  {value: 'medium', label: 'Medium'},
  {value: 'large', label: 'Large'},
];

export function StudioPage({
  activeProject,
  settings,
  voices,
  onSettingsChange,
  onProjectSaved,
  onProjectCleared,
  onStartRecap,
}: StudioPageProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const previewBoxRef = useRef<HTMLDivElement | null>(null);
  const preservedTimeRef = useRef<number>(0);
  const settingsSyncTimerRef = useRef<number | null>(null);

  const [localBlobUrl, setLocalBlobUrl] = useState<string | null>(null);
  const [localFileMeta, setLocalFileMeta] = useState<{
    filename: string;
    fileSize: number;
    durationSeconds: number;
  } | null>(null);
  const [videoIntrinsicSize, setVideoIntrinsicSize] = useState<{
    width: number;
    height: number;
  }>({width: 720, height: 1280});
  const [previewBoxSize, setPreviewBoxSize] = useState<{
    width: number;
    height: number;
  }>({width: 240, height: 427});

  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [startingRecap, setStartingRecap] = useState(false);
  const [removingVideo, setRemovingVideo] = useState(false);
  const [playbackTime, setPlaybackTime] = useState(0);

  // Clean up object URL on unmount or replacement
  useEffect(() => {
    return () => {
      if (localBlobUrl) {
        URL.revokeObjectURL(localBlobUrl);
      }
    };
  }, [localBlobUrl]);

  // If user switches to a different saved project from Projects/Home, clear stale local blob
  useEffect(() => {
    if (!activeProject) {
      return;
    }
    if (localFileMeta && localFileMeta.filename !== activeProject.filename) {
      if (localBlobUrl) {
        URL.revokeObjectURL(localBlobUrl);
      }
      setLocalBlobUrl(null);
      setLocalFileMeta(null);
      preservedTimeRef.current = 0;
    }
  }, [activeProject?.id]);

  // Measure the 9:16 preview box dynamically so video-relative subtitle sizing matches rendered MP4 1:1
  useEffect(() => {
    const el = previewBoxRef.current;
    if (!el) {
      return;
    }
    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setPreviewBoxSize({width: rect.width, height: rect.height});
      }
    };
    updateSize();
    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(updateSize);
      observer.observe(el);
      return () => observer.disconnect();
    }
    window.addEventListener('resize', updateSize);
    return () => window.removeEventListener('resize', updateSize);
  }, [localBlobUrl, activeProject?.id]);

  // Preserve playback position cleanly across any settings re-render
  useEffect(() => {
    const video = videoRef.current;
    if (!video) {
      return;
    }
    if (
      preservedTimeRef.current > 0 &&
      Math.abs(video.currentTime - preservedTimeRef.current) > 0.4
    ) {
      try {
        video.currentTime = preservedTimeRef.current;
      } catch {
        // Ignore if metadata not loaded yet
      }
    }
  }, [settings]);

  // Debounce backend settings sync when a saved project is active
  function handleSettingsUpdate(patch: Partial<StudioSettings>) {
    if (videoRef.current) {
      preservedTimeRef.current = videoRef.current.currentTime;
    }
    const next = {...settings, ...patch};
    onSettingsChange(next);

    if (activeProject) {
      if (settingsSyncTimerRef.current) {
        window.clearTimeout(settingsSyncTimerRef.current);
      }
      const projectId = activeProject.id;
      settingsSyncTimerRef.current = window.setTimeout(() => {
        void updateProjectApi(projectId, {settings: next})
          .then((updated) => onProjectSaved(updated))
          .catch(() => {
            // Non-blocking background sync
          });
      }, 300);
    }
  }

  function validateSelectedFile(file: File): string | null {
    const lowerName = file.name.toLowerCase();
    const hasValidExt = ALLOWED_EXTENSIONS.some((ext) => lowerName.endsWith(ext));
    if (!hasValidExt) {
      return `Unsupported file "${file.name}". Please select an MP4 (.mp4) or MOV (.mov) video.`;
    }
    if (file.size <= 0) {
      return 'The selected video file appears to be empty (0 bytes).';
    }
    if (file.size > MAX_CLIENT_BYTES) {
      return 'Video exceeds the 500 MB upload limit for this workspace.';
    }
    if (
      file.type &&
      !['video/mp4', 'video/quicktime', 'video/x-m4v', 'application/octet-stream'].includes(
        file.type.toLowerCase(),
      )
    ) {
      return `Unsupported video type (${file.type}). Only MP4 and MOV videos are supported.`;
    }
    return null;
  }

  async function processSelectedFile(file: File) {
    setUploadError(null);
    const validationError = validateSelectedFile(file);
    if (validationError) {
      setUploadError(validationError);
      return;
    }

    if (localBlobUrl) {
      URL.revokeObjectURL(localBlobUrl);
    }
    const objectUrl = URL.createObjectURL(file);
    preservedTimeRef.current = 0;
    setPlaybackTime(0);
    setLocalBlobUrl(objectUrl);
    setLocalFileMeta({
      filename: file.name,
      fileSize: file.size,
      durationSeconds: 0,
    });
    setUploadProgress(0);

    try {
      const saved = await uploadVideoProject(file, settings, {
        replaceProjectId: activeProject?.id ?? null,
        onProgress: (pct) => setUploadProgress(pct),
      });
      setUploadProgress(null);
      onProjectSaved(saved);
    } catch (error) {
      setUploadProgress(null);
      setUploadError(
        error instanceof Error ? error.message : 'Unable to upload selected video.',
      );
    }
  }

  function handleFileInputChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (file) {
      void processSelectedFile(file);
    }
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setIsDragging(false);
    const file = event.dataTransfer.files?.[0];
    if (file) {
      void processSelectedFile(file);
    }
  }

  function handleRemoveVideo() {
    setRemovingVideo(true);
    setUploadError(null);
    setUploadProgress(null);
    preservedTimeRef.current = 0;
    setPlaybackTime(0);
    setVideoIntrinsicSize({width: 720, height: 1280});
    if (localBlobUrl) {
      URL.revokeObjectURL(localBlobUrl);
    }
    setLocalBlobUrl(null);
    setLocalFileMeta(null);
    onProjectCleared();
    setRemovingVideo(false);
  }

  function handleLoadedMetadata() {
    const video = videoRef.current;
    if (!video) {
      return;
    }
    if (video.videoWidth > 0 && video.videoHeight > 0) {
      setVideoIntrinsicSize({
        width: video.videoWidth,
        height: video.videoHeight,
      });
    }
    const duration = Number.isFinite(video.duration) ? video.duration : 0;
    if (duration > 0) {
      setLocalFileMeta((prev) => (prev ? {...prev, durationSeconds: duration} : prev));
      if (activeProject && activeProject.durationSeconds <= 0) {
        void updateProjectApi(activeProject.id, {durationSeconds: duration})
          .then((updated) => onProjectSaved(updated))
          .catch(() => {});
      }
    }
  }

  async function handleStartClick() {
    if (!activeProject || uploadProgress !== null) {
      return;
    }
    setStartingRecap(true);
    setUploadError(null);
    try {
      await onStartRecap(activeProject);
    } catch (error) {
      setUploadError(
        error instanceof Error ? error.message : 'Unable to start recap queue.',
      );
    } finally {
      setStartingRecap(false);
    }
  }

  const activeVideoSrc = localBlobUrl ?? activeProject?.videoUrl ?? null;
  const displayFilename = localFileMeta?.filename ?? activeProject?.filename ?? null;
  const displaySize = localFileMeta?.fileSize ?? activeProject?.fileSize ?? 0;
  const displayDuration =
    (localFileMeta?.durationSeconds ?? 0) > 0
      ? localFileMeta!.durationSeconds
      : activeProject?.durationSeconds ?? 0;

  const hasVideo = Boolean(activeVideoSrc);

  const renderedVideoRect = computeRenderedVideoRect(
    previewBoxSize.width,
    previewBoxSize.height,
    videoIntrinsicSize.width,
    videoIntrinsicSize.height,
  );
  const subtitleMetrics = computeSubtitleMetrics(
    renderedVideoRect.width,
    renderedVideoRect.height,
    settings.subtitleFontSize,
  );
  const sampleSubtitleRaw =
    activeProject?.segments?.[0]?.burmeseText?.trim() ||
    'မြန်မာစာတန်းထိုး နမူနာ ဖြစ်ပါတယ်။ ဗီဒီယိုဘောင်အတွင်း အတိအကျ ပြသပေးနေပါတယ်။';
  const wrappedPreviewSubtitle = convertUnicodeToZawgyiSafe(
    wrapMyanmarSubtitleLinesShared(
      sampleSubtitleRaw,
      subtitleMetrics.maxGraphemesPerLine,
      4,
    ),
  );

  return (
    <div className="space-y-6">
      {/* Hidden native file input supporting Android & Desktop MP4/MOV pickers */}
      <input
        ref={fileInputRef}
        type="file"
        accept="video/mp4,video/quicktime,.mp4,.mov"
        onChange={handleFileInputChange}
        className="sr-only"
        aria-label="Select MP4 or MOV video file"
      />

      {/* Page Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl md:text-2xl font-bold text-white">Studio</h1>
          <p className="text-xs md:text-sm text-slate-400">
            Select a video, configure Myanmar narration, then press Start Recap.
          </p>
        </div>

        {hasVideo && (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={uploadProgress !== null}
              className="min-h-[44px] px-3.5 rounded-xl bg-[#0E1930] hover:bg-[#162547] border border-slate-700/80 text-slate-200 text-xs md:text-sm font-medium inline-flex items-center gap-1.5 transition-colors disabled:opacity-50 whitespace-nowrap"
            >
              <RefreshCw className="w-4 h-4 text-cyan-400" aria-hidden="true" />
              <span>Replace</span>
            </button>
            <button
              type="button"
              onClick={handleRemoveVideo}
              disabled={removingVideo || uploadProgress !== null}
              className="min-h-[44px] px-3.5 rounded-xl bg-[#0E1930] hover:bg-red-950/60 border border-slate-700/80 hover:border-red-800/70 text-slate-300 hover:text-red-200 text-xs md:text-sm font-medium inline-flex items-center gap-1.5 transition-colors disabled:opacity-50 whitespace-nowrap"
            >
              <Trash2 className="w-4 h-4" aria-hidden="true" />
              <span>Remove</span>
            </button>
          </div>
        )}
      </div>

      {/* Upload / Validation Error Banner */}
      {uploadError && (
        <div
          role="alert"
          className="rounded-xl bg-red-950/50 border border-red-700/70 p-4 flex items-start gap-3 text-red-200"
        >
          <AlertCircle className="w-5 h-5 text-red-400 shrink-0 mt-0.5" aria-hidden="true" />
          <div className="text-sm space-y-0.5">
            <p className="font-semibold text-red-100">Video selection error</p>
            <p className="text-red-200/90">{uploadError}</p>
          </div>
        </div>
      )}

      {/* Workspace Split: Sticky Preview + Independently Scrolling Settings */}
      <div className="lg:grid lg:grid-cols-12 lg:gap-8 lg:items-start">
        {/* STICKY VIDEO PREVIEW — No ancestor overflow:hidden so sticky stays rock-solid */}
        <section
          aria-label="Video Preview"
          className="sticky top-[52px] md:top-[64px] lg:top-20 z-20 lg:col-span-7 -mx-4 px-4 pt-2 pb-3 lg:mx-0 lg:px-0 lg:pt-0 lg:pb-0 bg-[#060B16] border-b border-slate-800/90 lg:border-b-0"
        >
          {hasVideo && activeVideoSrc ? (
            <div className="rounded-2xl bg-[#0B1325] border border-slate-800/90 overflow-hidden">
              {/* True 9:16 Portrait Preview Frame — No black sidebars, exact full-frame fill for 9:16, object-contain otherwise */}
              <div className="w-full py-2 px-2 flex justify-center bg-[#0B1325]">
                <div
                  ref={previewBoxRef}
                  className="relative mx-auto w-[min(100%,calc(44dvh*9/16))] lg:w-[min(100%,calc(56dvh*9/16),320px)] aspect-[9/16] overflow-hidden rounded-xl"
                >
                  <video
                    ref={videoRef}
                    src={activeVideoSrc}
                    controls
                    playsInline
                    preload="metadata"
                    onLoadedMetadata={handleLoadedMetadata}
                    onTimeUpdate={() => {
                      if (videoRef.current) {
                        preservedTimeRef.current = videoRef.current.currentTime;
                        setPlaybackTime(videoRef.current.currentTime);
                      }
                    }}
                    onError={() =>
                      setUploadError(
                        'This browser could not decode the selected video codec. Try a standard H.264 MP4 file.',
                      )
                    }
                    className="w-full h-full object-contain block"
                  />

                  {/* Video-frame-locked subtitle overlay using exact normalized coordinates & transparent outline */}
                  {settings.subtitlesEnabled && (
                    <div
                      style={{
                        left: `${renderedVideoRect.left}px`,
                        top: `${renderedVideoRect.top}px`,
                        width: `${renderedVideoRect.width}px`,
                        height: `${renderedVideoRect.height}px`,
                      }}
                      className="pointer-events-none absolute overflow-hidden"
                    >
                      <div
                        style={{
                          left: `${subtitleMetrics.marginXNorm * 100}%`,
                          right: `${subtitleMetrics.marginXNorm * 100}%`,
                          bottom: `${subtitleMetrics.marginBottomNorm * 100}%`,
                          maxHeight: '80%',
                        }}
                        className="absolute flex justify-center overflow-hidden"
                      >
                        <span
                          style={{
                            color: settings.subtitleColor,
                            fontFamily: "'Zawgyi-One', sans-serif",
                            fontWeight: 400,
                            fontSize: `${subtitleMetrics.fontSizePx}px`,
                            lineHeight: subtitleMetrics.lineHeight,
                            backgroundColor: 'transparent',
                            paintOrder: 'stroke fill',
                            WebkitTextStroke: `${(subtitleMetrics.outlinePx * 1.9).toFixed(2)}px #000000`,
                            textShadow: `0 ${subtitleMetrics.shadowPx.toFixed(1)}px ${(subtitleMetrics.shadowPx * 2).toFixed(1)}px rgba(0, 0, 0, 0.75)`,
                          }}
                          className="max-w-full font-normal text-center whitespace-pre-line break-words select-none"
                        >
                          {wrappedPreviewSubtitle}
                        </span>
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* File Metadata Strip */}
              <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-2 bg-[#0B1325] border-t border-slate-800/80">
                <div className="flex items-center gap-2 min-w-0">
                  <Film className="w-4 h-4 text-cyan-400 shrink-0" aria-hidden="true" />
                  <span className="text-xs md:text-sm font-medium text-white truncate">
                    {displayFilename}
                  </span>
                </div>

                <div className="flex items-center gap-2 text-xs text-slate-300 font-mono shrink-0">
                  <span>
                    {videoIntrinsicSize.width}×{videoIntrinsicSize.height}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>{formatFileSize(displaySize)}</span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {formatDuration(playbackTime)} /{' '}
                    {displayDuration > 0 ? formatDuration(displayDuration) : '--:--'}
                  </span>
                </div>
              </div>

              {/* Upload progress bar */}
              {uploadProgress !== null && (
                <div className="px-4 pb-3 bg-[#0B1325]">
                  <div className="flex items-center justify-between text-xs text-cyan-300 mb-1.5">
                    <span>Uploading to Studio workspace...</span>
                    <span className="font-mono">{uploadProgress}%</span>
                  </div>
                  <div className="h-1.5 w-full bg-slate-800 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-cyan-400 transition-all duration-150"
                      style={{width: `${uploadProgress}%`}}
                    />
                  </div>
                </div>
              )}
            </div>
          ) : (
            /* Video Selection Dropzone */
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={handleDrop}
              className={`rounded-2xl border-2 border-dashed p-6 md:p-10 text-center transition-colors ${
                isDragging
                  ? 'border-cyan-400 bg-blue-950/40'
                  : 'border-slate-700/90 bg-[#0B1325]'
              }`}
            >
              <div className="max-w-sm mx-auto space-y-4">
                <div className="w-12 h-12 rounded-2xl bg-[#101C36] border border-slate-700/80 mx-auto flex items-center justify-center">
                  <Upload className="w-6 h-6 text-cyan-400" aria-hidden="true" />
                </div>

                <div className="space-y-1.5">
                  <h2 className="text-base md:text-lg font-semibold text-white">
                    Select a movie clip
                  </h2>
                  <p className="text-xs md:text-sm text-slate-400">
                    Supports MP4 and MOV files up to 500 MB. Processing starts only when you press Start Recap.
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="min-h-[48px] px-6 rounded-xl bg-blue-600 hover:bg-blue-500 active:bg-blue-700 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors focus-visible:outline-2 focus-visible:outline-cyan-400"
                >
                  <Upload className="w-4 h-4 text-cyan-200" aria-hidden="true" />
                  <span>Choose Video from Device</span>
                </button>
              </div>
            </div>
          )}
        </section>

        {/* ESSENTIAL SETTINGS — Scrolls cleanly below/beside sticky preview */}
        <section
          aria-label="Recap Settings"
          className="lg:col-span-5 mt-5 lg:mt-0 space-y-5"
        >
          <div className="rounded-2xl bg-[#0B1325] border border-slate-800/90 p-5 space-y-6">
            <h2 className="text-base font-semibold text-white">
              Recap Settings
            </h2>

            {/* Recap Language (Myanmar) & TTS Engine (Nara Mini v1) */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-400">
                  Recap Language
                </label>
                <div className="min-h-[44px] px-3.5 rounded-xl bg-[#101C36] border border-slate-800 flex items-center justify-between text-sm text-white">
                  <span>Myanmar</span>
                  <span className="text-xs font-mono text-cyan-400">my</span>
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-400">
                  TTS Engine
                </label>
                <div className="min-h-[44px] px-3.5 rounded-xl bg-[#101C36] border border-slate-800 flex items-center justify-between text-sm text-white">
                  <span>Nara Mini v1</span>
                  <span className="text-xs font-mono text-cyan-400">Locked</span>
                </div>
              </div>
            </div>

            {/* Verified Nara Voice Selection */}
            <div className="space-y-2">
              <label
                htmlFor="studio-nara-voice"
                className="block text-xs font-medium text-slate-400"
              >
                Verified Nara Voice
              </label>
              <select
                id="studio-nara-voice"
                value={settings.voiceId}
                onChange={(e) => handleSettingsUpdate({voiceId: e.target.value})}
                className="w-full min-h-[46px] px-3.5 rounded-xl bg-[#101C36] border border-slate-700/80 text-sm text-white focus:border-cyan-400 focus:outline-none"
              >
                {voices.map((voice) => (
                  <option key={voice.id} value={voice.id}>
                    {voice.label} — {voice.language}
                  </option>
                ))}
              </select>
              <p className="text-xs text-slate-400">
                {voices.find((v) => v.id === settings.voiceId)?.description ??
                  'Select a verified Nara Mini v1 Myanmar voice.'}
              </p>
            </div>

            {/* Speech Speed (Nara Mini v1 uses model-controlled natural pacing) */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-400">
                  Speech Speed
                </span>
                <span className="text-xs font-mono text-cyan-300">
                  1.00x (Model-controlled)
                </span>
              </div>
              <p className="text-xs text-slate-400">
                Nara Mini v1 uses natural model pacing without synthetic audio stretching.
              </p>
            </div>

            <div className="h-px bg-slate-800/80" />

            {/* Subtitles Enable / Disable */}
            <div className="flex items-center justify-between gap-4">
              <div>
                <p className="text-sm font-medium text-white">Subtitles</p>
                <p className="text-xs text-slate-400">
                  Burn Myanmar subtitles into the recap video
                </p>
              </div>

              <button
                type="button"
                role="switch"
                aria-checked={settings.subtitlesEnabled}
                onClick={() =>
                  handleSettingsUpdate({
                    subtitlesEnabled: !settings.subtitlesEnabled,
                  })
                }
                className={`relative inline-flex h-8 w-14 shrink-0 items-center rounded-full border transition-colors focus-visible:outline-2 focus-visible:outline-cyan-400 ${
                  settings.subtitlesEnabled
                    ? 'bg-cyan-500 border-cyan-400'
                    : 'bg-slate-800 border-slate-700'
                }`}
              >
                <span className="sr-only">Toggle subtitles</span>
                <span
                  className={`inline-block h-6 w-6 transform rounded-full bg-white transition-transform ${
                    settings.subtitlesEnabled ? 'translate-x-7' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>

            {/* Subtitle Font Size & Color (visible & interactive when enabled, disabled styling otherwise) */}
            <div
              className={`space-y-5 transition-opacity ${
                settings.subtitlesEnabled ? 'opacity-100' : 'opacity-45 pointer-events-none'
              }`}
            >
              {/* Basic Subtitle Font Size */}
              <div className="space-y-2">
                <span className="block text-xs font-medium text-slate-400">
                  Subtitle Font Size
                </span>
                <div className="grid grid-cols-3 gap-2">
                  {SUBTITLE_SIZE_OPTIONS.map((option) => {
                    const active = settings.subtitleFontSize === option.value;
                    return (
                      <button
                        key={option.value}
                        type="button"
                        onClick={() =>
                          handleSettingsUpdate({subtitleFontSize: option.value})
                        }
                        className={`min-h-[44px] rounded-xl text-xs md:text-sm font-medium border transition-colors ${
                          active
                            ? 'bg-blue-600/25 border-cyan-400 text-cyan-200'
                            : 'bg-[#101C36] border-slate-800 text-slate-300 hover:border-slate-700'
                        }`}
                      >
                        {option.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Subtitle Text Color */}
              <div className="space-y-2">
                <span className="block text-xs font-medium text-slate-400">
                  Subtitle Text Color
                </span>
                <div className="grid grid-cols-3 gap-2">
                  {SUBTITLE_COLOR_OPTIONS.map((option) => {
                    const active = settings.subtitleColor === option.value;
                    return (
                      <button
                        key={option.value}
                        type="button"
                        onClick={() =>
                          handleSettingsUpdate({subtitleColor: option.value})
                        }
                        className={`min-h-[44px] px-2.5 rounded-xl text-xs font-medium border inline-flex items-center justify-center gap-2 transition-colors ${
                          active
                            ? 'bg-blue-600/25 border-cyan-400 text-white'
                            : 'bg-[#101C36] border-slate-800 text-slate-300 hover:border-slate-700'
                        }`}
                      >
                        <span
                          className="w-3.5 h-3.5 rounded-full border border-slate-600 shrink-0"
                          style={{backgroundColor: option.value}}
                          aria-hidden="true"
                        />
                        <span className="truncate">{option.label}</span>
                        {active && (
                          <Check className="w-3.5 h-3.5 text-cyan-400 shrink-0" aria-hidden="true" />
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>

          {/* Primary Start Recap CTA */}
          <div className="rounded-2xl bg-[#0B1325] border border-slate-800/90 p-5 space-y-3">
            <button
              type="button"
              disabled={!activeProject || uploadProgress !== null || startingRecap}
              onClick={handleStartClick}
              className="w-full min-h-[50px] px-6 rounded-xl bg-blue-600 hover:bg-blue-500 active:bg-blue-700 disabled:bg-slate-800 disabled:text-slate-500 text-white text-sm md:text-base font-semibold inline-flex items-center justify-center gap-2 transition-colors focus-visible:outline-2 focus-visible:outline-cyan-400"
            >
              <Play className="w-4 h-4 fill-current" aria-hidden="true" />
              <span>
                {uploadProgress !== null
                  ? `Uploading (${uploadProgress}%)...`
                  : startingRecap
                    ? 'Queuing Recap...'
                    : 'Start Recap'}
              </span>
            </button>

            <p className="text-xs text-slate-400 leading-relaxed">
              {activeProject
                ? 'Pressing Start Recap extracts audio, transcribes with AssemblyAI, creates a spoken Myanmar recap with Groq, synthesizes voiceover via Nara Mini v1, burns subtitles, and renders your final MP4.'
                : 'Select and upload an MP4 or MOV video first to enable Start Recap.'}
            </p>
          </div>
        </section>
      </div>
    </div>
  );
}
