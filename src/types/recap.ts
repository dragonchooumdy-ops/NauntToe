export type NavTab = 'home' | 'studio' | 'process' | 'projects' | 'settings';

export type RecapLanguage = 'my';
export type TtsEngine = 'nara-mini-v1';
export type SubtitleFontSize = 'small' | 'medium' | 'large';
export type SubtitleColor = '#FFFFFF' | '#FACC15' | '#67E8F9';

export type ProjectStatus =
  | 'uploaded'
  | 'queued'
  | 'transcribing'
  | 'scripting'
  | 'synthesizing'
  | 'rendering'
  | 'completed'
  | 'error';

export interface StudioSettings {
  language: RecapLanguage;
  ttsEngine: TtsEngine;
  voiceId: string;
  speechSpeed: number;
  subtitlesEnabled: boolean;
  subtitleFontSize: SubtitleFontSize;
  subtitleColor: SubtitleColor;
}

export interface RecapProject {
  id: string;
  title: string;
  filename: string;
  storedFilename: string;
  mimeType: string;
  fileSize: number;
  durationSeconds: number;
  videoUrl: string;
  createdAt: string;
  updatedAt: string;
  status: ProjectStatus;
  statusNote: string;
  finalMp4Path: string | null;
  settings: StudioSettings;
}

export interface NaraVoiceOption {
  id: string;
  label: string;
  language: string;
  gender: 'Female' | 'Male';
  description: string;
  basePitchHz: number;
}

export interface MaskedKeyStatus {
  configured: boolean;
  source: 'env' | 'settings' | 'none';
  maskedHint: string;
}

export interface SettingsStatusResponse {
  groq: {
    provider: 'Groq';
    keyStatus: MaskedKeyStatus;
    targetLanguage: 'Myanmar';
    pipelineReadyInPart1: false;
    costNote: string;
  };
  assemblyAi: {
    provider: 'AssemblyAI';
    keyStatus: MaskedKeyStatus;
    pipelineReadyInPart1: false;
    costNote: string;
  };
  naraMiniV1: {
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
  };
  voices: NaraVoiceOption[];
  defaultVoiceId: string;
  ffmpeg: {
    available: boolean;
    ffprobeAvailable: boolean;
    version: string;
    costNote: string;
  };
}
