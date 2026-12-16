import {execFile} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {promisify} from 'node:util';
import * as ort from 'onnxruntime-node';
import type {NaraVoiceOption} from '../types.ts';
import {applySafeAudioTempoToWav, probeMediaDuration} from './ffmpegService.ts';

const execFileAsync = promisify(execFile);

export const NARA_MINI_VOICES: NaraVoiceOption[] = [
  {
    id: 'shoon',
    label: 'Shoon (Female)',
    language: 'Myanmar',
    gender: 'Female',
    description: 'Clear conversational female narrator from YeeNyunn/nara-mini-v1',
  },
  {
    id: 'thazin',
    label: 'Thazin (Female)',
    language: 'Myanmar',
    gender: 'Female',
    description: 'Expressive female storyteller voice from YeeNyunn/nara-mini-v1',
  },
  {
    id: 'ko-banyar',
    label: 'Ko Banyar (Male)',
    language: 'Myanmar',
    gender: 'Male',
    description: 'Deep narrative male voice from YeeNyunn/nara-mini-v1',
  },
  {
    id: 'htet-myat',
    label: 'Htet Myat (Male)',
    language: 'Myanmar',
    gender: 'Male',
    description: 'Crisp documentary male voice from YeeNyunn/nara-mini-v1',
  },
];

const SHARED_MODEL_FILES = [
  'LICENSE',
  'NOTICE',
  'inference_config.json',
  'frontend/__init__.py',
  'frontend/char_map.py',
  'frontend/g2p_my.py',
  'frontend/lexicon_exceptions.tsv',
  'frontend/mined_rules.tsv',
  'frontend/my_numbers.py',
  'frontend/nara_frontend.py',
  'frontend/nara_names.py',
];

const VOICE_FILES = ['voice.json', 'encoder.onnx', 'decoder.onnx'];

const MIN_REQUIRED_FREE_MEM_BYTES = 350 * 1024 * 1024;
const MIN_REQUIRED_FREE_DISK_BYTES = 450 * 1024 * 1024;

interface VoiceMetadata {
  vocab: Record<string, number>;
  centers: number[];
  styles: number[][];
}

interface LoadedNaraSession {
  voiceId: string;
  encoder: ort.InferenceSession;
  decoder: ort.InferenceSession;
  metadata: VoiceMetadata;
}

let activeSession: LoadedNaraSession | null = null;
let sessionPromise: Promise<LoadedNaraSession> | null = null;
let lastSynthesisVerified = false;

export interface NaraModelStatus {
  engineId: 'nara-mini-v1';
  engineName: 'Nara Mini v1';
  modelId: string;
  available: boolean;
  loaded: boolean;
  loadedVoiceId: string | null;
  weightsDetected: boolean;
  cachedVoices: string[];
  synthesisVerified: boolean;
  freeMemoryMb: number;
  freeStorageMb: number;
  insufficientResources: boolean;
  statusLabel: string;
  detail: string;
  costNote: string;
}

export function getNaraModelId(): string {
  return process.env.NARA_MINI_MODEL_ID?.trim() || 'YeeNyunn/nara-mini-v1';
}

export function getNaraModelDir(): string {
  return (
    process.env.NARA_MINI_MODEL_PATH?.trim() ||
    path.resolve(process.cwd(), 'models', 'nara-mini-v1')
  );
}

export function isVerifiedNaraVoice(voiceId: string): boolean {
  return NARA_MINI_VOICES.some((voice) => voice.id === voiceId);
}

export function getNaraVoice(voiceId: string): NaraVoiceOption {
  return NARA_MINI_VOICES.find((voice) => voice.id === voiceId) ?? NARA_MINI_VOICES[0];
}

function getSystemResourceHeadroom(): {
  freeMemoryMb: number;
  freeStorageMb: number;
  insufficientMemory: boolean;
  insufficientStorage: boolean;
} {
  const freeMem = os.freemem();
  let freeDisk = MIN_REQUIRED_FREE_DISK_BYTES;
  try {
    const stat = fs.statfsSync(process.cwd());
    freeDisk = Number(stat.bavail) * Number(stat.bsize);
  } catch {
    // Ignore if statfsSync unsupported
  }

  return {
    freeMemoryMb: Math.round(freeMem / (1024 * 1024)),
    freeStorageMb: Math.round(freeDisk / (1024 * 1024)),
    insufficientMemory: freeMem < MIN_REQUIRED_FREE_MEM_BYTES,
    insufficientStorage: freeDisk < MIN_REQUIRED_FREE_DISK_BYTES,
  };
}

