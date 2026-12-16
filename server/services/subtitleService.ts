import fs from 'node:fs';
import path from 'node:path';
import {
  computeSubtitleMetrics,
  wrapMyanmarSubtitleLinesShared,
} from '../../shared/subtitleLayout.ts';
import {convertUnicodeToZawgyiSafe} from '../../shared/zawgyi.ts';
import type {
  RecapSegment,
  SubtitleColor,
  SubtitleFontSize,
} from '../types.ts';

export const ZAWGYI_FONT_NAME = 'Zawgyi-One';
export const ZAWGYI_FONT_DIR = path.resolve(process.cwd(), 'public', 'fonts');
export const ZAWGYI_FONT_PATH = path.join(ZAWGYI_FONT_DIR, 'Zawgyi-One.ttf');

export function assertZawgyiFontAvailable(): string {
  if (!fs.existsSync(ZAWGYI_FONT_PATH)) {
    throw new Error(`Zawgyi-One subtitle font file is missing at ${ZAWGYI_FONT_PATH}.`);
  }
  const stat = fs.statSync(ZAWGYI_FONT_PATH);
  if (stat.size < 10000) {
    throw new Error('Zawgyi-One.ttf font file appears invalid or corrupted.');
  }
  return ZAWGYI_FONT_PATH;
}

export interface SubtitleCue {
  index: number;
  startSeconds: number;
  endSeconds: number;
  text: string;
}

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

function formatAssTime(totalSeconds: number): string {
  const safe = Math.max(0, totalSeconds);
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = Math.floor(safe % 60);
  const cs = Math.round((safe - Math.floor(safe)) * 100);
  const normalizedCs = cs >= 100 ? 99 : cs;
  return `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(
    2,
    '0',
  )}.${String(normalizedCs).padStart(2, '0')}`;
}

function hexToAssColor(hexColor: SubtitleColor, alphaHex = '00'): string {
  const hex = hexColor.replace('#', '');
  const r = hex.slice(0, 2);
  const g = hex.slice(2, 4);
  const b = hex.slice(4, 6);
  return `&H${alphaHex}${b}${g}${r}`;
}

export function wrapMyanmarSubtitleLines(
  text: string,
  maxGraphemesPerLine = 28,
  maxLines = 4,
): string {
  return wrapMyanmarSubtitleLinesShared(text, maxGraphemesPerLine, maxLines);
}

