import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, {type NextFunction, type Request, type Response} from 'express';
import multer from 'multer';
import {getFfmpegStatus, probeVideoDuration} from '../services/ffmpegService.ts';
import {getGroqServiceInfo, testGroqConnection} from '../services/groqRecapService.ts';
import {
  isProjectProcessing,
  runRecapPipelinePart2,
  runRenderPipelinePart3Only,
} from '../services/pipelineService.ts';
import {ALLOWED_SUBTITLE_COLORS} from '../services/subtitleService.ts';
import {
  getTranscriptionServiceInfo,
  testAssemblyAiConnection,
} from '../services/transcriptionService.ts';
import {
  NARA_MINI_VOICES,
  getNaraModelStatus,
  isVerifiedNaraVoice,
  testNaraVoiceSynthesis,
} from '../services/ttsService.ts';
import {
  UPLOADS_DIR,
  createProject,
  deleteProject,
  ensureStorageDirectories,
  getProjectById,
  listProjects,
  resolveSafeProjectArtifactPath,
  resolveSafeUploadPath,
  updateProject,
} from '../storage/projectStorage.ts';
import {
  getPreferences,
  saveApiKeys,
  savePreferences,
} from '../storage/secretStorage.ts';
import type {
  StudioSettings,
  SubtitleColor,
  SubtitleFontSize,
} from '../types.ts';

ensureStorageDirectories();

const MAX_VIDEO_BYTES = 500 * 1024 * 1024; // 500 MB
const ALLOWED_EXTENSIONS = new Set(['.mp4', '.mov']);
const ALLOWED_MIME_TYPES = new Set([
  'video/mp4',
  'video/quicktime',
  'video/x-m4v',
  'application/octet-stream',
]);

const uploadStorage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    ensureStorageDirectories();
    cb(null, UPLOADS_DIR);
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const safeExt = ALLOWED_EXTENSIONS.has(ext) ? ext : '.mp4';
    cb(null, `${crypto.randomUUID()}${safeExt}`);
  },
});

const uploadMiddleware = multer({
  storage: uploadStorage,
  limits: {
    fileSize: MAX_VIDEO_BYTES,
    files: 1,
  },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const mime = file.mimetype.toLowerCase();
    if (!ALLOWED_EXTENSIONS.has(ext)) {
      cb(new Error('Unsupported file format. Please select an MP4 or MOV video.'));
      return;
    }
    if (!ALLOWED_MIME_TYPES.has(mime)) {
      cb(new Error('Unsupported video MIME type. Only MP4 and MOV videos are allowed.'));
      return;
    }
    cb(null, true);
  },
});

function sanitizeSettings(
  raw: Partial<StudioSettings> | undefined,
  fallbackVoiceId: string,
): StudioSettings {
  const voiceId =
    typeof raw?.voiceId === 'string' && isVerifiedNaraVoice(raw.voiceId)
      ? raw.voiceId
      : isVerifiedNaraVoice(fallbackVoiceId)
        ? fallbackVoiceId
        : NARA_MINI_VOICES[0].id;

  const rawSpeed = Number(raw?.speechSpeed);
  const speechSpeed = Number.isFinite(rawSpeed)
    ? Math.min(1.5, Math.max(0.75, Math.round(rawSpeed * 100) / 100))
    : 1.0;

  const fontSize: SubtitleFontSize =
    raw?.subtitleFontSize === 'small' ||
    raw?.subtitleFontSize === 'medium' ||
    raw?.subtitleFontSize === 'large'
      ? raw.subtitleFontSize
      : 'medium';

  const subtitleColor: SubtitleColor = ALLOWED_SUBTITLE_COLORS.includes(
    raw?.subtitleColor as SubtitleColor,
  )
    ? (raw?.subtitleColor as SubtitleColor)
    : '#FFFFFF';

  return {
    language: 'my',
    ttsEngine: 'nara-mini-v1',
    voiceId,
    speechSpeed,
    subtitlesEnabled: typeof raw?.subtitlesEnabled === 'boolean' ? raw.subtitlesEnabled : true,
    subtitleFontSize: fontSize,
    subtitleColor,
  };
}

function deriveTitleFromFilename(filename: string): string {
  const base = path.basename(filename, path.extname(filename)).trim();
  return base || 'Untitled Recap';
}

