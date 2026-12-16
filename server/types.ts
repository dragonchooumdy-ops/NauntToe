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
  | 'create_subtitles';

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
