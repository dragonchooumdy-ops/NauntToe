import type {ProjectStatus, StudioSettings, SubtitleFontSize} from '../types/recap';

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return '0 B';
  }
  const units = ['B', 'KB', 'MB', 'GB'];
  const idx = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const value = bytes / Math.pow(1024, idx);
  return `${value >= 100 || idx === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[idx]}`;
}

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) {
    return '00:00';
  }
  const total = Math.round(seconds);
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hrs > 0) {
    return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function formatTimestampPrecise(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) {
    return '00:00.00';
  }
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${String(mins).padStart(2, '0')}:${secs.toFixed(2).padStart(5, '0')}`;
}

export function formatRelativeDate(isoDate: string): string {
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) {
    return 'Just now';
  }
  return date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function getStatusLabel(status: ProjectStatus): string {
  switch (status) {
    case 'uploaded':
      return 'Ready in Studio';
    case 'queued':
      return 'Queued';
    case 'extracting_audio':
      return 'Extracting Audio';
    case 'transcribing':
      return 'Transcribing';
    case 'understanding':
      return 'Filtering Dialogue';
    case 'scripting':
      return 'Translating Burmese';
    case 'synthesizing':
      return 'Synthesizing Voice';
    case 'subtitling':
      return 'Creating Subtitles';
    case 'ready_for_render':
      return 'Voiceover & SRT Ready';
    case 'rendering':
      return 'Rendering';
    case 'completed':
      return 'Completed';
    case 'blocked':
      return 'Model Blocked';
    case 'error':
      return 'Pipeline Error';
    default:
      return 'Draft';
  }
}

export const SUBTITLE_PREVIEW_PX: Record<SubtitleFontSize, number> = {
  small: 13,
  medium: 16,
  large: 20,
};

export const DEFAULT_STUDIO_SETTINGS: StudioSettings = {
  language: 'my',
  ttsEngine: 'nara-mini-v1',
  voiceId: 'shoon',
  speechSpeed: 1.0,
  subtitlesEnabled: true,
  subtitleFontSize: 'medium',
  subtitleColor: '#FFFFFF',
};
