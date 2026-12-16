export type NavTab = 'home' | 'studio' | 'process' | 'projects' | 'settings';

export type RecapLanguage = 'my';
export type TtsEngine = 'nara-mini-v1';
export type SubtitleFontSize = 'small' | 'medium' | 'large';
export type SubtitleColor = '#FFFFFF' | '#FACC15' | '#67E8F9';

export type ProjectStatus =
  | 'uploaded'
  | 'queued'
  | 'extracting_audio'
  | 'transcribing'
  | 'understanding'
  | 'scripting'
  | 'synthesizing'
  | 'subtitling'
  | 'ready_for_render'
  | 'rendering'
  | 'completed'
  | 'blocked'
  | 'error';

export type PipelineStageId =
  | 'upload'
  | 'extract_audio'
  | 'transcribe'
  | 'understand_story'
  | 'generate_recap'
  | 'generate_voiceover'
  | 'create_subtitles'
  | 'prepare_video'
  | 'sync_voiceover'
  | 'render_subtitles'
  | 'encode_mp4'
  | 'validate_mp4';

export type PipelineStageStatus =
  | 'pending'
  | 'in_progress'
  | 'completed'
  | 'failed'
  | 'blocked';

export interface PipelineStageState {
  id: PipelineStageId;
  label: string;
  status: PipelineStageStatus;
  detail: string;
  progressCurrent?: number;
  progressTotal?: number;
}

export interface TranscriptUtterance {
  id: string;
  startSeconds: number;
  endSeconds: number;
  text: string;
  speakerId: string | null;
}

export interface TranscriptWord {
  startSeconds: number;
  endSeconds: number;
  text: string;
  speakerId: string | null;
}

export interface ProjectTranscript {
  text: string;
  languageCode: string | null;
  utterances: TranscriptUtterance[];
  words: TranscriptWord[];
}

export interface RecapSegment {
  id: string;
  index: number;
  sourceStartSeconds: number;
  sourceEndSeconds: number;
  originalDurationSeconds?: number;
  timelineStartSeconds: number;
  timelineEndSeconds: number;
  originalTranscript: string;
  burmeseText: string;
  speakerId: string | null;
  audioDurationSeconds: number;
  audioFilePath: string | null;
  audioUrl: string | null;
  timingConflict: boolean;
  timingNote: string | null;
  isNonDialogueScene: boolean;
  compressionRatioApplied?: number | null;
  rewriteAttempts?: number;
}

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
  errorMessage: string | null;
  finalMp4Path: string | null;
  finalMp4Url: string | null;
  finalDownloadUrl: string | null;
  finalVideoDurationSeconds: number | null;
  finalFileSize: number | null;
  finalWidth: number | null;
  finalHeight: number | null;
  finalVideoCodec: string | null;
  finalAudioCodec: string | null;
  extractedAudioPath: string | null;
  transcript: ProjectTranscript | null;
  storySummary: string | null;
  segments: RecapSegment[];
  subtitleFilePath: string | null;
  subtitleUrl: string | null;
  combinedVoiceoverPath: string | null;
  combinedVoiceoverUrl: string | null;
  pipelineStages: PipelineStageState[];
  settings: StudioSettings;
}

export interface NaraVoiceOption {
  id: string;
  label: string;
  language: string;
  gender: 'Female' | 'Male';
  description: string;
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
