import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {MaskedKeyStatus} from '../types.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const VAULT_KEY_PATH = path.join(DATA_DIR, '.vault.key');
const SECRETS_PATH = path.join(DATA_DIR, '.secrets.enc');
const SETTINGS_PATH = path.join(DATA_DIR, 'settings.json');

interface EncryptedSecretsPayload {
  iv: string;
  authTag: string;
  ciphertext: string;
}

interface StoredSecrets {
  groqApiKey?: string;
  assemblyAiApiKey?: string;
}

export interface AppPreferences {
  defaultVoiceId: string;
}

const DEFAULT_VOICE_ID = 'nara-mm-su';

function ensureDataDir(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, {recursive: true, mode: 0o700});
  }
}

function getOrCreateVaultKey(): Buffer {
  ensureDataDir();
  if (fs.existsSync(VAULT_KEY_PATH)) {
    const hex = fs.readFileSync(VAULT_KEY_PATH, 'utf8').trim();
    if (/^[0-9a-f]{64}$/i.test(hex)) {
      return Buffer.from(hex, 'hex');
    }
  }
  const key = crypto.randomBytes(32);
  fs.writeFileSync(VAULT_KEY_PATH, key.toString('hex'), {mode: 0o600});
  return key;
}

function readStoredSecrets(): StoredSecrets {
  try {
    if (!fs.existsSync(SECRETS_PATH)) {
      return {};
    }
    const raw = fs.readFileSync(SECRETS_PATH, 'utf8');
    const parsed = JSON.parse(raw) as EncryptedSecretsPayload;
    const key = getOrCreateVaultKey();
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      key,
      Buffer.from(parsed.iv, 'hex'),
    );
    decipher.setAuthTag(Buffer.from(parsed.authTag, 'hex'));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(parsed.ciphertext, 'hex')),
      decipher.final(),
    ]);
    return JSON.parse(decrypted.toString('utf8')) as StoredSecrets;
  } catch {
    return {};
  }
}

function writeStoredSecrets(secrets: StoredSecrets): void {
  ensureDataDir();
  const key = getOrCreateVaultKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const plaintext = Buffer.from(JSON.stringify(secrets), 'utf8');
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const authTag = cipher.getAuthTag();
  const payload: EncryptedSecretsPayload = {
    iv: iv.toString('hex'),
    authTag: authTag.toString('hex'),
    ciphertext: encrypted.toString('hex'),
  };
  fs.writeFileSync(SECRETS_PATH, JSON.stringify(payload), {mode: 0o600});
}

function maskApiKey(key: string): string {
  const trimmed = key.trim();
  if (trimmed.length <= 8) {
    return '••••';
  }
  return `${trimmed.slice(0, 4)}••••${trimmed.slice(-4)}`;
}

export function getGroqApiKey(): string | null {
  const envKey = process.env.GROQ_API_KEY?.trim();
  if (envKey) {
    return envKey;
  }
  const stored = readStoredSecrets();
  return stored.groqApiKey?.trim() || null;
}

export function getAssemblyAiApiKey(): string | null {
  const envKey = process.env.ASSEMBLYAI_API_KEY?.trim();
  if (envKey) {
    return envKey;
  }
  const stored = readStoredSecrets();
  return stored.assemblyAiApiKey?.trim() || null;
}

export function getGroqKeyStatus(): MaskedKeyStatus {
  const envKey = process.env.GROQ_API_KEY?.trim();
  if (envKey) {
    return {configured: true, source: 'env', maskedHint: maskApiKey(envKey)};
  }
  const stored = readStoredSecrets().groqApiKey?.trim();
  if (stored) {
    return {configured: true, source: 'settings', maskedHint: maskApiKey(stored)};
  }
  return {configured: false, source: 'none', maskedHint: ''};
}

export function getAssemblyAiKeyStatus(): MaskedKeyStatus {
  const envKey = process.env.ASSEMBLYAI_API_KEY?.trim();
  if (envKey) {
    return {configured: true, source: 'env', maskedHint: maskApiKey(envKey)};
  }
  const stored = readStoredSecrets().assemblyAiApiKey?.trim();
  if (stored) {
    return {configured: true, source: 'settings', maskedHint: maskApiKey(stored)};
  }
  return {configured: false, source: 'none', maskedHint: ''};
}

export function saveApiKeys(input: {
  groqApiKey?: string;
  assemblyAiApiKey?: string;
  clearGroq?: boolean;
  clearAssemblyAi?: boolean;
}): void {
  const current = readStoredSecrets();
  if (input.clearGroq) {
    delete current.groqApiKey;
  } else if (typeof input.groqApiKey === 'string' && input.groqApiKey.trim()) {
    current.groqApiKey = input.groqApiKey.trim();
  }

  if (input.clearAssemblyAi) {
    delete current.assemblyAiApiKey;
  } else if (typeof input.assemblyAiApiKey === 'string' && input.assemblyAiApiKey.trim()) {
    current.assemblyAiApiKey = input.assemblyAiApiKey.trim();
  }

  writeStoredSecrets(current);
}

export function getPreferences(): AppPreferences {
  try {
    if (!fs.existsSync(SETTINGS_PATH)) {
      return {defaultVoiceId: DEFAULT_VOICE_ID};
    }
    const parsed = JSON.parse(fs.readFileSync(SETTINGS_PATH, 'utf8')) as Partial<AppPreferences>;
    return {
      defaultVoiceId:
        typeof parsed.defaultVoiceId === 'string' && parsed.defaultVoiceId.trim()
          ? parsed.defaultVoiceId
          : DEFAULT_VOICE_ID,
    };
  } catch {
    return {defaultVoiceId: DEFAULT_VOICE_ID};
  }
}

export function savePreferences(patch: Partial<AppPreferences>): AppPreferences {
  ensureDataDir();
  const next: AppPreferences = {
    ...getPreferences(),
    ...patch,
  };
  fs.writeFileSync(SETTINGS_PATH, JSON.stringify(next, null, 2), 'utf8');
  return next;
}
