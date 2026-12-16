import fs from 'node:fs';
import path from 'node:path';
import type {
  RecapSegment,
  SubtitleColor,
  SubtitleFontSize,
} from '../types.ts';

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
  const normalizedMs = ms >= 1000 ? 999 : ms;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(
    seconds,
  ).padStart(2, '0')},${String(normalizedMs).padStart(3, '0')}`;
}

/**
 * Splits Burmese text into readable lines using Intl.Segmenter grapheme clusters
 * so Myanmar consonant stacks and vowel marks are never broken across lines.
 */
export function wrapMyanmarSubtitleLines(text: string, maxGraphemesPerLine = 38): string {
  const cleaned = text.replace(/\s+/g, ' ').trim();
  if (!cleaned) {
    return '';
  }

  const segmenter = new Intl.Segmenter('my', {granularity: 'grapheme'});
  const clauses = cleaned
    .split(/(?<=[။၊!?])\s*/u)
    .map((c) => c.trim())
    .filter(Boolean);

  const lines: string[] = [];
  let currentLine = '';

  const countGraphemes = (str: string) =>
    Array.from(segmenter.segment(str)).length;

  for (const clause of clauses) {
    const words = clause.split(' ').filter(Boolean);
    for (const word of words) {
      const candidate = currentLine ? `${currentLine} ${word}` : word;
      if (countGraphemes(candidate) <= maxGraphemesPerLine) {
        currentLine = candidate;
      } else if (currentLine) {
        lines.push(currentLine);
        currentLine = word;
      } else {
        // Single long unbroken Burmese clause without spaces: split by grapheme boundary
        const graphemes = Array.from(segmenter.segment(word)).map((g) => g.segment);
        for (let i = 0; i < graphemes.length; i += maxGraphemesPerLine) {
          lines.push(graphemes.slice(i, i + maxGraphemesPerLine).join(''));
        }
        currentLine = '';
      }
    }
  }

  if (currentLine) {
    lines.push(currentLine);
  }

  // Keep max 2 lines per subtitle block for screen readability
  if (lines.length <= 2) {
    return lines.join('\n');
  }
  return `${lines[0]}\n${lines.slice(1).join(' ')}`;
}

export function buildSrtContentFromSegments(segments: RecapSegment[]): string {
  const validSegments = segments.filter(
    (seg) => seg.burmeseText.trim().length > 0 && seg.audioDurationSeconds > 0,
  );

  const cues: SubtitleCue[] = [];
  for (let i = 0; i < validSegments.length; i++) {
    const seg = validSegments[i];
    const start = Math.max(0, seg.timelineStartSeconds);
    const end = Math.max(start + 0.4, seg.timelineEndSeconds);
    const wrapped = wrapMyanmarSubtitleLines(seg.burmeseText);
    if (wrapped) {
      cues.push({
        index: cues.length + 1,
        startSeconds: start,
        endSeconds: end,
        text: wrapped,
      });
    }
  }

  return cues
    .map(
      (cue) =>
        `${cue.index}\n${formatSrtTime(cue.startSeconds)} --> ${formatSrtTime(
          cue.endSeconds,
        )}\n${cue.text}\n`,
    )
    .join('\n');
}

export function writeSubtitlesSrtFile(
  segments: RecapSegment[],
  outputSrtPath: string,
): {outputSrtPath: string; cueCount: number} {
  const srt = buildSrtContentFromSegments(segments);
  if (!srt.trim()) {
    throw new Error('Cannot create SRT subtitles because no timed audio segments exist.');
  }
  fs.mkdirSync(path.dirname(outputSrtPath), {recursive: true});
  // Write clean UTF-8 Myanmar Unicode (never Zawgyi)
  fs.writeFileSync(outputSrtPath, srt, 'utf8');
  const cueCount = srt.trim().split('\n\n').length;
  return {outputSrtPath, cueCount};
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
  const assColor = `&H00${b}${g}${r}&`;
  return `FontName=Noto Sans Myanmar,FontSize=${px},PrimaryColour=${assColor},OutlineColour=&H00000000&,Outline=2,Shadow=1,Alignment=2`;
}
