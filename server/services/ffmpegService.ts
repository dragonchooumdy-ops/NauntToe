import {execFile} from 'node:child_process';
import fs from 'node:fs';
import {promisify} from 'node:util';
import type {RecapSegment} from '../types.ts';

const execFileAsync = promisify(execFile);

export interface FfmpegStatus {
  available: boolean;
  ffprobeAvailable: boolean;
  version: string;
  costNote: string;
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
    return Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed * 100) / 100 : 0;
  } catch {
    return 0;
  }
}

export async function probeVideoDuration(filePath: string): Promise<number> {
  return probeMediaDuration(filePath);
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
 * using FFmpeg adelay + amix so the user can preview the full synchronized voiceover
 * track in Part 2 before Part 3 final video mixing.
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

export async function renderRecapVideo(_params: {
  inputVideoPath: string;
  voiceoverAudioPath: string;
  subtitleSrtPath?: string;
  outputPath: string;
}): Promise<string> {
  throw new Error('Final MP4 video rendering will be implemented in Part 3.');
}
