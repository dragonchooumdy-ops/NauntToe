import crypto from 'node:crypto';
import {getGroqApiKey, getGroqKeyStatus} from '../storage/secretStorage.ts';
import type {
  MaskedKeyStatus,
  ProjectTranscript,
  RecapSegment,
} from '../types.ts';

export interface GroqServiceInfo {
  provider: 'Groq';
  keyStatus: MaskedKeyStatus;
  targetLanguage: 'Myanmar';
  pipelineReadyInPart1: false;
  costNote: string;
}

export interface PlannedStorySegment {
  sourceStartSeconds: number;
  sourceEndSeconds: number;
  originalTranscript: string;
  speakerId: string | null;
  storyBeat: string;
  isNonDialogueScene: boolean;
}

const PREFERRED_GROQ_MODELS = [
  'llama-3.3-70b-versatile',
  'meta-llama/llama-4-maverick-17b-128e-instruct',
  'meta-llama/llama-4-scout-17b-16e-instruct',
  'openai/gpt-oss-120b',
  'qwen/qwen3-32b',
  'moonshotai/kimi-k2-instruct',
  'llama-3.1-8b-instant',
  'openai/gpt-oss-20b',
  'llama3-70b-8192',
  'llama3-8b-8192',
  'gemma2-9b-it',
  'mixtral-8x7b-32768',
  'deepseek-r1-distill-llama-70b',
];

function isNonChatGroqModel(modelId: string): boolean {
  const lower = modelId.toLowerCase();
  return (
    lower.includes('whisper') ||
    lower.includes('tts') ||
    lower.includes('guard') ||
    lower.includes('safeguard') ||
    lower.includes('playai') ||
    lower.includes('embed') ||
    lower.includes('orpheus')
  );
}

export function getGroqServiceInfo(): GroqServiceInfo {
  return {
    provider: 'Groq',
    keyStatus: getGroqKeyStatus(),
    targetLanguage: 'Myanmar',
    pipelineReadyInPart1: false,
    costNote:
      'BYO API key. Groq offers a rate-limited free tier for select models; verify current limits at console.groq.com.',
  };
}

