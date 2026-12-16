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

const NON_DIALOGUE_MARKER_RE =
  /^(?:[\[(<♪♫].*[\])>♪♫]|(?:music|applause|laughter|cheering|groans|sighs|footsteps|gunshot|explosion|sfx|background\s+music|instrumental)[\s.!]*)$/iu;

function isObviousNonDialogueText(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) {
    return true;
  }
  if (NON_DIALOGUE_MARKER_RE.test(trimmed)) {
    return true;
  }
  const stripped = trimmed.replace(/[\[(<][^\])>]{1,40}[\])>]/g, '').trim();
  return stripped.length === 0;
}

export async function understandMovieStoryWithGroq(params: {
  transcript: ProjectTranscript;
  durationSeconds: number;
}): Promise<{
  storySummary: string;
  plannedSegments: PlannedStorySegment[];
  excludedNonDialogueCount: number;
}> {
  const apiKey = getGroqApiKey();
  if (!apiKey) {
    throw new Error(
      'Groq API key is missing. Add your key in Settings before filtering dialogue.',
    );
  }

  const utterances = params.transcript.utterances;
  if (utterances.length === 0) {
    throw new Error('Cannot identify movie dialogue without timestamped transcript utterances.');
  }

  const models = await selectAvailableGroqModels(apiKey);
  const indexedUtterances = utterances.map((u, idx) => ({
    utteranceIndex: idx,
    startSeconds: u.startSeconds,
    endSeconds: u.endSeconds,
    durationSeconds: Math.round(Math.max(0, u.endSeconds - u.startSeconds) * 1000) / 1000,
    speakerId: u.speakerId,
    text: u.text,
  }));

  const systemPrompt = [
    'You are a dialogue supervisor preparing a movie scene for Burmese character dubbing.',
    'Inspect the timestamped AssemblyAI utterances in strict chronological order and identify ONLY spoken character dialogue.',
    'Strict inclusion rules:',
    '- INCLUDE: character conversations, questions and answers, arguments, emotional lines, short spoken reactions, and character speech.',
    '- EXCLUDE (isDialogue=false): background music/singing lyrics, sound effects, [music], [applause], [laughter], environmental noise, unintelligible vocal filler, or off-screen non-character narration/announcements.',
    'Strict timestamp & turn rules:',
    '1. NEVER invent dialogue, names, or timestamps.',
    '2. Keep each spoken dialogue utterance separate so original speaker turns, overlapping timing, and pauses are preserved.',
    '3. Only combine adjacent utterances if BOTH belong to the EXACT SAME speakerId AND the pause between them is under 0.55 seconds AND total combined duration stays under 32 seconds.',
    '4. NEVER combine different speakers or combine across pauses >= 0.55 seconds.',
    '5. Output strict JSON: { "storySummary": string, "segments": Array<{ "startUtteranceIndex": number, "endUtteranceIndex": number, "isDialogue": boolean, "dialogueContext": string }> }.',
  ].join('\n');

  const userPrompt = JSON.stringify({
    videoDurationSeconds: params.durationSeconds,
    utterances: indexedUtterances,
  });

  const parsed = (await callGroqJson(apiKey, models, systemPrompt, userPrompt)) as {
    storySummary?: string;
    segments?: Array<{
      startUtteranceIndex?: number;
      endUtteranceIndex?: number;
      isDialogue?: boolean;
      dialogueContext?: string;
    }>;
  };

  const rawItems = Array.isArray(parsed.segments) ? parsed.segments : [];
  const dialogueIndexDecision = new Map<number, {isDialogue: boolean; context: string}>();

  for (const item of rawItems) {
    const startIdx = Math.max(0, Math.min(utterances.length - 1, Number(item.startUtteranceIndex ?? -1)));
    const endIdx = Math.max(startIdx, Math.min(utterances.length - 1, Number(item.endUtteranceIndex ?? startIdx)));
    if (!Number.isFinite(startIdx) || startIdx < 0) {
      continue;
    }
    const isDlg = item.isDialogue !== false;
    const ctx = String(item.dialogueContext ?? '').trim();
    for (let idx = startIdx; idx <= endIdx; idx++) {
      dialogueIndexDecision.set(idx, {isDialogue: isDlg, context: ctx});
    }
  }

  let excludedNonDialogueCount = 0;
  const keptUtterances: Array<{
    utterance: (typeof utterances)[number];
    context: string;
  }> = [];

  for (let idx = 0; idx < utterances.length; idx++) {
    const u = utterances[idx];
    if (isObviousNonDialogueText(u.text)) {
      excludedNonDialogueCount++;
      continue;
    }
    const decision = dialogueIndexDecision.get(idx);
    if (decision && !decision.isDialogue) {
      excludedNonDialogueCount++;
      continue;
    }
    keptUtterances.push({
      utterance: u,
      context: decision?.context || u.text,
    });
  }

  // Deterministic turn-preserving grouping:
  // Only merge consecutive utterances if SAME speakerId, tiny pause (< 0.55s), and combined duration <= 32s.
  const plannedSegments: PlannedStorySegment[] = [];
  for (const entry of keptUtterances) {
    const u = entry.utterance;
    const prev = plannedSegments[plannedSegments.length - 1];
    const gap = prev ? u.startSeconds - prev.sourceEndSeconds : Infinity;
    const sameSpeaker =
      Boolean(prev) &&
      prev.speakerId !== null &&
      u.speakerId !== null &&
      prev.speakerId === u.speakerId;
    const combinedDuration = prev ? u.endSeconds - prev.sourceStartSeconds : Infinity;

    if (prev && sameSpeaker && gap >= -0.05 && gap < 0.55 && combinedDuration <= 32) {
      prev.sourceEndSeconds = Math.max(prev.sourceEndSeconds, u.endSeconds);
      prev.originalTranscript = `${prev.originalTranscript} ${u.text}`.trim();
      prev.storyBeat = `${prev.storyBeat} ${entry.context}`.trim();
    } else {
      plannedSegments.push({
        sourceStartSeconds: u.startSeconds,
        sourceEndSeconds: u.endSeconds,
        originalTranscript: u.text,
        speakerId: u.speakerId,
        storyBeat: entry.context || u.text,
        isNonDialogueScene: false,
      });
    }
  }

  if (plannedSegments.length === 0) {
    throw new Error(
      'No spoken character dialogue remained after filtering non-dialogue audio.',
    );
  }

  return {
    storySummary:
      String(parsed.storySummary ?? '').trim() ||
      `Isolated ${plannedSegments.length} spoken character dialogue segment(s) in chronological order.`,
    plannedSegments,
    excludedNonDialogueCount,
  };
}