function getCachedVoices(modelDir: string): string[] {
  return NARA_MINI_VOICES.map((v) => v.id).filter((voiceId) =>
    VOICE_FILES.every((file) =>
      fs.existsSync(path.join(modelDir, 'onnx', voiceId, file)),
    ),
  );
}

function hasSharedFrontendFiles(modelDir: string): boolean {
  return SHARED_MODEL_FILES.every((rel) =>
    fs.existsSync(path.join(modelDir, rel)),
  );
}

export function getNaraModelStatus(): NaraModelStatus {
  const modelId = getNaraModelId();
  const modelDir = getNaraModelDir();
  const cachedVoices = getCachedVoices(modelDir);
  const weightsDetected = cachedVoices.length > 0 && hasSharedFrontendFiles(modelDir);
  const resources = getSystemResourceHeadroom();
  const insufficientResources =
    resources.insufficientMemory || resources.insufficientStorage;

  const isLoaded = activeSession !== null;
  let statusLabel = 'Cached on Disk (Ready to Load)';
  let detail = `Official ${modelId} ONNX CPU assets cached for: ${cachedVoices.join(', ')}.`;

  if (insufficientResources) {
    statusLabel = 'Insufficient Memory or Storage';
    detail = `Free RAM (${resources.freeMemoryMb} MB) or disk (${resources.freeStorageMb} MB) is below safe threshold for Nara Mini v1.`;
  } else if (!weightsDetected) {
    statusLabel = 'Not Downloaded Yet (Auto-Downloads on First Use)';
    detail = `Official ${modelId} ONNX voice assets (~190 MB for selected voice) will be cached on first synthesis.`;
  } else if (isLoaded && lastSynthesisVerified) {
    statusLabel = 'Loaded & Synthesis Verified';
    detail = `Nara Mini v1 ONNX CPU runtime active with voice "${activeSession!.voiceId}".`;
  } else if (isLoaded) {
    statusLabel = 'ONNX Runtime Loaded';
    detail = `Nara Mini v1 loaded for voice "${activeSession!.voiceId}".`;
  }

  return {
    engineId: 'nara-mini-v1',
    engineName: 'Nara Mini v1',
    modelId,
    available: !insufficientResources,
    loaded: isLoaded,
    loadedVoiceId: activeSession?.voiceId ?? null,
    weightsDetected,
    cachedVoices,
    synthesisVerified: lastSynthesisVerified,
    freeMemoryMb: resources.freeMemoryMb,
    freeStorageMb: resources.freeStorageMb,
    insufficientResources,
    statusLabel,
    detail,
    costNote: '$0 local Apache 2.0 ONNX CPU inference (YeeNyunn/nara-mini-v1).',
  };
}

async function downloadFileAtomic(url: string, destPath: string): Promise<void> {
  fs.mkdirSync(path.dirname(destPath), {recursive: true});
  const tmpPath = `${destPath}.tmp`;
  const response = await fetch(url);
  if (!response.ok || !response.body) {
    throw new Error(`Failed to download ${url} (HTTP ${response.status}).`);
  }
  const arrayBuf = await response.arrayBuffer();
  fs.writeFileSync(tmpPath, Buffer.from(arrayBuf));
  fs.renameSync(tmpPath, destPath);
}

async function ensureVoiceAssetsCached(voiceId: string): Promise<string> {
  const modelId = getNaraModelId();
  const modelDir = getNaraModelDir();
  const resources = getSystemResourceHeadroom();

  const missingShared = SHARED_MODEL_FILES.filter(
    (rel) => !fs.existsSync(path.join(modelDir, rel)),
  );
  const missingVoice = VOICE_FILES.filter(
    (file) => !fs.existsSync(path.join(modelDir, 'onnx', voiceId, file)),
  );

  if ((missingShared.length > 0 || missingVoice.length > 0) && resources.insufficientStorage) {
    throw new Error(
      `Insufficient disk space (${resources.freeStorageMb} MB free) to cache ${modelId} voice "${voiceId}".`,
    );
  }

  const baseUrl = `https://huggingface.co/${modelId}/resolve/main`;
  for (const rel of missingShared) {
    await downloadFileAtomic(`${baseUrl}/${rel}`, path.join(modelDir, rel));
  }
  for (const file of missingVoice) {
    const rel = `onnx/${voiceId}/${file}`;
    await downloadFileAtomic(`${baseUrl}/${rel}`, path.join(modelDir, rel));
  }

  return path.join(modelDir, 'onnx', voiceId);
}

