import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  PipelineStageState,
  RecapProject,
  StudioSettings,
} from '../types.ts';

export const DATA_DIR = path.resolve(process.cwd(), 'data');
export const UPLOADS_DIR = path.resolve(process.cwd(), 'uploads');
export const PROJECTS_ARTIFACTS_DIR = path.join(DATA_DIR, 'projects');
const PROJECTS_FILE = path.join(DATA_DIR, 'projects.json');

export function createPart3PendingStages(): PipelineStageState[] {
  return [
    {
      id: 'prepare_video',
      label: 'Preparing video',
      status: 'pending',
      detail: 'Waiting to inspect source video resolution, orientation, and storage.',
    },
    {
      id: 'sync_voiceover',
      label: 'Synchronizing voiceover',
      status: 'pending',
      detail: 'Waiting to synchronize Nara Mini v1 voiceover with movie audio.',
    },
    {
      id: 'render_subtitles',
      label: 'Rendering subtitles',
      status: 'pending',
      detail: 'Waiting to prepare Myanmar Unicode subtitle track.',
    },
    {
      id: 'encode_mp4',
      label: 'Encoding MP4',
      status: 'pending',
      detail: 'Waiting to encode H.264 / AAC MP4 with FFmpeg.',
    },
    {
      id: 'validate_mp4',
      label: 'Validating final video',
      status: 'pending',
      detail: 'Waiting to validate streams, codecs, and duration with FFprobe.',
    },
  ];
}

export function createInitialPipelineStages(): PipelineStageState[] {
  return [
    {
      id: 'upload',
      label: 'Uploading video',
      status: 'completed',
      detail: 'Original video saved in workspace.',
    },
    {
      id: 'extract_audio',
      label: 'Extracting audio',
      status: 'pending',
      detail: 'Waiting to extract audio track with FFmpeg.',
    },
    {
      id: 'transcribe',
      label: 'Transcribing movie',
      status: 'pending',
      detail: 'Waiting for AssemblyAI speech transcription.',
    },
    {
      id: 'understand_story',
      label: 'Filtering character dialogue',
      status: 'pending',
      detail: 'Waiting for Groq dialogue identification and timestamp verification.',
    },
    {
      id: 'generate_recap',
      label: 'Translating everyday Burmese dialogue',
      status: 'pending',
      detail: 'Waiting for natural conversational Myanmar dialogue translation.',
    },
    {
      id: 'generate_voiceover',
      label: 'Generating Nara Mini voiceover',
      status: 'pending',
      detail: 'Waiting for Nara Mini v1 audio synthesis.',
    },
    {
      id: 'create_subtitles',
      label: 'Creating subtitles',
      status: 'pending',
      detail: 'Waiting for measured-timing Myanmar SRT subtitles.',
    },
    ...createPart3PendingStages(),
  ];
}

export function ensureStorageDirectories(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, {recursive: true});
  }
  if (!fs.existsSync(UPLOADS_DIR)) {
    fs.mkdirSync(UPLOADS_DIR, {recursive: true});
  }
  if (!fs.existsSync(PROJECTS_ARTIFACTS_DIR)) {
    fs.mkdirSync(PROJECTS_ARTIFACTS_DIR, {recursive: true});
  }
}

export function getProjectArtifactDir(projectId: string): string {
  ensureStorageDirectories();
  const safeId = path.basename(projectId);
  const resolved = path.resolve(PROJECTS_ARTIFACTS_DIR, safeId);
  if (!resolved.startsWith(PROJECTS_ARTIFACTS_DIR + path.sep)) {
    throw new Error('Invalid project artifact directory.');
  }
  if (!fs.existsSync(resolved)) {
    fs.mkdirSync(resolved, {recursive: true});
  }
  return resolved;
}

export function resolveSafeUploadPath(storedFilename: string): string | null {
  if (!storedFilename || storedFilename.includes('\0')) {
    return null;
  }
  const safeName = path.basename(storedFilename);
  const resolved = path.resolve(UPLOADS_DIR, safeName);
  if (!resolved.startsWith(UPLOADS_DIR + path.sep)) {
    return null;
  }
  return resolved;
}

export function resolveSafeProjectArtifactPath(
  projectId: string,
  targetPath: string | null | undefined,
): string | null {
  if (!targetPath || targetPath.includes('\0')) {
    return null;
  }
  const baseDir = getProjectArtifactDir(projectId);
  const resolved = path.resolve(targetPath);
  if (!resolved.startsWith(baseDir + path.sep)) {
    return null;
  }
  return resolved;
}