function cleanMyanmarOutput(raw: string): string {
  // Remove speaker prefixes like "Speaker A:", "A:", stray markdown, or ASCII punctuation
  return raw
    .replace(/^(?:Speaker\s+[A-Z0-9]+|[A-Z])\s*:\s*/gim, '')
    .replace(/Speaker\s+[A-Z0-9]+\s*:\s*/gi, '')
    .replace(/[*_`#]/g, '')
    .replace(/[!?]+/g, '။')
    .replace(/။+/g, '။')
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
    'You are a Myanmar movie dialogue dubbing translator.',
    'Translate each original character line directly into natural, everyday spoken Myanmar Burmese — the way ordinary Myanmar people naturally talk in daily life.',
    'Strict dialogue translation rules:',
    '1. DO NOT narrate or summarize in third person (never write "သူက ... လို့ ပြောတယ်" unless the character themselves said it). Keep the character\'s actual first/second-person voice, questions, jokes, arguments, and emotional reactions.',
    '2. Use natural everyday conversational Burmese, familiar daily words, idiomatic expressions (e.g., "Look out!" -> "သတိထား။", "Did you see that?" -> "အဲဒါကို တွေ့လိုက်လား။"), and natural particles (ပါ၊ နော်၊ လေ၊ ပေါ့၊ လား၊ လဲ) ONLY where appropriate.',
    '3. Avoid overly formal or literary Burmese (no သည်/၏/၌/၍ bookish style), word-for-word robotic phrasing, or added explanations.',
    '4. Match length carefully: when the original line is short, keep the Burmese translation short and crisp while keeping full meaning. For longer turns, make sure the spoken Burmese fits comfortably within availableSeconds (~3.2 to 3.8 syllables per second).',
    '5. Use ONLY Myanmar Unicode script and Burmese punctuation (၊ ။). Transliterate foreign character names/places phonetically in Myanmar Unicode (e.g., ဂျွန်, မေရီ, အက်ဒမ်) so Nara Mini v1 speaks cleanly.',
    '6. NEVER output Speaker A, Speaker B, or any speaker labels in burmeseText.',
    '7. Output strict JSON: { "segments": Array<{ "segmentIndex": number, "burmeseText": string }> }.',
  ].join('\n');

  const userPrompt = JSON.stringify({
    sceneContext: params.storySummary,
    dialogueLines: params.plannedSegments.map((seg, idx) => ({
      segmentIndex: idx,
      speakerId: seg.speakerId,
      sourceStartSeconds: seg.sourceStartSeconds,
      sourceEndSeconds: seg.sourceEndSeconds,
      availableSeconds:
        Math.round(Math.max(0.3, seg.sourceEndSeconds - seg.sourceStartSeconds) * 1000) / 1000,
      originalDialogue: seg.originalTranscript,
      prevLine: idx > 0 ? params.plannedSegments[idx - 1].originalTranscript : null,
      nextLine:
        idx < params.plannedSegments.length - 1
          ? params.plannedSegments[idx + 1].originalTranscript
          : null,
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
      throw new Error(`Groq did not produce Burmese dialogue translation for segment ${idx + 1}.`);
    }
    const originalDurationSeconds =
      Math.round(Math.max(0, seg.sourceEndSeconds - seg.sourceStartSeconds) * 1000) / 1000;
    return {
      id: crypto.randomUUID(),
      index: idx,
      sourceStartSeconds: seg.sourceStartSeconds,
      sourceEndSeconds: seg.sourceEndSeconds,
      originalDurationSeconds,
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
      compressionRatioApplied: null,
      rewriteAttempts: 0,
    };
  });
}

export async function condenseBurmeseSegmentWithGroq(params: {
  originalTranscript: string;
  currentBurmeseText: string;
  targetMaxSeconds: number;
  currentDurationSeconds: number;
  attempt?: number;
}): Promise<string> {
  const apiKey = getGroqApiKey();
  if (!apiKey) {
    throw new Error('Groq API key is missing.');
  }
  const models = await selectAvailableGroqModels(apiKey);

  const systemPrompt = [
    'Rewrite this spoken Burmese movie dialogue line into shorter, punchier everyday conversational Myanmar Burmese so it fits inside targetMaxSeconds when spoken aloud.',
    'Rules:',
    '1. Keep the exact character perspective, meaning, and emotional intent of originalDialogue.',
    '2. Use natural everyday spoken Burmese (NOT literary/formal prose, NOT third-person narration).',
    '3. Trim filler words and wordiness so the spoken length drops noticeably below currentDurationSeconds.',
    '4. Use ONLY Myanmar Unicode script (transliterate foreign names phonetically, no English letters, no speaker labels).',
    '5. Output strict JSON: { "burmeseText": string }.',
  ].join('\n');

  const userPrompt = JSON.stringify({
    originalDialogue: params.originalTranscript,
    currentBurmeseText: params.currentBurmeseText,
    currentDurationSeconds: params.currentDurationSeconds,
    targetMaxSeconds: params.targetMaxSeconds,
    rewriteAttempt: params.attempt ?? 1,
  });

  const parsed = (await callGroqJson(apiKey, models, systemPrompt, userPrompt)) as {
    burmeseText?: string;
  };

  const cleaned = cleanMyanmarOutput(String(parsed.burmeseText ?? ''));
  return cleaned || params.currentBurmeseText;
}
