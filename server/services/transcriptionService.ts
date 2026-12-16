import crypto from 'node:crypto';
import fs from 'node:fs';
import {getAssemblyAiApiKey, getAssemblyAiKeyStatus} from '../storage/secretStorage.ts';
import type {
  MaskedKeyStatus,
  ProjectTranscript,
  TranscriptUtterance,
  TranscriptWord,
} from '../types.ts';

export interface TranscriptionServiceInfo {
  provider: 'AssemblyAI';
  keyStatus: MaskedKeyStatus;
  pipelineReadyInPart1: false;
  costNote: string;
}

interface AssemblyAiWordRaw {
  start: number;
  end: number;
  text: string;
  speaker?: string | null;
}

interface AssemblyAiUtteranceRaw {
  start: number;
  end: number;
  text: string;
  speaker?: string | null;
}

interface AssemblyAiTranscriptResponse {
  id: string;
  status: 'queued' | 'processing' | 'completed' | 'error';
  text?: string | null;
  language_code?: string | null;
  utterances?: AssemblyAiUtteranceRaw[] | null;
  words?: AssemblyAiWordRaw[] | null;
  error?: string | null;
}

export function getTranscriptionServiceInfo(): TranscriptionServiceInfo {
  return {
    provider: 'AssemblyAI',
    keyStatus: getAssemblyAiKeyStatus(),
    pipelineReadyInPart1: false,
    costNote:
      'BYO API key. AssemblyAI provides limited trial credits on new accounts; verify your account quota at assemblyai.com.',
  };
}

export async function testAssemblyAiConnection(): Promise<{
  ok: boolean;
  message: string;
}> {
  const apiKey = getAssemblyAiApiKey();
  if (!apiKey) {
    return {
      ok: false,
      message: 'AssemblyAI API key is not configured.',
    };
  }

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    const response = await fetch('https://api.assemblyai.com/v2/transcript?limit=1', {
      method: 'GET',
      headers: {
        Authorization: apiKey,
      },
      signal: controller.signal,
    });
    clearTimeout(timeout);

    if (response.ok) {
      return {
        ok: true,
        message: 'Connected to AssemblyAI API.',
      };
    }
    if (response.status === 401 || response.status === 403) {
      return {
        ok: false,
        message: 'AssemblyAI rejected the API key (unauthorized).',
      };
    }
    if (response.status === 402 || response.status === 429) {
      return {
        ok: false,
        message: 'AssemblyAI free quota or credit limit is exhausted.',
      };
    }
    return {
      ok: false,
      message: `AssemblyAI returned HTTP ${response.status}.`,
    };
  } catch (error) {
    return {
      ok: false,
      message:
        error instanceof Error
          ? `Connection failed: ${error.message}`
          : 'Unable to reach AssemblyAI API.',
    };
  }
}

function groupWordsIntoUtterances(words: TranscriptWord[]): TranscriptUtterance[] {
  if (words.length === 0) {
    return [];
  }
  const utterances: TranscriptUtterance[] = [];
  let bucket: TranscriptWord[] = [];

  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    const prev = bucket[bucket.length - 1];
    const gap = prev ? w.startSeconds - prev.endSeconds : 0;
    const speakerChanged =
      prev && prev.speakerId && w.speakerId && prev.speakerId !== w.speakerId;

    if (bucket.length > 0 && (gap > 0.65 || speakerChanged)) {
      utterances.push({
        id: crypto.randomUUID(),
        startSeconds: bucket[0].startSeconds,
        endSeconds: bucket[bucket.length - 1].endSeconds,
        text: bucket.map((item) => item.text).join(' ').trim(),
        speakerId: bucket[0].speakerId,
      });
      bucket = [];
    }

    bucket.push(w);

    const endsSentence = /[.!?။]$/.test(w.text);
    if (endsSentence && bucket.length >= 4) {
      utterances.push({
        id: crypto.randomUUID(),
        startSeconds: bucket[0].startSeconds,
        endSeconds: bucket[bucket.length - 1].endSeconds,
        text: bucket.map((item) => item.text).join(' ').trim(),
        speakerId: bucket[0].speakerId,
      });
      bucket = [];
    }
  }

  if (bucket.length > 0) {
    utterances.push({
      id: crypto.randomUUID(),
      startSeconds: bucket[0].startSeconds,
      endSeconds: bucket[bucket.length - 1].endSeconds,
      text: bucket.map((item) => item.text).join(' ').trim(),
      speakerId: bucket[0].speakerId,
    });
  }

  return utterances;
}