function normalizeProject(raw: Partial<RecapProject>): RecapProject {
  const existingStages = Array.isArray(raw.pipelineStages) ? raw.pipelineStages : [];
  let normalizedStages: PipelineStageState[];
  if (existingStages.length === 12) {
    normalizedStages = existingStages;
  } else if (existingStages.length === 7) {
    normalizedStages = [...existingStages, ...createPart3PendingStages()];
  } else {
    normalizedStages = createInitialPipelineStages();
  }

  return {
    ...(raw as RecapProject),
    errorMessage: raw.errorMessage ?? null,
    finalMp4Path: raw.finalMp4Path ?? null,
    finalMp4Url: raw.finalMp4Url ?? null,
    finalDownloadUrl: raw.finalDownloadUrl ?? null,
    finalVideoDurationSeconds: raw.finalVideoDurationSeconds ?? null,
    finalFileSize: raw.finalFileSize ?? null,
    finalWidth: raw.finalWidth ?? null,
    finalHeight: raw.finalHeight ?? null,
    finalVideoCodec: raw.finalVideoCodec ?? null,
    finalAudioCodec: raw.finalAudioCodec ?? null,
    extractedAudioPath: raw.extractedAudioPath ?? null,
    transcript: raw.transcript ?? null,
    storySummary: raw.storySummary ?? null,
    segments: Array.isArray(raw.segments)
      ? raw.segments.map((seg) => ({
          ...seg,
          originalDurationSeconds:
            typeof seg.originalDurationSeconds === 'number'
              ? seg.originalDurationSeconds
              : Math.round(Math.max(0, seg.sourceEndSeconds - seg.sourceStartSeconds) * 1000) / 1000,
        }))
      : [],
    subtitleFilePath: raw.subtitleFilePath ?? null,
    subtitleUrl: raw.subtitleUrl ?? null,
    combinedVoiceoverPath: raw.combinedVoiceoverPath ?? null,
    combinedVoiceoverUrl: raw.combinedVoiceoverUrl ?? null,
    pipelineStages: normalizedStages,
  };
}

function readProjectsFile(): RecapProject[] {
  ensureStorageDirectories();
  if (!fs.existsSync(PROJECTS_FILE)) {
    return [];
  }
  try {
    const raw = fs.readFileSync(PROJECTS_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.map((item) => normalizeProject(item as Partial<RecapProject>))
      : [];
  } catch {
    return [];
  }
}

function writeProjectsFile(projects: RecapProject[]): void {
  ensureStorageDirectories();
  fs.writeFileSync(PROJECTS_FILE, JSON.stringify(projects, null, 2), 'utf8');
}

export function listProjects(): RecapProject[] {
  const projects = readProjectsFile();
  return projects.sort(
    (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime(),
  );
}

export function getProjectById(id: string): RecapProject | null {
  const projects = readProjectsFile();
  return projects.find((project) => project.id === id) ?? null;
}

export function createProject(params: {
  title: string;
  filename: string;
  storedFilename: string;
  mimeType: string;
  fileSize: number;
  durationSeconds: number;
  settings: StudioSettings;
}): RecapProject {
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const project: RecapProject = {
    id,
    title: params.title,
    filename: params.filename,
    storedFilename: params.storedFilename,
    mimeType: params.mimeType,
    fileSize: params.fileSize,
    durationSeconds: params.durationSeconds,
    videoUrl: `/api/projects/${id}/video`,
    createdAt: now,
    updatedAt: now,
    status: 'uploaded',
    statusNote: 'Video uploaded. Press Start Recap when ready.',
    errorMessage: null,
    finalMp4Path: null,
    finalMp4Url: null,
    finalDownloadUrl: null,
    finalVideoDurationSeconds: null,
    finalFileSize: null,
    finalWidth: null,
    finalHeight: null,
    finalVideoCodec: null,
    finalAudioCodec: null,
    extractedAudioPath: null,
    transcript: null,
    storySummary: null,
    segments: [],
    subtitleFilePath: null,
    subtitleUrl: null,
    combinedVoiceoverPath: null,
    combinedVoiceoverUrl: null,
    pipelineStages: createInitialPipelineStages(),
    settings: params.settings,
  };
  const projects = readProjectsFile();
  projects.unshift(project);
  writeProjectsFile(projects);
  return project;
}

export function updateProject(
  id: string,
  patch: Partial<
    Pick<
      RecapProject,
      | 'title'
      | 'status'
      | 'statusNote'
      | 'errorMessage'
      | 'durationSeconds'
      | 'finalMp4Path'
      | 'finalMp4Url'
      | 'finalDownloadUrl'
      | 'finalVideoDurationSeconds'
      | 'finalFileSize'
      | 'finalWidth'
      | 'finalHeight'
      | 'finalVideoCodec'
      | 'finalAudioCodec'
      | 'extractedAudioPath'
      | 'transcript'
      | 'storySummary'
      | 'segments'
      | 'subtitleFilePath'
      | 'subtitleUrl'
      | 'combinedVoiceoverPath'
      | 'combinedVoiceoverUrl'
      | 'pipelineStages'
      | 'settings'
    >
  >,
): RecapProject | null {
  const projects = readProjectsFile();
  const index = projects.findIndex((p) => p.id === id);
  if (index === -1) {
    return null;
  }
  const existing = projects[index];
  const updated: RecapProject = {
    ...existing,
    ...patch,
    settings: patch.settings ? {...existing.settings, ...patch.settings} : existing.settings,
    updatedAt: new Date().toISOString(),
  };
  projects[index] = updated;
  writeProjectsFile(projects);
  return updated;
}

export function deleteProject(id: string): boolean {
  const projects = readProjectsFile();
  const target = projects.find((p) => p.id === id);
  if (!target) {
    return false;
  }
  const remaining = projects.filter((p) => p.id !== id);
  writeProjectsFile(remaining);

  const filePath = resolveSafeUploadPath(target.storedFilename);
  if (filePath && fs.existsSync(filePath)) {
    try {
      fs.unlinkSync(filePath);
    } catch {
      // Ignore unlink failure if file already removed
    }
  }

  const artifactDir = path.resolve(PROJECTS_ARTIFACTS_DIR, path.basename(id));
  if (
    artifactDir.startsWith(PROJECTS_ARTIFACTS_DIR + path.sep) &&
    fs.existsSync(artifactDir)
  ) {
    try {
      fs.rmSync(artifactDir, {recursive: true, force: true});
    } catch {
      // Ignore cleanup errors
    }
  }
  return true;
}
