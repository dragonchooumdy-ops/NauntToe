import type {
  NaraVoiceOption,
  RecapProject,
  SettingsStatusResponse,
  StudioSettings,
} from '../types/recap';

async function parseJson<T>(response: Response): Promise<T> {
  const data = (await response.json()) as T & {error?: string};
  if (!response.ok) {
    throw new Error(data.error || `Request failed (${response.status})`);
  }
  return data;
}

export async function fetchProjects(): Promise<RecapProject[]> {
  const res = await fetch('/api/projects');
  const data = await parseJson<{projects: RecapProject[]}>(res);
  return data.projects;
}

export function uploadVideoProject(
  file: File,
  settings: StudioSettings,
  options: {
    durationSeconds?: number;
    replaceProjectId?: string | null;
    onProgress?: (percent: number) => void;
  } = {},
): Promise<RecapProject> {
  return new Promise((resolve, reject) => {
    const formData = new FormData();
    formData.append('video', file);
    formData.append('settings', JSON.stringify(settings));
    if (typeof options.durationSeconds === 'number' && options.durationSeconds > 0) {
      formData.append('durationSeconds', String(options.durationSeconds));
    }
    if (options.replaceProjectId) {
      formData.append('replaceProjectId', options.replaceProjectId);
    }

    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/projects/upload');

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && options.onProgress) {
        const pct = Math.min(100, Math.round((event.loaded / event.total) * 100));
        options.onProgress(pct);
      }
    };

    xhr.onload = () => {
      try {
        const parsed = JSON.parse(xhr.responseText) as {
          project?: RecapProject;
          error?: string;
        };
        if (xhr.status >= 200 && xhr.status < 300 && parsed.project) {
          resolve(parsed.project);
        } else {
          reject(new Error(parsed.error || `Upload failed (${xhr.status})`));
        }
      } catch {
        reject(new Error(`Upload failed (${xhr.status})`));
      }
    };

    xhr.onerror = () => {
      reject(new Error('Network error while uploading video.'));
    };

    xhr.send(formData);
  });
}

export async function updateProjectApi(
  id: string,
  patch: {title?: string; durationSeconds?: number; settings?: Partial<StudioSettings>},
): Promise<RecapProject> {
  const res = await fetch(`/api/projects/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify(patch),
  });
  const data = await parseJson<{project: RecapProject}>(res);
  return data.project;
}

export async function fetchProjectById(id: string): Promise<RecapProject> {
  const res = await fetch(`/api/projects/${encodeURIComponent(id)}`);
  const data = await parseJson<{project: RecapProject}>(res);
  return data.project;
}

export async function fetchSubtitlesText(id: string): Promise<string> {
  const res = await fetch(`/api/projects/${encodeURIComponent(id)}/subtitles`);
  if (!res.ok) {
    throw new Error('Unable to load subtitle file.');
  }
  return res.text();
}

export async function startProjectRecapApi(
  id: string,
  settings: StudioSettings,
): Promise<{project: RecapProject}> {
  const res = await fetch(`/api/projects/${encodeURIComponent(id)}/start`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({settings}),
  });
  return parseJson<{project: RecapProject}>(res);
}

export async function renderProjectApi(
  id: string,
  settings?: StudioSettings,
): Promise<{project: RecapProject}> {
  const res = await fetch(`/api/projects/${encodeURIComponent(id)}/render`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify(settings ? {settings} : {}),
  });
  return parseJson<{project: RecapProject}>(res);
}

export async function verifyAndDownloadFinalMp4(
  downloadUrl: string,
  suggestedFilename: string,
): Promise<void> {
  const headRes = await fetch(downloadUrl, {method: 'HEAD'});
  if (!headRes.ok) {
    let errorMessage = `Download failed (HTTP ${headRes.status}).`;
    try {
      const errRes = await fetch(downloadUrl);
      const text = await errRes.text();
      const parsed = JSON.parse(text) as {error?: string};
      if (parsed.error) {
        errorMessage = parsed.error;
      }
    } catch {
      // Keep HTTP status error message
    }
    throw new Error(errorMessage);
  }

  const contentType = headRes.headers.get('content-type') ?? '';
  if (!contentType.toLowerCase().includes('video/mp4')) {
    throw new Error(
      `Unexpected download response type (${contentType || 'unknown'}). Expected video/mp4.`,
    );
  }

  const link = document.createElement('a');
  link.href = downloadUrl;
  link.download = suggestedFilename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

export async function deleteProjectApi(id: string): Promise<void> {
  const res = await fetch(`/api/projects/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
  await parseJson<{ok: boolean}>(res);
}

export async function fetchSettingsStatus(): Promise<SettingsStatusResponse> {
  const res = await fetch('/api/settings/status');
  return parseJson<SettingsStatusResponse>(res);
}

export async function saveSettingsKeys(payload: {
  groqApiKey?: string;
  assemblyAiApiKey?: string;
  clearGroq?: boolean;
  clearAssemblyAi?: boolean;
  defaultVoiceId?: string;
}): Promise<SettingsStatusResponse> {
  const res = await fetch('/api/settings/keys', {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify(payload),
  });
  return parseJson<SettingsStatusResponse>(res);
}

export async function testProviderConnection(
  service: 'groq' | 'assemblyai',
): Promise<{ok: boolean; message: string}> {
  const res = await fetch('/api/settings/test-connection', {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({service}),
  });
  return parseJson<{ok: boolean; message: string}>(res);
}

export async function testNaraVoice(
  voiceId: string,
): Promise<{
  ok: boolean;
  engine: string;
  voice: NaraVoiceOption;
  audioBase64?: string;
  durationSeconds?: number;
  message: string;
}> {
  const res = await fetch('/api/tts/test', {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({voiceId}),
  });
  return (await res.json()) as {
    ok: boolean;
    engine: string;
    voice: NaraVoiceOption;
    audioBase64?: string;
    durationSeconds?: number;
    message: string;
  };
}