export function createApiRouter(): express.Router {
  const router = express.Router();

  router.get('/health', (_req: Request, res: Response) => {
    res.json({ok: true, app: 'NT Recap', phase: 'Part 3'});
  });

  // Projects
  router.get('/projects', (_req: Request, res: Response) => {
    res.json({projects: listProjects()});
  });

  router.get('/projects/:id', (req: Request, res: Response) => {
    const project = getProjectById(String(req.params.id));
    if (!project) {
      res.status(404).json({error: 'Project not found.'});
      return;
    }
    res.json({project});
  });

  router.post(
    '/projects/upload',
    (req: Request, res: Response, next: NextFunction) => {
      uploadMiddleware.single('video')(req, res, (err: unknown) => {
        if (err instanceof multer.MulterError) {
          if (err.code === 'LIMIT_FILE_SIZE') {
            res.status(400).json({
              error: 'Video exceeds the 500 MB upload limit for this workspace.',
            });
            return;
          }
          res.status(400).json({error: err.message});
          return;
        }
        if (err instanceof Error) {
          res.status(400).json({error: err.message});
          return;
        }
        next();
      });
    },
    async (req: Request, res: Response) => {
      const file = req.file;
      if (!file) {
        res.status(400).json({error: 'No video file received.'});
        return;
      }

      if (file.size <= 0) {
        try {
          fs.unlinkSync(file.path);
        } catch {
          // ignore
        }
        res.status(400).json({error: 'Uploaded video file is empty.'});
        return;
      }

      let parsedSettings: Partial<StudioSettings> | undefined;
      if (typeof req.body?.settings === 'string') {
        try {
          parsedSettings = JSON.parse(req.body.settings) as Partial<StudioSettings>;
        } catch {
          parsedSettings = undefined;
        }
      }

      const prefs = getPreferences();
      const settings = sanitizeSettings(parsedSettings, prefs.defaultVoiceId);

      const clientDuration = Number(req.body?.durationSeconds);
      const probedDuration = await probeVideoDuration(file.path);
      const durationSeconds =
        probedDuration > 0
          ? probedDuration
          : Number.isFinite(clientDuration) && clientDuration > 0
            ? Math.round(clientDuration * 10) / 10
            : 0;

      const replaceProjectId =
        typeof req.body?.replaceProjectId === 'string' && req.body.replaceProjectId.trim()
          ? req.body.replaceProjectId.trim()
          : null;

      if (replaceProjectId) {
        deleteProject(replaceProjectId);
      }

      const ext = path.extname(file.originalname).toLowerCase();
      const normalizedMime =
        ext === '.mov'
          ? 'video/quicktime'
          : file.mimetype === 'application/octet-stream'
            ? 'video/mp4'
            : file.mimetype;

      const project = createProject({
        title: deriveTitleFromFilename(file.originalname),
        filename: path.basename(file.originalname),
        storedFilename: file.filename,
        mimeType: normalizedMime,
        fileSize: file.size,
        durationSeconds,
        settings,
      });

      res.status(201).json({project});
    },
  );

  router.get('/projects/:id/video', (req: Request, res: Response) => {
    const project = getProjectById(String(req.params.id));
    if (!project) {
      res.status(404).json({error: 'Project not found.'});
      return;
    }

    const filePath = resolveSafeUploadPath(project.storedFilename);
    if (!filePath || !fs.existsSync(filePath)) {
      res.status(404).json({error: 'Video file not found on server.'});
      return;
    }

    const stat = fs.statSync(filePath);
    const total = stat.size;
    const range = req.headers.range;

    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Content-Type', project.mimeType || 'video/mp4');

    if (range) {
      const parts = range.replace(/bytes=/, '').split('-');
      const start = Number.parseInt(parts[0] ?? '0', 10);
      const end = parts[1] ? Number.parseInt(parts[1], 10) : total - 1;

      if (
        Number.isNaN(start) ||
        Number.isNaN(end) ||
        start < 0 ||
        end >= total ||
        start > end
      ) {
        res.status(416).setHeader('Content-Range', `bytes */${total}`).end();
        return;
      }

      const chunkSize = end - start + 1;
      res.status(206);
      res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
      res.setHeader('Content-Length', chunkSize);
      fs.createReadStream(filePath, {start, end}).pipe(res);
      return;
    }

    res.setHeader('Content-Length', total);
    fs.createReadStream(filePath).pipe(res);
  });

  router.patch('/projects/:id', (req: Request, res: Response) => {
    const id = String(req.params.id);
    const existing = getProjectById(id);
    if (!existing) {
      res.status(404).json({error: 'Project not found.'});
      return;
    }

    const body = (req.body ?? {}) as {
      title?: unknown;
      durationSeconds?: unknown;
      settings?: Partial<StudioSettings>;
    };

    const nextTitle =
      typeof body.title === 'string' && body.title.trim()
        ? body.title.trim().slice(0, 120)
        : existing.title;

    const nextDuration =
      typeof body.durationSeconds === 'number' &&
      Number.isFinite(body.durationSeconds) &&
      body.durationSeconds > 0
        ? Math.round(body.durationSeconds * 10) / 10
        : existing.durationSeconds;

    const nextSettings = body.settings
      ? sanitizeSettings({...existing.settings, ...body.settings}, existing.settings.voiceId)
      : existing.settings;

    const updated = updateProject(id, {
      title: nextTitle,
      durationSeconds: nextDuration,
      settings: nextSettings,
    });

    res.json({project: updated});
  });

  function buildSafeDispositionFilename(title: string, ext: 'mp4' | 'srt'): string {
    const asciiBase = title
      .normalize('NFKD')
      .replace(/[^\x20-\x7E]/g, '')
      .replace(/[^a-zA-Z0-9._-]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 64);
    const fallbackName = `${asciiBase || 'nt_recap'}.${ext}`;
    const cleanUtf8 = title.replace(/[\r\n"/\\<>:*?|]/g, '_').trim().slice(0, 80) || 'nt_recap';
    const encodedUtf8 = encodeURIComponent(`${cleanUtf8}.${ext}`);
    return `attachment; filename="${fallbackName}"; filename*=UTF-8''${encodedUtf8}`;
  }

  function streamMp4File(
    req: Request,
    res: Response,
    filePath: string,
    options: {asAttachment: boolean; title: string},
  ): void {
    if (!fs.existsSync(filePath)) {
      res.status(404).json({error: 'Rendered MP4 file was not found on server.'});
      return;
    }

    let stat: fs.Stats;
    try {
      fs.accessSync(filePath, fs.constants.R_OK);
      stat = fs.statSync(filePath);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to read MP4 file.';
      res.status(500).json({error: `Final MP4 file cannot be read: ${msg}`});
      return;
    }

    if (!stat.isFile() || stat.size <= 0) {
      res.status(500).json({error: 'Final MP4 file is empty or invalid on server.'});
      return;
    }

    const total = stat.size;
    const range = req.headers.range;

    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Content-Type', 'video/mp4');
    res.setHeader('Cache-Control', 'no-store');
    if (options.asAttachment) {
      res.setHeader(
        'Content-Disposition',
        buildSafeDispositionFilename(options.title, 'mp4'),
      );
    }

    if (req.method === 'HEAD') {
      res.setHeader('Content-Length', total);
      res.status(200).end();
      return;
    }

    if (range) {
      const parts = range.replace(/bytes=/, '').split('-');
      const start = Number.parseInt(parts[0] ?? '0', 10);
      const end = parts[1] ? Number.parseInt(parts[1], 10) : total - 1;

      if (
        Number.isNaN(start) ||
        Number.isNaN(end) ||
        start < 0 ||
        end >= total ||
        start > end
      ) {
        res.status(416).setHeader('Content-Range', `bytes */${total}`).end();
        return;
      }

      const chunkSize = end - start + 1;
      res.status(206);
      res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
      res.setHeader('Content-Length', chunkSize);

      const stream = fs.createReadStream(filePath, {start, end});
      stream.on('error', (err) => {
        console.error('MP4 range stream error:', err);
        if (!res.headersSent) {
          res.status(500).json({error: `Failed to stream MP4: ${err.message}`});
        } else {
          res.destroy(err);
        }
      });
      res.on('close', () => {
        if (!stream.destroyed) {
          stream.destroy();
        }
      });
      stream.pipe(res);
      return;
    }

    res.setHeader('Content-Length', total);
    const stream = fs.createReadStream(filePath);
    stream.on('error', (err) => {
      console.error('MP4 download stream error:', err);
      if (!res.headersSent) {
        res.status(500).json({error: `Failed to stream MP4: ${err.message}`});
      } else {
        res.destroy(err);
      }
    });
    res.on('close', () => {
      if (!stream.destroyed) {
        stream.destroy();
      }
    });
    stream.pipe(res);
  }

  router.post('/projects/:id/start', (req: Request, res: Response) => {
    const id = String(req.params.id);
    const existing = getProjectById(id);
    if (!existing) {
      res.status(404).json({error: 'Project not found.'});
      return;
    }

    if (isProjectProcessing(id)) {
      res.json({project: existing});
      return;
    }

    const body = (req.body ?? {}) as {settings?: Partial<StudioSettings>};
    const nextSettings = body.settings
      ? sanitizeSettings({...existing.settings, ...body.settings}, existing.settings.voiceId)
      : existing.settings;

    const updated = updateProject(id, {
      settings: nextSettings,
      status: 'queued',
      statusNote: 'Starting full recap & MP4 render pipeline...',
      errorMessage: null,
    });

    void runRecapPipelinePart2(id);

    res.json({
      project: updated,
    });
  });

  router.post('/projects/:id/render', (req: Request, res: Response) => {
    const id = String(req.params.id);
    const existing = getProjectById(id);
    if (!existing) {
      res.status(404).json({error: 'Project not found.'});
      return;
    }

    if (isProjectProcessing(id)) {
      res.json({project: existing});
      return;
    }

    const voiceoverPath = resolveSafeProjectArtifactPath(
      id,
      existing.combinedVoiceoverPath,
    );
    if (!voiceoverPath || !fs.existsSync(voiceoverPath)) {
      res.status(400).json({
        error: 'Voiceover audio is not ready yet. Run Start Recap first.',
      });
      return;
    }

    const body = (req.body ?? {}) as {settings?: Partial<StudioSettings>};
    const nextSettings = body.settings
      ? sanitizeSettings({...existing.settings, ...body.settings}, existing.settings.voiceId)
      : existing.settings;

    const updated = updateProject(id, {
      settings: nextSettings,
      status: 'rendering',
      statusNote: 'Preparing final MP4 render...',
      errorMessage: null,
    });

    void runRenderPipelinePart3Only(id);

    res.json({project: updated});
  });

  router.get('/projects/:id/final-video', (req: Request, res: Response) => {
    const project = getProjectById(String(req.params.id));
    if (!project) {
      res.status(404).json({error: 'Project not found.'});
      return;
    }
    if (!project.finalMp4Path) {
      res.status(404).json({error: 'Final MP4 has not been rendered for this project yet.'});
      return;
    }
    const safePath = resolveSafeProjectArtifactPath(project.id, project.finalMp4Path);
    if (!safePath) {
      res.status(403).json({error: 'Invalid final video path.'});
      return;
    }
    streamMp4File(req, res, safePath, {
      asAttachment: req.query.download === '1',
      title: `${project.title}_nt_recap`,
    });
  });

  router.get('/projects/:id/download', (req: Request, res: Response) => {
    const project = getProjectById(String(req.params.id));
    if (!project) {
      res.status(404).json({error: 'Project not found.'});
      return;
    }
    if (!project.finalMp4Path) {
      res.status(404).json({error: 'Final MP4 has not been rendered for this project yet.'});
      return;
    }
    const safePath = resolveSafeProjectArtifactPath(project.id, project.finalMp4Path);
    if (!safePath) {
      res.status(403).json({error: 'Invalid final video path.'});
      return;
    }
    streamMp4File(req, res, safePath, {
      asAttachment: true,
      title: `${project.title}_nt_recap`,
    });
  });

  router.get('/projects/:id/segments/:segmentId/audio', (req: Request, res: Response) => {
    const project = getProjectById(String(req.params.id));
    if (!project) {
      res.status(404).json({error: 'Project not found.'});
      return;
    }
    const segment = project.segments.find((s) => s.id === String(req.params.segmentId));
    if (!segment || !segment.audioFilePath) {
      res.status(404).json({error: 'Segment audio not found.'});
      return;
    }
    const safePath = resolveSafeProjectArtifactPath(project.id, segment.audioFilePath);
    if (!safePath || !fs.existsSync(safePath)) {
      res.status(404).json({error: 'Segment audio file missing on server.'});
      return;
    }
    res.setHeader('Content-Type', 'audio/wav');
    res.sendFile(safePath);
  });

  router.get('/projects/:id/voiceover', (req: Request, res: Response) => {
    const project = getProjectById(String(req.params.id));
    if (!project || !project.combinedVoiceoverPath) {
      res.status(404).json({error: 'Combined voiceover not available yet.'});
      return;
    }
    const safePath = resolveSafeProjectArtifactPath(
      project.id,
      project.combinedVoiceoverPath,
    );
    if (!safePath || !fs.existsSync(safePath)) {
      res.status(404).json({error: 'Voiceover file missing on server.'});
      return;
    }
    res.setHeader('Content-Type', 'audio/wav');
    res.sendFile(safePath);
  });

  router.get('/projects/:id/subtitles', (req: Request, res: Response) => {
    const project = getProjectById(String(req.params.id));
    if (!project || !project.subtitleFilePath) {
      res.status(404).json({error: 'Subtitles not available yet.'});
      return;
    }
    const safePath = resolveSafeProjectArtifactPath(project.id, project.subtitleFilePath);
    if (!safePath || !fs.existsSync(safePath)) {
      res.status(404).json({error: 'Subtitle file missing on server.'});
      return;
    }
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    if (req.query.download === '1') {
      res.setHeader(
        'Content-Disposition',
        buildSafeDispositionFilename(project.title, 'srt'),
      );
    }
    res.sendFile(safePath);
  });

  router.delete('/projects/:id', (req: Request, res: Response) => {
    const deleted = deleteProject(String(req.params.id));
    if (!deleted) {
      res.status(404).json({error: 'Project not found.'});
      return;
    }
    res.json({ok: true});
  });

  // Settings & services
  router.get('/settings/status', async (_req: Request, res: Response) => {
    const prefs = getPreferences();
    const ffmpeg = await getFfmpegStatus();
    res.json({
      groq: getGroqServiceInfo(),
      assemblyAi: getTranscriptionServiceInfo(),
      naraMiniV1: getNaraModelStatus(),
      voices: NARA_MINI_VOICES,
      defaultVoiceId: isVerifiedNaraVoice(prefs.defaultVoiceId)
        ? prefs.defaultVoiceId
        : NARA_MINI_VOICES[0].id,
      ffmpeg,
    });
  });

  router.post('/settings/keys', async (req: Request, res: Response) => {
    const body = (req.body ?? {}) as {
      groqApiKey?: unknown;
      assemblyAiApiKey?: unknown;
      clearGroq?: unknown;
      clearAssemblyAi?: unknown;
      defaultVoiceId?: unknown;
    };

    saveApiKeys({
      groqApiKey: typeof body.groqApiKey === 'string' ? body.groqApiKey : undefined,
      assemblyAiApiKey:
        typeof body.assemblyAiApiKey === 'string' ? body.assemblyAiApiKey : undefined,
      clearGroq: body.clearGroq === true,
      clearAssemblyAi: body.clearAssemblyAi === true,
    });

    if (typeof body.defaultVoiceId === 'string' && isVerifiedNaraVoice(body.defaultVoiceId)) {
      savePreferences({defaultVoiceId: body.defaultVoiceId});
    }

    const prefs = getPreferences();
    const ffmpeg = await getFfmpegStatus();
    res.json({
      ok: true,
      groq: getGroqServiceInfo(),
      assemblyAi: getTranscriptionServiceInfo(),
      naraMiniV1: getNaraModelStatus(),
      voices: NARA_MINI_VOICES,
      defaultVoiceId: prefs.defaultVoiceId,
      ffmpeg,
    });
  });

  router.post('/settings/test-connection', async (req: Request, res: Response) => {
    const body = (req.body ?? {}) as {service?: unknown};
    if (body.service === 'groq') {
      const result = await testGroqConnection();
      res.json(result);
      return;
    }
    if (body.service === 'assemblyai') {
      const result = await testAssemblyAiConnection();
      res.json(result);
      return;
    }
    res.status(400).json({ok: false, message: 'Invalid service requested.'});
  });

  router.post('/tts/test', async (req: Request, res: Response) => {
    const body = (req.body ?? {}) as {voiceId?: unknown};
    const requestedVoice =
      typeof body.voiceId === 'string' && isVerifiedNaraVoice(body.voiceId)
        ? body.voiceId
        : getPreferences().defaultVoiceId;

    const result = await testNaraVoiceSynthesis(requestedVoice);
    res.status(result.statusCode).json({
      ok: result.ok,
      engine: 'Nara Mini v1',
      voice: result.voice,
      audioBase64: result.audioBase64,
      durationSeconds: result.durationSeconds,
      message: result.message,
    });
  });

  router.use((_req: Request, res: Response) => {
    res.status(404).json({error: 'API endpoint not found.'});
  });

  router.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    console.error('Unhandled API route error:', err);
    if (res.headersSent) {
      return;
    }
    const message = err instanceof Error ? err.message : 'Internal server error.';
    res.status(500).json({error: message});
  });

  return router;
}
