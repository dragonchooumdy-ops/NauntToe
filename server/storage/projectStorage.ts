import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {RecapProject, StudioSettings} from '../types.ts';

export const DATA_DIR = path.resolve(process.cwd(), 'data');
export const UPLOADS_DIR = path.resolve(process.cwd(), 'uploads');
const PROJECTS_FILE = path.join(DATA_DIR, 'projects.json');

export function ensureStorageDirectories(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, {recursive: true});
  }
  if (!fs.existsSync(UPLOADS_DIR)) {
    fs.mkdirSync(UPLOADS_DIR, {recursive: true});
  }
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

function readProjectsFile(): RecapProject[] {
  ensureStorageDirectories();
  if (!fs.existsSync(PROJECTS_FILE)) {
    return [];
  }
  try {
    const raw = fs.readFileSync(PROJECTS_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as RecapProject[]) : [];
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
    finalMp4Path: null,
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
      'title' | 'status' | 'statusNote' | 'durationSeconds' | 'finalMp4Path' | 'settings'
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
  return true;
}
