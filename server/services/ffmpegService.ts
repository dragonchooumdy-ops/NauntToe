import {execFile, spawn} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {promisify} from 'node:util';
import type {
  RecapSegment,
  SubtitleColor,
  SubtitleFontSize,
} from '../types.ts';
import {
  ZAWGYI_FONT_DIR,
  assertZawgyiFontAvailable,
  writeAssSubtitlesFile,
} from './subtitleService.ts';

const execFileAsync = promisify(execFile);

export interface FfmpegStatus {
  available: boolean;
  ffprobeAvailable: boolean;
  version: string;
  costNote: string;
}

export interface VideoMediaInfo {
  durationSeconds: number;
  width: number;
  height: number;
  videoCodec: string | null;
  audioCodec: string | null;
  hasAudio: boolean;
  pixFmt: string | null;
}

export interface ValidatedMp4Info {
  durationSeconds: number;
  fileSize: number;
  width: number;
  height: number;
  videoCodec: string;
  audioCodec: string;
}

export async function getFfmpegStatus(): Promise<FfmpegStatus> {
  let available = false;
  let ffprobeAvailable = false;
  let version = 'Not detected';

  try {
    const {stdout} = await execFileAsync('ffmpeg', ['-version'], {timeout: 3000});
    available = true;
    const firstLine = stdout.split('\n')[0]?.trim();
    if (firstLine) {
      version = firstLine;
    }
  } catch {
    available = false;
  }

  try {
    await execFileAsync('ffprobe', ['-version'], {timeout: 3000});
    ffprobeAvailable = true;
  } catch {
    ffprobeAvailable = false;
  }

  return {
    available,
    ffprobeAvailable,
    version,
    costNote: '$0 local open-source FFmpeg rendering.',
  };
}

export async function probeMediaDuration(filePath: string): Promise<number> {
  try {
    const {stdout} = await execFileAsync(
      'ffprobe',
      [
        '-v',
        'error',
        '-show_entries',
        'format=duration',
        '-of',
        'default=noprint_wrappers=1:nokey=1',
        filePath,
      ],
      {timeout: 8000},
    );
    const parsed = Number.parseFloat(stdout.trim());
    return Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed * 1000) / 1000 : 0;
  } catch {
    return 0;
  }
}

export async function probeVideoDuration(filePath: string): Promise<number> {
  return probeMediaDuration(filePath);
}

export async function probeVideoMediaInfo(filePath: string): Promise<VideoMediaInfo> {
  const {stdout} = await execFileAsync(
    'ffprobe',
    [
      '-v',
      'error',
      '-print_format',
      'json',
      '-show_format',
      '-show_streams',
      filePath,
    ],
    {timeout: 10000},
  );

  const parsed = JSON.parse(stdout) as {
    format?: {duration?: string};
    streams?: Array<{
      codec_type?: string;
      codec_name?: string;
      width?: number;
      height?: number;
      pix_fmt?: string;
      duration?: string;
    }>;
  };

  const streams = parsed.streams ?? [];
  const videoStream = streams.find((s) => s.codec_type === 'video');
  const audioStream = streams.find((s) => s.codec_type === 'audio');

  const durationRaw =
    Number.parseFloat(parsed.format?.duration ?? '') ||
    Number.parseFloat(videoStream?.duration ?? '') ||
    0;

  return {
    durationSeconds: Number.isFinite(durationRaw) && durationRaw > 0
      ? Math.round(durationRaw * 100) / 100
      : 0,
    width: Number(videoStream?.width ?? 0),
    height: Number(videoStream?.height ?? 0),
    videoCodec: videoStream?.codec_name ?? null,
    audioCodec: audioStream?.codec_name ?? null,
    hasAudio: Boolean(audioStream),
    pixFmt: videoStream?.pix_fmt ?? null,
  };
}

export async function hasAudioStream(videoPath: string): Promise<boolean> {
  try {
    const {stdout} = await execFileAsync(
      'ffprobe',
      [
        '-v',
        'error',
        '-select_streams',
        'a',
        '-show_entries',
        'stream=codec_type',
        '-of',
        'default=noprint_wrappers=1:nokey=1',
        videoPath,
      ],
      {timeout: 5000},
    );
    return stdout.trim().length > 0;
  } catch {
    return false;
  }
}