export async function loadNaraSession(voiceIdInput: string): Promise<LoadedNaraSession> {
  const voice = getNaraVoice(voiceIdInput);

  if (activeSession && activeSession.voiceId === voice.id) {
    return activeSession;
  }

  if (sessionPromise) {
    const existing = await sessionPromise;
    if (existing.voiceId === voice.id) {
      return existing;
    }
  }

  sessionPromise = (async () => {
    const resources = getSystemResourceHeadroom();
    if (resources.insufficientMemory) {
      throw new Error(
        `Insufficient free RAM (${resources.freeMemoryMb} MB) to load Nara Mini v1 ONNX model.`,
      );
    }

    const voiceDir = await ensureVoiceAssetsCached(voice.id);

    // Release previous voice model before loading new one (never hold multiple models in RAM)
    if (activeSession) {
      try {
        await activeSession.encoder.release();
        await activeSession.decoder.release();
      } catch {
        // Ignore release errors
      }
      activeSession = null;
    }

    const metadata = JSON.parse(
      fs.readFileSync(path.join(voiceDir, 'voice.json'), 'utf8'),
    ) as VoiceMetadata;

    const threads = Math.min(4, Math.max(1, os.cpus().length));
    const sessionOptions: ort.InferenceSession.SessionOptions = {
      executionProviders: ['cpu'],
      intraOpNumThreads: threads,
      interOpNumThreads: 1,
    };

    const encoder = await ort.InferenceSession.create(
      path.join(voiceDir, 'encoder.onnx'),
      sessionOptions,
    );
    const decoder = await ort.InferenceSession.create(
      path.join(voiceDir, 'decoder.onnx'),
      sessionOptions,
    );

    const loaded: LoadedNaraSession = {
      voiceId: voice.id,
      encoder,
      decoder,
      metadata,
    };
    activeSession = loaded;
    return loaded;
  })();

  try {
    return await sessionPromise;
  } finally {
    sessionPromise = null;
  }
}

function splitSpeechText(text: string, limit = 140): string[] {
  const units: string[] = [];
  const sentences = text.split(/(?<=[။!?…\n])\s*/u);
  for (const sentence of sentences) {
    const trimmedSentence = sentence.trim();
    if (!trimmedSentence) {
      continue;
    }
    if (trimmedSentence.length <= limit) {
      units.push(trimmedSentence);
      continue;
    }
    const clauses = trimmedSentence.split(/(?<=၊)\s*/u);
    for (let clause of clauses) {
      while (clause.length > limit) {
        let cut = clause.lastIndexOf(' ', limit);
        if (cut <= 0) {
          cut = limit;
        }
        units.push(clause.slice(0, cut));
        clause = clause.slice(cut).trim();
      }
      if (clause.trim()) {
        units.push(clause.trim());
      }
    }
  }

  return units;
}

async function phonemizePiecesWithOfficialFrontend(
  modelDir: string,
  pieces: string[],
  vocab: Record<string, number>,
): Promise<number[][]> {
  const pyScript = [
    'import sys, json, re',
    'sys.path.insert(0, sys.argv[1])',
    'from frontend.my_numbers import verbalize',
    'from frontend.nara_frontend import phonemize, prepare_names',
    'payload = json.loads(sys.stdin.read())',
    'vocab = payload["vocab"]',
    'out = []',
    'for piece in payload["pieces"]:',
    '    norm = verbalize(piece)',
    '    prepped = prepare_names(norm)',
    '    chars = phonemize(prepped)',
    '    tokens = [vocab[c] for c in chars if c in vocab]',
    '    out.append(tokens)',
    'print(json.dumps(out))',
  ].join('\n');

  const {stdout} = await execFileAsync(
    'python3',
    ['-c', pyScript, modelDir],
    {
      timeout: 15000,
      maxBuffer: 4 * 1024 * 1024,
      ...( {input: JSON.stringify({pieces, vocab})} as Record<string, unknown> ),
    },
  );
  return JSON.parse(stdout.trim()) as number[][];
}

