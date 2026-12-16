import {execFile} from 'node:child_process';
import {promisify} from 'node:util';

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

export async function probeVideoDuration(filePath: string): Promise<number> {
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
      {timeout: 5000},
    );
    const parsed = Number.parseFloat(stdout.trim());
    return Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed * 10) / 10 : 0;
  } catch {
    return 0;
  }
}

export async function renderRecapVideo(_params: {
  inputVideoPath: string;
  voiceoverAudioPath: string;
  subtitleSrtPath?: string;
  outputPath: string;
}): Promise<string> {
  throw new Error('FFmpeg recap rendering pipeline will be implemented in Part 2.');
}