export async function testGroqConnection(): Promise<{
  ok: boolean;
  message: string;
  modelCount?: number;
}> {
  const apiKey = getGroqApiKey();
  if (!apiKey) {
    return {
      ok: false,
      message: 'Groq API key is not configured.',
    };
  }

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    const response = await fetch('https://api.groq.com/openai/v1/models', {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${apiKey}`,
      },
      signal: controller.signal,
    });
    clearTimeout(timeout);

    if (response.ok) {
      const payload = (await response.json()) as {data?: unknown[]};
      const count = Array.isArray(payload.data) ? payload.data.length : undefined;
      return {
        ok: true,
        message:
          typeof count === 'number'
            ? `Connected to Groq API (${count} models available).`
            : 'Connected to Groq API.',
        modelCount: count,
      };
    }
    if (response.status === 401 || response.status === 403) {
      return {
        ok: false,
        message: 'Groq rejected the API key (unauthorized).',
      };
    }
    if (response.status === 429) {
      return {
        ok: false,
        message: 'Groq free rate limit or quota exceeded.',
      };
    }
    return {
      ok: false,
      message: `Groq returned HTTP ${response.status}.`,
    };
  } catch (error) {
    return {
      ok: false,
      message:
        error instanceof Error
          ? `Connection failed: ${error.message}`
          : 'Unable to reach Groq API.',
    };
  }
}

async function selectAvailableGroqModels(apiKey: string): Promise<string[]> {
  try {
    const res = await fetch('https://api.groq.com/openai/v1/models', {
      headers: {Authorization: `Bearer ${apiKey}`},
    });
    if (!res.ok) {
      return PREFERRED_GROQ_MODELS;
    }
    const payload = (await res.json()) as {data?: Array<{id?: string}>};
    const allIds = (payload.data ?? [])
      .map((m) => m.id)
      .filter((id): id is string => Boolean(id));
    const availableChatIds = allIds.filter((id) => !isNonChatGroqModel(id));
    const availableSet = new Set(availableChatIds);

    const ordered: string[] = [];
    for (const candidate of PREFERRED_GROQ_MODELS) {
      if (availableSet.has(candidate)) {
        ordered.push(candidate);
      }
    }
    for (const id of availableChatIds) {
      if (!ordered.includes(id)) {
        ordered.push(id);
      }
    }
    if (ordered.length > 0) {
      return ordered;
    }
  } catch {
    // fallback to default list
  }
  return PREFERRED_GROQ_MODELS;
}

function extractJsonObject(rawContent: string): unknown {
  const withoutThink = rawContent.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  const fencedMatch = withoutThink.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fencedMatch ? fencedMatch[1].trim() : withoutThink;
  try {
    return JSON.parse(candidate);
  } catch {
    const firstBrace = candidate.indexOf('{');
    const lastBrace = candidate.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      return JSON.parse(candidate.slice(firstBrace, lastBrace + 1));
    }
    throw new Error('Groq returned invalid JSON while formatting recap segments.');
  }
}

async function callGroqJson(
  apiKey: string,
  candidateModels: string[],
  systemPrompt: string,
  userPrompt: string,
): Promise<unknown> {
  let lastError: Error | null = null;

  for (const model of candidateModels.slice(0, 4)) {
    const response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model,
        temperature: 0.3,
        response_format: {type: 'json_object'},
        messages: [
          {role: 'system', content: systemPrompt},
          {role: 'user', content: userPrompt},
        ],
      }),
    });

    if (!response.ok) {
      if (response.status === 401 || response.status === 403) {
        throw new Error('Groq API key is invalid or unauthorized.');
      }
      if (response.status === 429 || response.status === 402) {
        throw new Error('Groq free tier quota or rate limit exceeded. Stopping safely.');
      }
      const errText = await response.text();
      if (response.status === 404 || response.status === 400) {
        lastError = new Error(`Groq request failed (${response.status}) on ${model}: ${errText}`);
        continue;
      }
      throw new Error(`Groq request failed (${response.status}): ${errText}`);
    }

    const data = (await response.json()) as {
      choices?: Array<{message?: {content?: string}}>;
    };
    const content = data.choices?.[0]?.message?.content;
    if (!content) {
      lastError = new Error(`Groq model ${model} returned an empty response.`);
      continue;
    }

    return extractJsonObject(content);
  }

  throw lastError ?? new Error('No available Groq chat model succeeded.');
}

export async function understandMovieStoryWithGroq(params: {
  transcript: ProjectTranscript;
  durationSeconds: number;
}): Promise<{
  storySummary: string;
  plannedSegments: PlannedStorySegment[];
}> {
  const apiKey = getGroqApiKey();
  if (!apiKey) {
    throw new Error(
      'Groq API key is missing. Add your key in Settings before generating a recap.',
    );
  }

  const utterances = params.transcript.utterances;
  if (utterances.length === 0) {
    throw new Error('Cannot understand movie story without timestamped transcript utterances.');
  }

  const models = await selectAvailableGroqModels(apiKey);
  const indexedUtterances = utterances.map((u, idx) => ({
    utteranceIndex: idx,
    startSeconds: u.startSeconds,
    endSeconds: u.endSeconds,
    speakerId: u.speakerId,
    text: u.text,
  }));

  const systemPrompt = [
    'You are a film story analyst preparing a chronological movie recap.',
    'Analyze the timestamped transcript utterances in strict chronological order.',
    'Rules:',
    '1. Group consecutive related utterances into meaningful short story segments.',
    '2. NEVER invent events, dialogue, names, or timestamps. Each segment MUST reference valid contiguous utterance indices from the input (startUtteranceIndex..endUtteranceIndex).',
    '3. Preserve character relationships, emotional context, and cause-and-effect.',
    '4. Condense filler and repetition while keeping key action beats and reactions in story sequence.',
    '5. Output strict JSON: { "storySummary": string, "groups": Array<{ "startUtteranceIndex": number, "endUtteranceIndex": number, "storyBeat": string }> }.',
  ].join('\n');

  const userPrompt = JSON.stringify({
    videoDurationSeconds: params.durationSeconds,
    utterances: indexedUtterances,
  });

  const parsed = (await callGroqJson(apiKey, models, systemPrompt, userPrompt)) as {
    storySummary?: string;
    groups?: Array<{
      startUtteranceIndex?: number;
      endUtteranceIndex?: number;
      storyBeat?: string;
    }>;
  };

  const groups = Array.isArray(parsed.groups) ? parsed.groups : [];
  if (groups.length === 0) {
    throw new Error('Groq story analysis returned no story segments.');
  }

  const plannedSegments: PlannedStorySegment[] = [];
  let lastEndIdx = -1;

  for (const group of groups) {
    const startIdx = Math.max(
      lastEndIdx + 1,
      Math.min(utterances.length - 1, Number(group.startUtteranceIndex ?? 0)),
    );
    const endIdx = Math.max(
      startIdx,
      Math.min(utterances.length - 1, Number(group.endUtteranceIndex ?? startIdx)),
    );
    if (startIdx >= utterances.length) {
      continue;
    }

    const slice = utterances.slice(startIdx, endIdx + 1);
    const first = slice[0];
    const last = slice[slice.length - 1];
    plannedSegments.push({
      sourceStartSeconds: first.startSeconds,
      sourceEndSeconds: last.endSeconds,
      originalTranscript: slice.map((u) => u.text).join(' '),
      speakerId: first.speakerId,
      storyBeat: String(group.storyBeat ?? '').trim() || slice.map((u) => u.text).join(' '),
      isNonDialogueScene: false,
    });
    lastEndIdx = endIdx;
  }

  // Ensure chronological trailing utterances aren't accidentally dropped
  if (lastEndIdx < utterances.length - 1) {
    const tail = utterances.slice(lastEndIdx + 1);
    plannedSegments.push({
      sourceStartSeconds: tail[0].startSeconds,
      sourceEndSeconds: tail[tail.length - 1].endSeconds,
      originalTranscript: tail.map((u) => u.text).join(' '),
      speakerId: tail[0].speakerId,
      storyBeat: tail.map((u) => u.text).join(' '),
      isNonDialogueScene: false,
    });
  }

  return {
    storySummary: String(parsed.storySummary ?? '').trim() || 'Movie story timeline analyzed.',
    plannedSegments,
  };
}

function cleanMyanmarOutput(raw: string): string {
  // Remove speaker prefixes like "Speaker A:", stray markdown, or ASCII brackets
  return raw
    .replace(/Speaker\s+[A-Z0-9]+\s*:\s*/gi, '')
    .replace(/[*_`#]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export async function generateBurmeseRecapSegments(params: {
  storySummary: string;
  plannedSegments: PlannedStorySegment[];
}): Promise<RecapSegment[]> {
  const apiKey = getGroqApiKey();
  if (!apiKey) {
    throw new Error('Groq API key is missing.');
  }

  const models = await selectAvailableGroqModels(apiKey);

  const systemPrompt = [
    'You are a Myanmar movie recap storyteller writing natural spoken Burmese narration.',
    'Write everyday conversational spoken Myanmar Unicode (NOT formal/bookish literary Burmese, NOT literal word-for-word translation).',
    'Critical rules:',
    '1. Use ONLY Myanmar Unicode script and Burmese punctuation (၊ ။). Avoid English letters—write foreign names or terms phonetically in Myanmar Unicode (e.g., ဂျွန်, မေရီ) so the Burmese TTS model speaks smoothly.',
    '2. NEVER include speaker labels like Speaker A, Speaker B, or headings.',
    '3. Keep each segment concise so its spoken Burmese fits comfortably within the segment duration window (roughly 3 to 4 Burmese syllables per second).',
    '4. Preserve original story meaning, character relationships, and emotional tone without inventing events.',
    '5. Output strict JSON: { "segments": Array<{ "segmentIndex": number, "burmeseText": string }> }.',
  ].join('\n');

  const userPrompt = JSON.stringify({
    storySummary: params.storySummary,
    segments: params.plannedSegments.map((seg, idx) => ({
      segmentIndex: idx,
      sourceStartSeconds: seg.sourceStartSeconds,
      sourceEndSeconds: seg.sourceEndSeconds,
      availableSeconds: Math.max(2, Math.round((seg.sourceEndSeconds - seg.sourceStartSeconds) * 10) / 10),
      originalTranscript: seg.originalTranscript,
      storyBeat: seg.storyBeat,
    })),
  });

  const parsed = (await callGroqJson(apiKey, models, systemPrompt, userPrompt)) as {
    segments?: Array<{segmentIndex?: number; burmeseText?: string}>;
  };

  const mapByIdx = new Map<number, string>();
  for (const item of parsed.segments ?? []) {
    if (typeof item.segmentIndex === 'number' && typeof item.burmeseText === 'string') {
      const cleaned = cleanMyanmarOutput(item.burmeseText);
      if (cleaned) {
        mapByIdx.set(item.segmentIndex, cleaned);
      }
    }
  }

  return params.plannedSegments.map((seg, idx) => {
    const burmeseText = mapByIdx.get(idx);
    if (!burmeseText) {
      throw new Error(`Groq did not produce Burmese recap text for segment ${idx + 1}.`);
    }
    return {
      id: crypto.randomUUID(),
      index: idx,
      sourceStartSeconds: seg.sourceStartSeconds,
      sourceEndSeconds: seg.sourceEndSeconds,
      timelineStartSeconds: seg.sourceStartSeconds,
      timelineEndSeconds: seg.sourceEndSeconds,
      originalTranscript: seg.originalTranscript,
      burmeseText,
      speakerId: seg.speakerId,
      audioDurationSeconds: 0,
      audioFilePath: null,
      audioUrl: null,
      timingConflict: false,
      timingNote: null,
      isNonDialogueScene: seg.isNonDialogueScene,
    };
  });
}

export async function condenseBurmeseSegmentWithGroq(params: {
  originalTranscript: string;
  currentBurmeseText: string;
  targetMaxSeconds: number;
  currentDurationSeconds: number;
}): Promise<string> {
  const apiKey = getGroqApiKey();
  if (!apiKey) {
    throw new Error('Groq API key is missing.');
  }
  const models = await selectAvailableGroqModels(apiKey);

  const systemPrompt = [
    'Shorten this spoken Burmese movie recap line so it fits within the target duration while keeping the core story meaning.',
    'Use natural conversational Myanmar Unicode only (no English letters, no speaker labels, no literary style).',
    'Output strict JSON: { "burmeseText": string }.',
  ].join('\n');

  const userPrompt = JSON.stringify({
    originalTranscript: params.originalTranscript,
    currentBurmeseText: params.currentBurmeseText,
    currentDurationSeconds: params.currentDurationSeconds,
    targetMaxSeconds: params.targetMaxSeconds,
  });

  const parsed = (await callGroqJson(apiKey, models, systemPrompt, userPrompt)) as {
    burmeseText?: string;
  };

  const cleaned = cleanMyanmarOutput(String(parsed.burmeseText ?? ''));
  return cleaned || params.currentBurmeseText;
}