async function phonemizePiecesSafe(
  modelDir: string,
  pieces: string[],
  vocab: Record<string, number>,
): Promise<number[][]> {
  // Spawn python3 with stdin pipe reliably across Node versions
  const {spawn} = await import('node:child_process');
  const pyScript = [
    'import sys, json',
    'sys.path.insert(0, sys.argv[1])',
    'from frontend.my_numbers import verbalize',
    'from frontend.nara_frontend import phonemize, prepare_names',
    'payload = json.loads(sys.stdin.read())',
    'vocab = payload["vocab"]',
    'out = []',
    'for piece in payload["pieces"]:',
    '    norm = verbalize(piece)',
    '    prepped = prepare_names(norm)',
    '    chars = phonemize(prepped)',
    '    tokens = [vocab[c] for c in chars if c in vocab]',
    '    out.append(tokens)',
    'print(json.dumps(out))',
  ].join('\n');

  return new Promise((resolve, reject) => {
    const child = spawn('python3', ['-c', pyScript, modelDir], {
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code !== 0) {
        reject(new Error(`Nara Burmese frontend failed (${code}): ${stderr}`));
        return;
      }
      try {
        resolve(JSON.parse(stdout.trim()) as number[][]);
      } catch (err) {
        reject(err);
      }
    });
    child.stdin.write(JSON.stringify({pieces, vocab}));
    child.stdin.end();
  });
}

function repeatAlongAxis2(
  tensor: ort.Tensor,
  durations: number[],
  totalFrames: number,
): ort.Tensor {
  const [, channels, seqLen] = tensor.dims as [number, number, number];
  const src = tensor.data as Float32Array;
  const out = new Float32Array(channels * totalFrames);

  for (let c = 0; c < channels; c++) {
    let writeIdx = c * totalFrames;
    const srcRowOffset = c * seqLen;
    for (let l = 0; l < seqLen; l++) {
      const value = src[srcRowOffset + l];
      const rep = durations[l];
      for (let r = 0; r < rep; r++) {
        out[writeIdx++] = value;
      }
    }
  }
  return new ort.Tensor('float32', out, [1, channels, totalFrames]);
}

function encodeMonoWav24k(samples: Float32Array): Buffer {
  const sampleRate = 24000;
  const dataBytes = samples.length * 2;
  const buffer = Buffer.alloc(44 + dataBytes);

  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + dataBytes, 4);
  buffer.write('WAVE', 8);
  buffer.write('fmt ', 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(dataBytes, 40);

  for (let i = 0; i < samples.length; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    const pcm = Math.round(clamped * 32767);
    buffer.writeInt16LE(pcm, 44 + i * 2);
  }
  return buffer;
}

