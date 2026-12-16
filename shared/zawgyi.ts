import Rabbit from 'rabbit-node';

/**
 * Detects whether Myanmar text is already encoded in legacy Zawgyi-One
 * to prevent double-conversion when rendering subtitles.
 */
export function isLikelyZawgyi(text: string): boolean {
  if (!text) {
    return false;
  }

  // Zawgyi-specific codepoints (stacked forms, kinzi, medial Ra variants, asat/virama swaps)
  // that do not appear in standard Burmese Unicode text.
  if (/[\u1060-\u1097\u1033\u1034\u105A]/.test(text)) {
    return true;
  }

  // Visual-order U+1031 (e-vowel) appearing directly before a consonant/medial
  // (in Unicode, U+1031 always follows the consonant; in Zawgyi it precedes it).
  if (/(?:^|[\s\u104A\u104B])\u1031[\u1000-\u1021\u103B-\u103E]/.test(text)) {
    return true;
  }

  // Trailing U+1039 (used as killer/asat in Zawgyi, whereas Unicode uses U+103A)
  if (/\u1039(?:$|[\s\u104A\u104B\u1038])/.test(text)) {
    return true;
  }

  return false;
}

/**
 * Converts standard Myanmar Unicode text to Zawgyi-One encoding strictly
 * for subtitle rendering output without mutating stored Unicode source text
 * and without double-converting text that is already Zawgyi-encoded.
 */
export function convertUnicodeToZawgyiSafe(text: string): string {
  if (!text) {
    return '';
  }

  const lines = text.split('\n');
  return lines
    .map((line) => {
      if (!line.trim()) {
        return line;
      }
      if (!/[\u1000-\u109F]/.test(line)) {
        return line;
      }
      if (isLikelyZawgyi(line)) {
        return line;
      }
      return Rabbit.uni2zg(line);
    })
    .join('\n');
}
