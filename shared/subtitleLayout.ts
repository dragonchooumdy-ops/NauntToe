export type SubtitleSizeKey = 'small' | 'medium' | 'large';
export type SubtitleColorHex = '#FFFFFF' | '#FACC15' | '#67E8F9';

export interface VideoSubtitleMetrics {
  videoWidth: number;
  videoHeight: number;
  fontSizePx: number;
  outlinePx: number;
  shadowPx: number;
  lineHeight: number;
  marginXNorm: number;
  marginBottomNorm: number;
  maxWidthNorm: number;
  marginXPx: number;
  marginBottomPx: number;
  safeWidthPx: number;
  maxGraphemesPerLine: number;
}

export interface RenderedVideoRect {
  left: number;
  top: number;
  width: number;
  height: number;
  isNineBySixteen: boolean;
}

// Normalized [0..1] safe-area coordinates shared by both live preview and FFmpeg ASS burn-in
export const SUBTITLE_MARGIN_X_NORM = 0.06; // 6% horizontal safe inset on both left and right
export const SUBTITLE_MARGIN_BOTTOM_NORM = 0.085; // 8.5% bottom safe padding above lower edge
export const SUBTITLE_MAX_WIDTH_NORM = 1 - SUBTITLE_MARGIN_X_NORM * 2; // 0.88 of actual video frame width

// Video-relative font size ratios (fraction of min(videoWidth, videoHeight))
const FONT_SIZE_RATIO: Record<SubtitleSizeKey, number> = {
  small: 0.032,
  medium: 0.04,
  large: 0.048,
};

export function computeSubtitleMetrics(
  videoWidth: number,
  videoHeight: number,
  fontSizeKey: SubtitleSizeKey,
): VideoSubtitleMetrics {
  const safeW = Math.max(120, videoWidth || 720);
  const safeH = Math.max(120, videoHeight || 1280);
  const minDim = Math.min(safeW, safeH);
  const ratio = FONT_SIZE_RATIO[fontSizeKey] ?? FONT_SIZE_RATIO.medium;

  const fontSizePx = Math.max(8, Math.round(minDim * ratio * 100) / 100);
  const outlinePx = Math.max(1, Math.round(fontSizePx * 0.085 * 100) / 100);
  const shadowPx = Math.max(0.5, Math.round(fontSizePx * 0.025 * 100) / 100);

  const marginXPx = Math.max(6, Math.round(safeW * SUBTITLE_MARGIN_X_NORM));
  const marginBottomPx = Math.max(8, Math.round(safeH * SUBTITLE_MARGIN_BOTTOM_NORM));
  const safeWidthPx = Math.max(40, safeW - marginXPx * 2);

  // Average Myanmar grapheme cluster width is ~0.9em; keep comfortable headroom so lines never touch edges
  const maxGraphemesPerLine = Math.max(
    12,
    Math.min(44, Math.floor(safeWidthPx / (fontSizePx * 0.92))),
  );

  return {
    videoWidth: safeW,
    videoHeight: safeH,
    fontSizePx,
    outlinePx,
    shadowPx,
    lineHeight: 1.38,
    marginXNorm: SUBTITLE_MARGIN_X_NORM,
    marginBottomNorm: SUBTITLE_MARGIN_BOTTOM_NORM,
    maxWidthNorm: SUBTITLE_MAX_WIDTH_NORM,
    marginXPx,
    marginBottomPx,
    safeWidthPx,
    maxGraphemesPerLine,
  };
}

/**
 * Computes the exact rendered video frame rectangle inside a 9:16 preview container
 * using object-contain geometry (exact 100% fill for 9:16 videos, uncropped centered fit otherwise).
 */
export function computeRenderedVideoRect(
  containerWidth: number,
  containerHeight: number,
  videoWidth: number,
  videoHeight: number,
): RenderedVideoRect {
  const cw = Math.max(1, containerWidth);
  const ch = Math.max(1, containerHeight);
  const vw = videoWidth > 0 ? videoWidth : cw;
  const vh = videoHeight > 0 ? videoHeight : ch;

  const videoRatio = vw / vh;
  const containerRatio = cw / ch;
  const isNineBySixteen = Math.abs(videoRatio - 9 / 16) <= 0.04;

  let width: number;
  let height: number;
  if (videoRatio > containerRatio) {
    width = cw;
    height = cw / videoRatio;
  } else {
    height = ch;
    width = ch * videoRatio;
  }

  return {
    left: (cw - width) / 2,
    top: (ch - height) / 2,
    width,
    height,
    isNineBySixteen,
  };
}

/**
 * Wraps Myanmar Unicode text cleanly using Intl.Segmenter grapheme clusters
 * so consonant stacks, medials, and vowel marks are never split mid-cluster
 * and lines stay inside the safe video width without re-joining overflow lines.
 */
export function wrapMyanmarSubtitleLinesShared(
  text: string,
  maxGraphemesPerLine = 24,
  _maxLines?: number,
): string {
  const cleaned = text.replace(/\s+/g, ' ').trim();
  if (!cleaned) {
    return '';
  }

  const segmenter = new Intl.Segmenter('my', {granularity: 'grapheme'});
  const countGraphemes = (str: string) =>
    Array.from(segmenter.segment(str)).length;

  const clauses = cleaned
    .split(/(?<=[။၊!?])\s*/u)
    .map((c) => c.trim())
    .filter(Boolean);

  const lines: string[] = [];
  let currentLine = '';

  for (const clause of clauses) {
    const words = clause.split(' ').filter(Boolean);
    for (const word of words) {
      const candidate = currentLine ? `${currentLine} ${word}` : word;
      if (countGraphemes(candidate) <= maxGraphemesPerLine) {
        currentLine = candidate;
      } else if (currentLine) {
        lines.push(currentLine);
        if (countGraphemes(word) <= maxGraphemesPerLine) {
          currentLine = word;
        } else {
          const graphemes = Array.from(segmenter.segment(word)).map((g) => g.segment);
          for (let i = 0; i < graphemes.length; i += maxGraphemesPerLine) {
            lines.push(graphemes.slice(i, i + maxGraphemesPerLine).join(''));
          }
          currentLine = '';
        }
      } else {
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

  return lines.join('\n');
}