export function buildSrtContentFromSegments(
  segments: RecapSegment[],
  maxGraphemesPerLine = 28,
): string {
  const validSegments = segments.filter(
    (seg) => seg.burmeseText.trim().length > 0 && seg.audioDurationSeconds > 0,
  );

  const cues: SubtitleCue[] = [];
  for (let i = 0; i < validSegments.length; i++) {
    const seg = validSegments[i];
    const start = Math.max(0, seg.timelineStartSeconds);
    const end = Math.max(start + 0.4, seg.timelineEndSeconds);
    const wrapped = wrapMyanmarSubtitleLines(seg.burmeseText, maxGraphemesPerLine, 4);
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
  maxGraphemesPerLine = 28,
): {outputSrtPath: string; cueCount: number} {
  const srt = buildSrtContentFromSegments(segments, maxGraphemesPerLine);
  if (!srt.trim()) {
    throw new Error('Cannot create SRT subtitles because no timed audio segments exist.');
  }
  fs.mkdirSync(path.dirname(outputSrtPath), {recursive: true});
  fs.writeFileSync(outputSrtPath, srt, 'utf8');
  const cueCount = srt.trim().split('\n\n').length;
  return {outputSrtPath, cueCount};
}

/**
 * Generates an ASS subtitle file using Zawgyi-One, exact video dimensions (PlayResX x PlayResY),
 * normalized safe-area margins, video-relative font sizing, and BorderStyle=1
 * (clean black outline with transparent background — zero black rectangular box).
 * Stored project segments remain in Myanmar Unicode; conversion is applied strictly here.
 */
export function writeAssSubtitlesFile(params: {
  segments: RecapSegment[];
  outputAssPath: string;
  videoWidth: number;
  videoHeight: number;
  fontSize: SubtitleFontSize;
  color: SubtitleColor;
}): {outputAssPath: string; cueCount: number} {
  assertZawgyiFontAvailable();

  const metrics = computeSubtitleMetrics(
    params.videoWidth,
    params.videoHeight,
    params.fontSize,
  );

  const primaryColour = hexToAssColor(params.color, '00');
  const outlineColour = '&H00000000';
  const backColour = '&H99000000'; // Used only as subtle drop shadow when Shadow > 0; BorderStyle=1 renders no box

  const validSegments = params.segments.filter(
    (seg) => seg.burmeseText.trim().length > 0 && seg.audioDurationSeconds > 0,
  );

  const dialogueLines: string[] = [];
  for (const seg of validSegments) {
    const start = Math.max(0, seg.timelineStartSeconds);
    const end = Math.max(start + 0.4, seg.timelineEndSeconds);
    // Wrap on Unicode grapheme clusters first, then convert to Zawgyi-One for rendering
    const wrappedUnicode = wrapMyanmarSubtitleLines(
      seg.burmeseText,
      metrics.maxGraphemesPerLine,
      4,
    );
    if (!wrappedUnicode) {
      continue;
    }
    const zawgyiWrapped = convertUnicodeToZawgyiSafe(wrappedUnicode);
    const assText = zawgyiWrapped
      .replace(/\\/g, '\\\\')
      .replace(/\{/g, '(')
      .replace(/\}/g, ')')
      .replace(/\n/g, '\\N');
    dialogueLines.push(
      `Dialogue: 0,${formatAssTime(start)},${formatAssTime(end)},NTDefault,,0,0,0,,${assText}`,
    );
  }

  if (dialogueLines.length === 0) {
    throw new Error('Cannot create ASS subtitles because no timed audio segments exist.');
  }

  const assContent = [
    '[Script Info]',
    'ScriptType: v4.00+',
    `PlayResX: ${metrics.videoWidth}`,
    `PlayResY: ${metrics.videoHeight}`,
    'WrapStyle: 0',
    'ScaledBorderAndShadow: yes',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    `Style: NTDefault,${ZAWGYI_FONT_NAME},${metrics.fontSizePx.toFixed(2)},${primaryColour},${primaryColour},${outlineColour},${backColour},0,0,0,0,100,100,0,0,1,${metrics.outlinePx.toFixed(2)},${metrics.shadowPx.toFixed(2)},2,${metrics.marginXPx},${metrics.marginXPx},${metrics.marginBottomPx},1`,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    ...dialogueLines,
    '',
  ].join('\n');

  fs.mkdirSync(path.dirname(params.outputAssPath), {recursive: true});
  fs.writeFileSync(params.outputAssPath, assContent, 'utf8');
  return {
    outputAssPath: params.outputAssPath,
    cueCount: dialogueLines.length,
  };
}

export function getFfmpegSubtitleStyle(options: {
  fontSize: SubtitleFontSize;
  color: SubtitleColor;
  videoWidth?: number;
  videoHeight?: number;
}): string {
  const metrics = computeSubtitleMetrics(
    options.videoWidth ?? 720,
    options.videoHeight ?? 1280,
    options.fontSize,
  );
  const assColor = hexToAssColor(options.color, '00');
  return `FontName=${ZAWGYI_FONT_NAME},FontSize=${metrics.fontSizePx},PrimaryColour=${assColor},OutlineColour=&H00000000&,BackColour=&H99000000&,BorderStyle=1,Outline=${metrics.outlinePx},Shadow=${metrics.shadowPx},Alignment=2,MarginL=${metrics.marginXPx},MarginR=${metrics.marginXPx},MarginV=${metrics.marginBottomPx}`;
}