export async function extractAudioForTranscription(
  videoPath: string,
  outputAudioPath: string,
): Promise<string> {
  const audioExists = await hasAudioStream(videoPath);
  if (!audioExists) {
    throw new Error(
      'This video has no audio track. Please upload a video with spoken audio.',
    );
  }

  await execFileAsync(
    'ffmpeg',
    [
      '-y',
      '-i',
      videoPath,
      '-vn',
      '-ac',
      '1',
      '-ar',
      '16000',
      '-c:a',
      'pcm_s16le',
      outputAudioPath,
    ],
    {timeout: 120000},
  );

  if (!fs.existsSync(outputAudioPath) || fs.statSync(outputAudioPath).size <= 44) {
    throw new Error('FFmpeg failed to extract a valid audio track from this video.');
  }

  return outputAudioPath;
}

/**
 * Places each synthesized segment WAV at its exact non-overlapping timelineStartSeconds
 * using FFmpeg adelay + amix so the combined voiceover aligns cleanly with the source timeline.
 */
export async function assembleVoiceoverTimelineWav(
  segments: RecapSegment[],
  outputWavPath: string,
): Promise<string | null> {
  const validSegments = segments.filter(
    (seg) => seg.audioFilePath && fs.existsSync(seg.audioFilePath) && seg.audioDurationSeconds > 0,
  );
  if (validSegments.length === 0) {
    return null;
  }

  const inputArgs: string[] = [];
  const filterParts: string[] = [];
  const mixInputs: string[] = [];

  validSegments.forEach((seg, idx) => {
    inputArgs.push('-i', seg.audioFilePath!);
    const delayMs = Math.max(0, Math.round(seg.timelineStartSeconds * 1000));
    filterParts.push(`[${idx}:a]adelay=${delayMs}|${delayMs}[a${idx}]`);
    mixInputs.push(`[a${idx}]`);
  });

  const filterComplex = `${filterParts.join(';')};${mixInputs.join('')}amix=inputs=${validSegments.length}:duration=longest:normalize=0[outa]`;

  await execFileAsync(
    'ffmpeg',
    [
      '-y',
      ...inputArgs,
      '-filter_complex',
      filterComplex,
      '-map',
      '[outa]',
      '-ac',
      '1',
      '-ar',
      '24000',
      '-c:a',
      'pcm_s16le',
      outputWavPath,
    ],
    {timeout: 120000},
  );

  return fs.existsSync(outputWavPath) ? outputWavPath : null;
}