export async function transcribeAudioWithAssemblyAi(
  audioPath: string,
): Promise<ProjectTranscript> {
  const apiKey = getAssemblyAiApiKey();
  if (!apiKey) {
    throw new Error(
      'AssemblyAI API key is missing. Add your key in Settings before running transcription.',
    );
  }

  if (!fs.existsSync(audioPath)) {
    throw new Error('Extracted audio file is missing on server.');
  }

  const audioBuffer = fs.readFileSync(audioPath);

  // 1. Upload audio binary
  const uploadRes = await fetch('https://api.assemblyai.com/v2/upload', {
    method: 'POST',
    headers: {
      Authorization: apiKey,
      'Content-Type': 'application/octet-stream',
    },
    body: audioBuffer,
  });

  if (!uploadRes.ok) {
    if (uploadRes.status === 401 || uploadRes.status === 403) {
      throw new Error('AssemblyAI API key is invalid or unauthorized.');
    }
    if (uploadRes.status === 402 || uploadRes.status === 429) {
      throw new Error('AssemblyAI account quota or rate limit exceeded.');
    }
    const errText = await uploadRes.text();
    throw new Error(`AssemblyAI audio upload failed (${uploadRes.status}): ${errText}`);
  }

  const uploadJson = (await uploadRes.json()) as {upload_url?: string};
  if (!uploadJson.upload_url) {
    throw new Error('AssemblyAI upload succeeded without returning an upload_url.');
  }

  // 2. Request transcription with speaker labels & timestamps
  const createRes = await fetch('https://api.assemblyai.com/v2/transcript', {
    method: 'POST',
    headers: {
      Authorization: apiKey,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      audio_url: uploadJson.upload_url,
      speaker_labels: true,
      punctuate: true,
      format_text: true,
    }),
  });

  if (!createRes.ok) {
    if (createRes.status === 401 || createRes.status === 403) {
      throw new Error('AssemblyAI API key is invalid or unauthorized.');
    }
    if (createRes.status === 402 || createRes.status === 429) {
      throw new Error('AssemblyAI free quota is exhausted. Stopping safely.');
    }
    const errText = await createRes.text();
    throw new Error(`AssemblyAI transcript request failed (${createRes.status}): ${errText}`);
  }

  const created = (await createRes.json()) as AssemblyAiTranscriptResponse;
  if (!created.id) {
    throw new Error('AssemblyAI did not return a transcript ID.');
  }

  // 3. Poll until completed or error (max ~5 minutes)
  const startedAt = Date.now();
  const maxPollMs = 5 * 60 * 1000;
  let finalData: AssemblyAiTranscriptResponse = created;

  while (finalData.status === 'queued' || finalData.status === 'processing') {
    if (Date.now() - startedAt > maxPollMs) {
      throw new Error('AssemblyAI transcription timed out while waiting for completion.');
    }
    await new Promise((resolve) => setTimeout(resolve, 2000));

    const pollRes = await fetch(
      `https://api.assemblyai.com/v2/transcript/${encodeURIComponent(created.id)}`,
      {
        method: 'GET',
        headers: {
          Authorization: apiKey,
        },
      },
    );

    if (!pollRes.ok) {
      throw new Error(`AssemblyAI status check failed (HTTP ${pollRes.status}).`);
    }

    finalData = (await pollRes.json()) as AssemblyAiTranscriptResponse;
  }

  if (finalData.status === 'error') {
    throw new Error(finalData.error || 'AssemblyAI transcription failed.');
  }

  const words: TranscriptWord[] = Array.isArray(finalData.words)
    ? finalData.words.map((w) => ({
        startSeconds: Math.round(w.start) / 1000,
        endSeconds: Math.round(w.end) / 1000,
        text: String(w.text ?? '').trim(),
        speakerId: w.speaker ? String(w.speaker) : null,
      }))
    : [];

  let utterances: TranscriptUtterance[] = Array.isArray(finalData.utterances)
    ? finalData.utterances
        .filter((u) => String(u.text ?? '').trim().length > 0)
        .map((u) => {
          const rawStart = Math.round(u.start) / 1000;
          const rawEnd = Math.round(u.end) / 1000;
          const speakerId = u.speaker ? String(u.speaker) : null;

          // Tighten utterance boundaries using AssemblyAI word-level timestamps so leading/trailing
          // silence between character turns is not absorbed into the dialogue window.
          const insideWords = words.filter(
            (w) =>
              w.startSeconds >= rawStart - 0.05 &&
              w.endSeconds <= rawEnd + 0.05 &&
              (!speakerId || !w.speakerId || w.speakerId === speakerId),
          );
          const fallbackWords =
            insideWords.length > 0
              ? insideWords
              : words.filter(
                  (w) => w.startSeconds >= rawStart - 0.05 && w.endSeconds <= rawEnd + 0.05,
                );

          const startSeconds =
            fallbackWords.length > 0
              ? Math.max(rawStart, fallbackWords[0].startSeconds)
              : rawStart;
          const endSeconds =
            fallbackWords.length > 0
              ? Math.min(rawEnd, fallbackWords[fallbackWords.length - 1].endSeconds)
              : rawEnd;

          return {
            id: crypto.randomUUID(),
            startSeconds,
            endSeconds: endSeconds > startSeconds ? endSeconds : rawEnd,
            text: String(u.text ?? '').trim(),
            speakerId,
          };
        })
    : [];

  if (utterances.length === 0 && words.length > 0) {
    utterances = groupWordsIntoUtterances(words);
  }

  const fullText = String(finalData.text ?? '').trim();

  if (!fullText && utterances.length === 0) {
    throw new Error(
      'AssemblyAI returned an empty transcript. No spoken dialogue was detected in this video.',
    );
  }

  return {
    text: fullText,
    languageCode: finalData.language_code ?? null,
    utterances,
    words,
  };
}
