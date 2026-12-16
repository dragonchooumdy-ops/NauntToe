import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {NaraVoiceOption} from '../types.ts';

export const NARA_MINI_VOICES: NaraVoiceOption[] = [
  {
    id: 'nara-mm-su',
    label: 'Su Myat (Female)',
    language: 'Myanmar',
    gender: 'Female',
    description: 'Clear narrative tone suited for dramatic and mystery recaps',
    basePitchHz: 440,
  },
  {
    id: 'nara-mm-thura',
    label: 'Thura (Male)',
    language: 'Myanmar',
    gender: 'Male',
    description: 'Deep documentary voice suited for thriller and action recaps',
    basePitchHz: 293.66,
  },
  {
    id: 'nara-mm-hnin',
    label: 'Hnin Wai (Female)',
    language: 'Myanmar',
    gender: 'Female',
    description: 'Warm conversational delivery for romance and family recaps',
    basePitchHz: 493.88,
  },
  {
    id: 'nara-mm-kyaw',
    label: 'Kyaw Zin (Male)',
    language: 'Myanmar',
    gender: 'Male',
    description: 'Crisp fast-paced narrator for sci-fi and adventure recaps',
    basePitchHz: 329.63,
  },
];

const MIN_REQUIRED_FREE_MEM_BYTES = 256 * 1024 * 1024; // 256 MB
const MIN_REQUIRED_FREE_DISK_BYTES = 512 * 1024 * 1024; // 512 MB

export interface NaraModelStatus {
  engineId: 'nara-mini-v1';
  engineName: 'Nara Mini v1';
  available: boolean;
  loaded: boolean;
  weightsDetected: boolean;
  synthesisVerified: boolean;
  freeMemoryMb: number;
  freeStorageMb: number;
  insufficientResources: boolean;
  statusLabel: string;
  detail: string;
  costNote: string;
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
    // Fallback if statfsSync is unavailable
  }

  return {
    freeMemoryMb: Math.round(freeMem / (1024 * 1024)),
    freeStorageMb: Math.round(freeDisk / (1024 * 1024)),
    insufficientMemory: freeMem < MIN_REQUIRED_FREE_MEM_BYTES,
    insufficientStorage: freeDisk < MIN_REQUIRED_FREE_DISK_BYTES,
  };
}

export function getNaraModelStatus(): NaraModelStatus {
  const configuredPath = process.env.NARA_MINI_MODEL_PATH?.trim();
  const defaultLocalPath = path.resolve(process.cwd(), 'models', 'nara-mini-v1');
  const weightsDetected = Boolean(
    (configuredPath && fs.existsSync(configuredPath)) || fs.existsSync(defaultLocalPath),
  );
  const resources = getSystemResourceHeadroom();
  const insufficientResources =
    resources.insufficientMemory || resources.insufficientStorage;

  let statusLabel = 'Model Not Loaded';
  let detail =
    'Nara Mini v1 model weights and Myanmar synthesis runtime are not installed yet (scheduled for Part 2).';

  if (insufficientResources) {
    statusLabel = 'Insufficient Memory or Storage';
    detail = `Available memory (${resources.freeMemoryMb} MB) or storage (${resources.freeStorageMb} MB) is below the minimum required for Nara Mini v1 model loading.`;
  } else if (weightsDetected) {
    statusLabel = 'Weights Detected (Runtime Not Loaded)';
    detail =
      'Local model files were detected on disk, but Myanmar speech synthesis runtime loading is scheduled for Part 2.';
  }

  return {
    engineId: 'nara-mini-v1',
    engineName: 'Nara Mini v1',
    available: weightsDetected && !insufficientResources,
    loaded: false,
    weightsDetected,
    synthesisVerified: false,
    freeMemoryMb: resources.freeMemoryMb,
    freeStorageMb: resources.freeStorageMb,
    insufficientResources,
    statusLabel,
    detail,
    costNote: '$0 local model runtime (no paid TTS API required).',
  };
}

export async function testNaraVoiceSynthesis(
  voiceId: string,
  _speed = 1.0,
): Promise<{
  ok: boolean;
  voice: NaraVoiceOption;
  statusCode: number;
  message: string;
}> {
  const voice = getNaraVoice(voiceId);
  const modelStatus = getNaraModelStatus();

  if (modelStatus.insufficientResources) {
    return {
      ok: false,
      voice,
      statusCode: 507,
      message: `Insufficient memory (${modelStatus.freeMemoryMb} MB free) or storage (${modelStatus.freeStorageMb} MB free) to load Nara Mini v1.`,
    };
  }

  if (!modelStatus.weightsDetected || !modelStatus.loaded) {
    return {
      ok: false,
      voice,
      statusCode: 503,
      message: `Nara Mini v1 Myanmar speech model is not loaded yet (${voice.label}). Real Myanmar voice synthesis will be integrated in Part 2.`,
    };
  }

  return {
    ok: false,
    voice,
    statusCode: 503,
    message: 'Nara Mini v1 speech synthesis is not verified in Part 1.',
  };
}
