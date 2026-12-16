import {getGroqApiKey, getGroqKeyStatus} from '../storage/secretStorage.ts';
import type {MaskedKeyStatus} from '../types.ts';

export interface GroqServiceInfo {
  provider: 'Groq';
  keyStatus: MaskedKeyStatus;
  targetLanguage: 'Myanmar';
  pipelineReadyInPart1: false;
  costNote: string;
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

export async function generateMyanmarRecapScript(_params: {
  transcriptSegments: Array<{startSeconds: number; endSeconds: number; text: string}>;
  durationSeconds: number;
}): Promise<string> {
  throw new Error('Groq Myanmar recap generation will be implemented in Part 2.');
}