export async function synthesizeBurmeseSpeechToWav(params: {
  voiceId: string;
  text: string;
  outputPath: string;
  speechSpeed?: number;
  interSentencePauseSeconds?: number;
}): Promise<{
  outputPath: string;
  durationSeconds: number;
  sampleCount: number;
}> {
  const cleanText = params.text.trim();
  if (!cleanText) {
    throw new Error('Cannot synthesize empty Burmese text.');
  }

  const session = await loadNaraSession(params.voiceId);
  const modelDir = getNaraModelDir();
  const pieces = splitSpeechText(cleanText);
  if (pieces.length === 0) {
    throw new Error('No speakable Burmese clauses found in text.');
  }

  const tokenLists = await phonemizePiecesSafe(
    modelDir,
    pieces,
    session.metadata.vocab,
  );

  const chunks: Float32Array[] = [];
  const pauseSec = Math.min(0.55, Math.max(0.12, params.interSentencePauseSeconds ?? 0.22));
  const pauseSamples = new Float32Array(Math.round(pauseSec * 24000));

  for (const tokens of tokenLists) {
    if (tokens.length === 0) {
      continue;
    }
    if (tokens.length > 508) {
      throw new Error('A recap passage exceeded the 508-phoneme Nara Mini v1 context limit.');
    }

    let bestIdx = 0;
    let bestDiff = Infinity;
    for (let i = 0; i < session.metadata.centers.length; i++) {
      const diff = Math.abs(session.metadata.centers[i] - tokens.length);
      if (diff < bestDiff) {
        bestDiff = diff;
        bestIdx = i;
      }
    }

    const styleVec = Float32Array.from(session.metadata.styles[bestIdx]);
    const styleTensor = new ort.Tensor('float32', styleVec, [1, styleVec.length]);
    const paddedTokens = BigInt64Array.from(
      [0, ...tokens, 0].map((val) => BigInt(val)),
    );
    const tokensTensor = new ort.Tensor('int64', paddedTokens, [
      1,
      paddedTokens.length,
    ]);

    const encOut = await session.encoder.run({
      tokens: tokensTensor,
      style: styleTensor,
    });

    const durData = encOut.durations.data as BigInt64Array | Int32Array;
    const durations: number[] = [];
    let totalFrames = 0;
    for (let i = 0; i < durData.length; i++) {
      const d = Number(durData[i]);
      if (d < 1) {
        throw new Error('Nara Mini v1 predicted invalid phoneme duration.');
      }
      durations.push(d);
      totalFrames += d;
    }

    if (totalFrames < 1 || totalFrames > 20000) {
      throw new Error('Nara Mini v1 predicted invalid frame count.');
    }

    const decOut = await session.decoder.run({
      prosody: repeatAlongAxis2(encOut.prosody, durations, totalFrames),
      text: repeatAlongAxis2(encOut.text, durations, totalFrames),
      style: styleTensor,
    });

    const firstKey = Object.keys(decOut)[0];
    const samples = decOut[firstKey].data as Float32Array;
    if (samples.length < 2400) {
      throw new Error('Nara Mini v1 produced too few audio samples.');
    }
    for (let i = 0; i < samples.length; i++) {
      if (!Number.isFinite(samples[i])) {
        throw new Error('Nara Mini v1 produced non-finite audio samples.');
      }
    }

    if (chunks.length > 0) {
      chunks.push(pauseSamples);
    }
    chunks.push(samples);
  }

  if (chunks.length === 0) {
    throw new Error(
      'Nara Mini v1 could not produce Myanmar phonemes for this segment.',
    );
  }

  const totalLen = chunks.reduce((acc, c) => acc + c.length, 0);
  const merged = new Float32Array(totalLen);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.length;
  }

  fs.mkdirSync(path.dirname(params.outputPath), {recursive: true});
  const wavBuffer = encodeMonoWav24k(merged);
  fs.writeFileSync(params.outputPath, wavBuffer);

  let probedDuration = await probeMediaDuration(params.outputPath);
  let measuredDuration =
    probedDuration > 0 ? probedDuration : Math.round((merged.length / 24000) * 1000) / 1000;

  if (!fs.existsSync(params.outputPath) || fs.statSync(params.outputPath).size <= 44 || measuredDuration <= 0) {
    throw new Error('Generated Nara Mini v1 audio file failed playability check.');
  }

  if (typeof params.speechSpeed === 'number' && Math.abs(params.speechSpeed - 1.0) > 0.02) {
    const fitted = await applySafeAudioTempoToWav(
      params.outputPath,
      params.outputPath,
      params.speechSpeed,
    );
    measuredDuration = fitted.durationSeconds;
  }

  lastSynthesisVerified = true;

  return {
    outputPath: params.outputPath,
    durationSeconds: measuredDuration,
    sampleCount: merged.length,
  };
}

export async function testNaraVoiceSynthesis(voiceId: string): Promise<{
  ok: boolean;
  voice: NaraVoiceOption;
  statusCode: number;
  audioBase64?: string;
  durationSeconds?: number;
  message: string;
}> {
  const voice = getNaraVoice(voiceId);
  try {
    const tmpWav = path.join(
      os.tmpdir(),
      `nt_recap_test_${voice.id}_${Date.now()}.wav`,
    );
    const sampleText =
      'မင်္ဂလာပါ။ အခုကြားနေရတာကတော့ နာရာ မီနီ ဗားရှင်း တစ် မြန်မာအသံ စမ်းသပ်ချက် ဖြစ်ပါတယ်။';

    const result = await synthesizeBurmeseSpeechToWav({
      voiceId: voice.id,
      text: sampleText,
      outputPath: tmpWav,
    });

    const audioBase64 = fs.readFileSync(tmpWav).toString('base64');
    try {
      fs.unlinkSync(tmpWav);
    } catch {
      // ignore temp cleanup failure
    }

    return {
      ok: true,
      voice,
      statusCode: 200,
      audioBase64,
      durationSeconds: result.durationSeconds,
      message: `Generated ${result.durationSeconds.toFixed(2)}s of real Myanmar speech with ${voice.label} (Nara Mini v1).`,
    };
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : 'Nara Mini v1 failed to synthesize Myanmar voice test.';
    return {
      ok: false,
      voice,
      statusCode: 503,
      message,
    };
  }
}

// Keep unused reference silenced without removing helper
void execFileAsync;
void phonemizePiecesWithOfficialFrontend;
