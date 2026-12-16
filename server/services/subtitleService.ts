import type {SubtitleColor, SubtitleFontSize} from '../types.ts';

export interface SubtitleCue {
  index: number;
  startSeconds: number;
  endSeconds: number;
  text: string;
}

export const SUBTITLE_FONT_PX: Record<SubtitleFontSize, number> = {
  small: 16,
  medium: 22,
  large: 28,
};

export const ALLOWED_SUBTITLE_COLORS: SubtitleColor[] = [
  '#FFFFFF',
  '#FACC15',
  '#67E8F9',
];

function formatSrtTime(totalSeconds: number): string {
  const safe = Math.max(0, totalSeconds);
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = Math.floor(safe % 60);
  const ms = Math.round((safe - Math.floor(safe)) * 1000);
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(
    seconds,
  ).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
}

export function buildSrtContent(cues: SubtitleCue[]): string {
  return cues
    .map(
      (cue, idx) =>
        `${idx + 1}\n${formatSrtTime(cue.startSeconds)} --> ${formatSrtTime(
          cue.endSeconds,
        )}\n${cue.text.trim()}\n`,
    )
    .join('\n');
}

export function getFfmpegSubtitleStyle(options: {
  fontSize: SubtitleFontSize;
  color: SubtitleColor;
}): string {
  const px = SUBTITLE_FONT_PX[options.fontSize] ?? 22;
  const hex = options.color.replace('#', '');
  const r = hex.slice(0, 2);
  const g = hex.slice(2, 4);
  const b = hex.slice(4, 6);
  // ASS PrimaryColour uses &HBBGGRR& format
  const assColor = `&H00${b}${g}${r}&`;
  return `FontSize=${px},PrimaryColour=${assColor},OutlineColour=&H00000000&,Outline=2,Shadow=1,Alignment=2`;
}