function escapeFfmpegFilterPath(filePath: string): string {
  return filePath
    .replace(/\\/g, '\\\\')
    .replace(/:/g, '\\:')
    .replace(/'/g, "\\'")
    .replace(/\[/g, '\\[')
    .replace(/\]/g, '\\]')
    .replace(/,/g, '\\,')
    .replace(/;/g, '\\;');
}

export const MAX_SAFE_DIALOGUE_ATEMPO = 1.18;

/**
 * Applies mild, explicitly bounded FFmpeg tempo adjustment to fit a segment inside its
 * original dialogue window without distorting natural Myanmar voice quality.
 */
export async function applySafeAudioTempoToWav(
  inputWavPath: string,
  outputWavPath: string,
  tempoFactor: number,
): Promise<{outputPath: string; durationSeconds: number; appliedTempo: number}> {
  if (!fs.existsSync(inputWavPath)) {
    throw new Error('Source WAV file for tempo fitting does not exist.');
  }
  const safeTempo = Math.min(
    MAX_SAFE_DIALOGUE_ATEMPO,
    Math.max(0.75, Math.round(tempoFactor * 10000) / 10000),
  );

  const tmpOut = `${outputWavPath}.tempo.wav`;
  await execFileAsync(
    'ffmpeg',
    [
      '-y',
      '-i',
      inputWavPath,
      '-filter:a',
      `atempo=${safeTempo.toFixed(4)}`,
      '-ac',
      '1',
      '-ar',
      '24000',
      '-c:a',
      'pcm_s16le',
      tmpOut,
    ],
    {timeout: 30000},
  );

  if (!fs.existsSync(tmpOut) || fs.statSync(tmpOut).size <= 44) {
    throw new Error('FFmpeg tempo fitting failed to produce a valid WAV file.');
  }

  fs.renameSync(tmpOut, outputWavPath);
  const measured = await probeMediaDuration(outputWavPath);
  if (measured <= 0) {
    throw new Error('Tempo-fitted WAV failed FFprobe duration validation.');
  }

  return {
    outputPath: outputWavPath,
    durationSeconds: measured,
    appliedTempo: safeTempo,
  };
}

function buildAudioDuckingFilter(segments: RecapSegment[]): string {
  const activeIntervals = segments
    .filter((seg) => seg.audioDurationSeconds > 0 && seg.timelineEndSeconds > seg.timelineStartSeconds)
    .map((seg) => {
      const start = Math.max(0, seg.timelineStartSeconds - 0.14).toFixed(3);
      const end = (seg.timelineEndSeconds + 0.14).toFixed(3);
      return `between(t,${start},${end})`;
    });

  if (activeIntervals.length === 0) {
    return 'volume=0.55';
  }
  const condition = activeIntervals.join('+');
  return `volume='if(gt(${condition},0),0.08,0.62)':eval=frame`;
}

export async function validateFinalMp4(
  filePath: string,
  expectedMinDurationSeconds: number,
): Promise<ValidatedMp4Info> {
  if (!fs.existsSync(filePath)) {
    throw new Error('Rendered MP4 output file does not exist on disk.');
  }

  try {
    fs.accessSync(filePath, fs.constants.R_OK);
  } catch {
    throw new Error('Rendered MP4 output file is not readable.');
  }

  const stat = fs.statSync(filePath);
  if (stat.size <= 0) {
    throw new Error('Rendered MP4 output file is empty (0 bytes).');
  }

  const info = await probeVideoMediaInfo(filePath);
  if (!info.videoCodec || info.width <= 0 || info.height <= 0) {
    throw new Error('Rendered MP4 is missing a valid video stream or resolution.');
  }

  const supportedVideoCodecs = new Set(['h264', 'hevc', 'mpeg4']);
  if (!supportedVideoCodecs.has(info.videoCodec.toLowerCase())) {
    throw new Error(`Rendered MP4 has unsupported video codec: ${info.videoCodec}`);
  }

  if (!info.hasAudio || !info.audioCodec) {
    throw new Error('Rendered MP4 is missing an audio stream.');
  }

  if (info.audioCodec.toLowerCase() !== 'aac') {
    throw new Error(`Rendered MP4 has unsupported audio codec: ${info.audioCodec}`);
  }

  if (info.durationSeconds <= 0.3) {
    throw new Error('Rendered MP4 has an invalid or near-zero duration.');
  }

  if (
    expectedMinDurationSeconds > 2 &&
    info.durationSeconds < expectedMinDurationSeconds * 0.85
  ) {
    throw new Error(
      `Rendered MP4 duration (${info.durationSeconds.toFixed(2)}s) is shorter than expected timeline (${expectedMinDurationSeconds.toFixed(2)}s).`,
    );
  }

  // Verify the file opens and decodes cleanly with FFmpeg
  try {
    await execFileAsync(
      'ffmpeg',
      ['-v', 'error', '-i', filePath, '-t', '1', '-f', 'null', '-'],
      {timeout: 15000},
    );
  } catch (error) {
    const detail = error instanceof Error ? error.message : 'decode check failed';
    throw new Error(`Rendered MP4 failed playability decode check: ${detail}`);
  }

  return {
    durationSeconds: info.durationSeconds,
    fileSize: stat.size,
    width: info.width,
    height: info.height,
    videoCodec: info.videoCodec,
    audioCodec: info.audioCodec,
  };
}

export interface RenderProgressInfo {
  elapsedSeconds: number;
  targetSeconds: number;
  percent: number;
}

export async function renderRecapVideo(params: {
  inputVideoPath: string;
  voiceoverAudioPath: string;
  segments: RecapSegment[];
  subtitleSrtPath?: string | null;
  subtitlesEnabled: boolean;
  subtitleFontSize: SubtitleFontSize;
  subtitleColor: SubtitleColor;
  outputPath: string;
  onStageProgress?: (
    stage: 'prepare_video' | 'sync_voiceover' | 'render_subtitles' | 'encode_mp4' | 'validate_mp4',
    detail: string,
    progressCurrent?: number,
    progressTotal?: number,
  ) => void;
}): Promise<ValidatedMp4Info> {
  if (!fs.existsSync(params.inputVideoPath)) {
    throw new Error('Original uploaded video file could not be found.');
  }
  if (!fs.existsSync(params.voiceoverAudioPath)) {
    throw new Error('Synchronized Nara Mini v1 voiceover WAV file is missing.');
  }

  // Stage 8: Preparing video
  params.onStageProgress?.(
    'prepare_video',
    'Inspecting original video streams, aspect ratio, and free storage...',
  );

  const inputStat = fs.statSync(params.inputVideoPath);
  try {
    const fsStat = fs.statfsSync(path.dirname(params.outputPath));
    const freeBytes = Number(fsStat.bavail) * Number(fsStat.bsize);
    const minRequiredBytes = Math.max(120 * 1024 * 1024, inputStat.size * 2);
    if (freeBytes < minRequiredBytes) {
      throw new Error(
        `Insufficient disk space to render final MP4 (${Math.round(freeBytes / (1024 * 1024))} MB free).`,
      );
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes('Insufficient disk space')) {
      throw err;
    }
  }

  const videoInfo = await probeVideoMediaInfo(params.inputVideoPath);
  if (!videoInfo.videoCodec || videoInfo.width <= 0 || videoInfo.height <= 0 || videoInfo.durationSeconds <= 0) {
    throw new Error('Original video file does not contain a readable video stream.');
  }

  const voiceoverDuration = await probeMediaDuration(params.voiceoverAudioPath);
  if (voiceoverDuration <= 0) {
    throw new Error('Voiceover WAV file has zero or unreadable duration.');
  }

  const targetDuration = Math.max(videoInfo.durationSeconds, voiceoverDuration);
  const padVideoSeconds = Math.max(0, voiceoverDuration - videoInfo.durationSeconds);

  // Stage 9: Synchronizing voiceover
  params.onStageProgress?.(
    'sync_voiceover',
    `Aligning ${params.segments.length} Nara Mini v1 segments onto ${targetDuration.toFixed(1)}s timeline...`,
  );

  // Stage 10: Rendering subtitles using video-relative ASS (BorderStyle=1, transparent bg, black outline)
  const willBurnSubtitles = Boolean(
    params.subtitlesEnabled &&
      params.segments.some(
        (seg) => seg.burmeseText.trim().length > 0 && seg.audioDurationSeconds > 0,
      ),
  );

  if (params.subtitlesEnabled && (!params.subtitleSrtPath || !fs.existsSync(params.subtitleSrtPath))) {
    throw new Error('Subtitles are enabled, but the Myanmar SRT file is missing.');
  }

  const renderWidth = Math.max(2, Math.floor(videoInfo.width / 2) * 2);
  const renderHeight = Math.max(2, Math.floor(videoInfo.height / 2) * 2);

  let assPath: string | null = null;
  if (willBurnSubtitles) {
    assertZawgyiFontAvailable();
    assPath = path.join(path.dirname(params.outputPath), 'subtitles.ass');
    writeAssSubtitlesFile({
      segments: params.segments,
      outputAssPath: assPath,
      videoWidth: renderWidth,
      videoHeight: renderHeight,
      fontSize: params.subtitleFontSize,
      color: params.subtitleColor,
    });
  }

  params.onStageProgress?.(
    'render_subtitles',
    willBurnSubtitles
      ? `Prepared Zawgyi-One outline subtitles (${renderWidth}x${renderHeight} safe frame).`
      : 'Subtitles disabled in Studio settings; rendering clean video track.',
  );

  // Build deterministic FFmpeg filter_complex preserving aspect ratio & orientation
  const videoFilterSteps: string[] = ['scale=trunc(iw/2)*2:trunc(ih/2)*2', 'setsar=1'];
  if (padVideoSeconds > 0.08) {
    videoFilterSteps.push(`tpad=stop_mode=clone:stop_duration=${padVideoSeconds.toFixed(3)}`);
  }
  if (willBurnSubtitles && assPath) {
    const escapedAssPath = escapeFfmpegFilterPath(assPath);
    const escapedFontsDir = escapeFfmpegFilterPath(ZAWGYI_FONT_DIR);
    videoFilterSteps.push(
      `ass=filename='${escapedAssPath}':fontsdir='${escapedFontsDir}':shaping=simple:original_size=${renderWidth}x${renderHeight}`,
    );
  }
  const videoChain = `[0:v]${videoFilterSteps.join(',')}[outv]`;

  const voChain = `[1:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,apad=whole_dur=${targetDuration.toFixed(3)}[vo]`;
  let audioChain: string;
  if (videoInfo.hasAudio) {
    const duckExpr = buildAudioDuckingFilter(params.segments);
    const origPad =
      padVideoSeconds > 0.08 ? `,apad=whole_dur=${targetDuration.toFixed(3)}` : '';
    audioChain = `${voChain};[vo]asplit=2[vo_mix][vo_sc];[0:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,${duckExpr}${origPad}[orig];[orig][vo_sc]sidechaincompress=threshold=0.012:ratio=12:attack=20:release=260:makeup=1[orig_ducked];[orig_ducked][vo_mix]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[outa]`;
  } else {
    audioChain = `${voChain};[vo]anull[outa]`;
  }

  const filterComplex = `${videoChain};${audioChain}`;
  const tempOutputPath = `${params.outputPath}.tmp.mp4`;
  fs.mkdirSync(path.dirname(params.outputPath), {recursive: true});
  if (fs.existsSync(tempOutputPath)) {
    try {
      fs.unlinkSync(tempOutputPath);
    } catch {
      // ignore stale temp removal failure
    }
  }

  // Stage 11: Encoding MP4 with real FFmpeg progress reporting
  params.onStageProgress?.(
    'encode_mp4',
    `Encoding H.264 / AAC MP4 (${videoInfo.width}x${videoInfo.height})...`,
    0,
    100,
  );

  const ffmpegArgs = [
    '-y',
    '-i',
    params.inputVideoPath,
    '-i',
    params.voiceoverAudioPath,
    '-filter_complex',
    filterComplex,
    '-map',
    '[outv]',
    '-map',
    '[outa]',
    '-c:v',
    'libx264',
    '-preset',
    'veryfast',
    '-crf',
    '20',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    '-b:a',
    '192k',
    '-ar',
    '48000',
    '-ac',
    '2',
    '-movflags',
    '+faststart',
    '-t',
    targetDuration.toFixed(3),
    '-progress',
    'pipe:1',
    '-nostats',
    tempOutputPath,
  ];

  await new Promise<void>((resolve, reject) => {
    const child = spawn('ffmpeg', ffmpegArgs, {
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stderrTail = '';
    let stdoutBuf = '';
    let lastReportAt = 0;

    child.stdout.on('data', (chunk: Buffer) => {
      stdoutBuf += chunk.toString('utf8');
      const lines = stdoutBuf.split('\n');
      stdoutBuf = lines.pop() ?? '';

      for (const line of lines) {
        const trimmed = line.trim();
        if (trimmed.startsWith('out_time_us=') || trimmed.startsWith('out_time_ms=')) {
          const val = Number.parseInt(trimmed.split('=')[1] ?? '0', 10);
          if (Number.isFinite(val) && val > 0) {
            const elapsedSec = val / 1_000_000;
            const now = Date.now();
            if (now - lastReportAt >= 650) {
              lastReportAt = now;
              const pct = Math.min(99, Math.max(1, Math.round((elapsedSec / targetDuration) * 100)));
              params.onStageProgress?.(
                'encode_mp4',
                `Encoding MP4: ${Math.min(elapsedSec, targetDuration).toFixed(1)}s / ${targetDuration.toFixed(1)}s (${pct}%)`,
                pct,
                100,
              );
            }
          }
        }
      }
    });

    child.stderr.on('data', (chunk: Buffer) => {
      stderrTail = (stderrTail + chunk.toString('utf8')).slice(-3000);
    });

    child.on('error', (err) => {
      reject(new Error(`Failed to launch FFmpeg: ${err.message}`));
    });

    child.on('close', (code) => {
      if (code !== 0) {
        try {
          if (fs.existsSync(tempOutputPath)) {
            fs.unlinkSync(tempOutputPath);
          }
        } catch {
          // ignore cleanup failure
        }
        const relevantLines = stderrTail
          .split('\n')
          .map((l) => l.trim())
          .filter(Boolean)
          .slice(-4)
          .join(' | ');
        reject(
          new Error(
            relevantLines
              ? `FFmpeg encoding failed (exit ${code}): ${relevantLines}`
              : `FFmpeg encoding failed with exit code ${code}.`,
          ),
        );
        return;
      }
      resolve();
    });
  });

  params.onStageProgress?.(
    'encode_mp4',
    `Encoded MP4 (${targetDuration.toFixed(1)}s H.264 / AAC).`,
    100,
    100,
  );

  // Stage 12: Validating final video with FFprobe
  params.onStageProgress?.(
    'validate_mp4',
    'Validating MP4 streams, resolution, codecs, and playability with FFprobe...',
  );

  try {
    const validated = await validateFinalMp4(tempOutputPath, targetDuration);
    fs.renameSync(tempOutputPath, params.outputPath);
    return validated;
  } catch (validationErr) {
    try {
      if (fs.existsSync(tempOutputPath)) {
        fs.unlinkSync(tempOutputPath);
      }
    } catch {
      // ignore cleanup failure
    }
    throw validationErr;
  }
}

