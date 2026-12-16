import {getAssemblyAiApiKey, getAssemblyAiKeyStatus} from '../storage/secretStorage.ts';
import type {MaskedKeyStatus} from '../types.ts';

export interface TranscriptionSegment {
  startSeconds: number;
  endSeconds: number;
  text: string;
}

export interface TranscriptionServiceInfo {
  provider: 'AssemblyAI';
  keyStatus: MaskedKeyStatus;
  pipelineReadyInPart1: false;
  costNote: string;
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

export async function transcribeVideoForRecap(_videoPath: string): Promise<TranscriptionSegment[]> {
  throw new Error('Transcription pipeline execution will be implemented in Part 2.');
}
