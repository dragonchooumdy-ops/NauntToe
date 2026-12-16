import {useEffect, useState, type FormEvent} from 'react';
import {
  AlertCircle,
  CheckCircle2,
  KeyRound,
  Server,
  Volume2,
  XCircle,
} from 'lucide-react';
import {
  fetchSettingsStatus,
  saveSettingsKeys,
  testNaraVoice,
  testProviderConnection,
} from '../lib/api';
import type {SettingsStatusResponse} from '../types/recap';

interface SettingsPageProps {
  status: SettingsStatusResponse | null;
  loading: boolean;
  onStatusUpdated: (next: SettingsStatusResponse) => void;
}

export function SettingsPage({
  status,
  loading,
  onStatusUpdated,
}: SettingsPageProps) {
  const [groqInput, setGroqInput] = useState('');
  const [assemblyInput, setAssemblyInput] = useState('');
  const [savingKeys, setSavingKeys] = useState(false);
  const [saveMessage, setSaveMessage] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);

  const [testingGroq, setTestingGroq] = useState(false);
  const [groqTestResult, setGroqTestResult] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  const [testingAssembly, setTestingAssembly] = useState(false);
  const [assemblyTestResult, setAssemblyTestResult] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  const [testingVoice, setTestingVoice] = useState(false);
  const [testAudioUrl, setTestAudioUrl] = useState<string | null>(null);
  const [voiceTestResult, setVoiceTestResult] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  useEffect(() => {
    return () => {
      if (testAudioUrl) {
        URL.revokeObjectURL(testAudioUrl);
      }
    };
  }, [testAudioUrl]);

  async function handleSaveKeys(event: FormEvent) {
    event.preventDefault();
    if (!groqInput.trim() && !assemblyInput.trim()) {
      setSaveMessage({
        ok: false,
        text: 'Enter a Groq or AssemblyAI API key to save.',
      });
      return;
    }

    setSavingKeys(true);
    setSaveMessage(null);
    try {
      const updated = await saveSettingsKeys({
        groqApiKey: groqInput.trim() || undefined,
        assemblyAiApiKey: assemblyInput.trim() || undefined,
      });
      onStatusUpdated(updated);
      setGroqInput('');
      setAssemblyInput('');
      setGroqTestResult(null);
      setAssemblyTestResult(null);
      setSaveMessage({
        ok: true,
        text: 'API key configuration saved on backend. Run a connection test to verify.',
      });
    } catch (error) {
      setSaveMessage({
        ok: false,
        text: error instanceof Error ? error.message : 'Failed to save API keys.',
      });
    } finally {
      setSavingKeys(false);
    }
  }

  async function handleClearKey(provider: 'groq' | 'assemblyai') {
    setSavingKeys(true);
    setSaveMessage(null);
    try {
      const updated = await saveSettingsKeys(
        provider === 'groq' ? {clearGroq: true} : {clearAssemblyAi: true},
      );
      onStatusUpdated(updated);
      if (provider === 'groq') {
        setGroqTestResult(null);
      } else {
        setAssemblyTestResult(null);
      }
      setSaveMessage({
        ok: true,
        text: `${provider === 'groq' ? 'Groq' : 'AssemblyAI'} key removed from backend storage.`,
      });
    } catch (error) {
      setSaveMessage({
        ok: false,
        text: error instanceof Error ? error.message : 'Unable to clear API key.',
      });
    } finally {
      setSavingKeys(false);
    }
  }

  async function handleTestConnection(service: 'groq' | 'assemblyai') {
    if (service === 'groq') {
      setTestingGroq(true);
      setGroqTestResult(null);
      try {
        const res = await testProviderConnection('groq');
        setGroqTestResult(res);
      } catch (error) {
        setGroqTestResult({
          ok: false,
          message: error instanceof Error ? error.message : 'Connection test failed.',
        });
      } finally {
        setTestingGroq(false);
      }
      return;
    }

    setTestingAssembly(true);
    setAssemblyTestResult(null);
    try {
      const res = await testProviderConnection('assemblyai');
      setAssemblyTestResult(res);
    } catch (error) {
      setAssemblyTestResult({
        ok: false,
        message: error instanceof Error ? error.message : 'Connection test failed.',
      });
    } finally {
      setTestingAssembly(false);
    }
  }

  async function handleDefaultVoiceChange(voiceId: string) {
    try {
      const updated = await saveSettingsKeys({defaultVoiceId: voiceId});
      onStatusUpdated(updated);
      setVoiceTestResult(null);
    } catch {
      // ignore non-critical error
    }
  }

  async function handleTestVoice() {
    if (!status) {
      return;
    }
    setTestingVoice(true);
    setVoiceTestResult(null);
    if (testAudioUrl) {
      URL.revokeObjectURL(testAudioUrl);
      setTestAudioUrl(null);
    }

    try {
      const res = await testNaraVoice(status.defaultVoiceId);
      if (res.ok && res.audioBase64) {
        const bin = atob(res.audioBase64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) {
          bytes[i] = bin.charCodeAt(i);
        }
        const blob = new Blob([bytes], {type: 'audio/wav'});
        const url = URL.createObjectURL(blob);
        setTestAudioUrl(url);
      }
      setVoiceTestResult({ok: res.ok, message: res.message});
      const freshStatus = await fetchSettingsStatus();
      onStatusUpdated(freshStatus);
    } catch (error) {
      setVoiceTestResult({
        ok: false,
        message:
          error instanceof Error
            ? error.message
            : 'Network error while testing Nara Mini v1.',
      });
    } finally {
      setTestingVoice(false);
    }
  }

  if (loading && !status) {
    return (
      <div className="space-y-6">
        <div className="h-8 w-40 bg-slate-800 rounded-lg" />
        <div className="h-64 rounded-2xl bg-[#0B1325] border border-slate-800/80" />
        <div className="h-52 rounded-2xl bg-[#0B1325] border border-slate-800/80" />
      </div>
    );
  }

  const groqStatusLabel = !status?.groq.keyStatus.configured
    ? 'Missing Key'
    : groqTestResult === null
      ? 'Saved (Not Tested)'
      : groqTestResult.ok
        ? 'Connected'
        : 'Test Failed';

  const assemblyStatusLabel = !status?.assemblyAi.keyStatus.configured
    ? 'Missing Key'
    : assemblyTestResult === null
      ? 'Saved (Not Tested)'
      : assemblyTestResult.ok
        ? 'Connected'
        : 'Test Failed';

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl md:text-2xl font-bold text-white">Settings</h1>
        <p className="text-xs md:text-sm text-slate-400">
          Backend API keys, Nara Mini v1 ({status?.naraMiniV1.modelId ?? 'YeeNyunn/nara-mini-v1'}), and verified connection checks.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: API Key Configuration */}
        <form
          onSubmit={handleSaveKeys}
          className="lg:col-span-7 rounded-2xl bg-[#0B1325] border border-slate-800/90 p-5 md:p-6 space-y-6"
        >
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#101C36] border border-slate-800 flex items-center justify-center shrink-0">
              <KeyRound className="w-5 h-5 text-cyan-400" aria-hidden="true" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-white">
                Provider API Keys
              </h2>
              <p className="text-xs text-slate-400">
                Keys are encrypted on the backend server only and never stored in browser code or localStorage.
              </p>
            </div>
          </div>

          {saveMessage && (
            <div
              role="status"
              className={`rounded-xl p-3.5 text-xs md:text-sm flex items-start gap-2.5 border ${
                saveMessage.ok
                  ? 'bg-emerald-950/40 border-emerald-700/60 text-emerald-200'
                  : 'bg-red-950/40 border-red-700/60 text-red-200'
              }`}
            >
              {saveMessage.ok ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" aria-hidden="true" />
              ) : (
                <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" aria-hidden="true" />
              )}
              <span>{saveMessage.text}</span>
            </div>
          )}

          {/* Groq API Key */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label
                htmlFor="groq-api-key"
                className="text-sm font-medium text-white"
              >
                Groq API Key
              </label>
              <span className="text-xs font-mono text-slate-300">
                {status?.groq.keyStatus.configured
                  ? `Saved (${status.groq.keyStatus.maskedHint})`
                  : 'Not configured'}
              </span>
            </div>

            <div className="flex flex-col sm:flex-row gap-2">
              <input
                id="groq-api-key"
                type="password"
                autoComplete="off"
                placeholder={
                  status?.groq.keyStatus.configured
                    ? 'Enter new key to replace saved Groq key'
                    : 'gsk_...'
                }
                value={groqInput}
                onChange={(e) => setGroqInput(e.target.value)}
                className="flex-1 min-h-[46px] px-3.5 rounded-xl bg-[#101C36] border border-slate-700/80 text-sm text-white placeholder:text-slate-500 focus:border-cyan-400 focus:outline-none"
              />
              <button
                type="button"
                disabled={testingGroq}
                onClick={() => handleTestConnection('groq')}
                className="min-h-[46px] px-4 rounded-xl bg-[#101C36] hover:bg-[#16264A] border border-slate-700 text-cyan-300 text-xs md:text-sm font-medium disabled:opacity-45 whitespace-nowrap"
              >
                {testingGroq ? 'Testing...' : 'Test Connection'}
              </button>
              {status?.groq.keyStatus.source === 'settings' && (
                <button
                  type="button"
                  disabled={savingKeys}
                  onClick={() => handleClearKey('groq')}
                  className="min-h-[46px] px-3.5 rounded-xl bg-[#101C36] hover:bg-red-950/60 border border-slate-700 text-slate-300 hover:text-red-200 text-xs font-medium whitespace-nowrap"
                >
                  Clear
                </button>
              )}
            </div>

            <p className="text-xs text-slate-400">{status?.groq.costNote}</p>

            {groqTestResult && (
              <p
                role="status"
                className={`text-xs flex items-start gap-1.5 ${
                  groqTestResult.ok ? 'text-emerald-300' : 'text-red-300'
                }`}
              >
                {groqTestResult.ok ? (
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                ) : (
                  <XCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                )}
                <span>{groqTestResult.message}</span>
              </p>
            )}
          </div>

          <div className="h-px bg-slate-800/80" />

          {/* AssemblyAI API Key */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label
                htmlFor="assemblyai-api-key"
                className="text-sm font-medium text-white"
              >
                AssemblyAI API Key
              </label>
              <span className="text-xs font-mono text-slate-300">
                {status?.assemblyAi.keyStatus.configured
                  ? `Saved (${status.assemblyAi.keyStatus.maskedHint})`
                  : 'Not configured'}
              </span>
            </div>

            <div className="flex flex-col sm:flex-row gap-2">
              <input
                id="assemblyai-api-key"
                type="password"
                autoComplete="off"
                placeholder={
                  status?.assemblyAi.keyStatus.configured
                    ? 'Enter new key to replace saved AssemblyAI key'
                    : 'Enter AssemblyAI API key'
                }
                value={assemblyInput}
                onChange={(e) => setAssemblyInput(e.target.value)}
                className="flex-1 min-h-[46px] px-3.5 rounded-xl bg-[#101C36] border border-slate-700/80 text-sm text-white placeholder:text-slate-500 focus:border-cyan-400 focus:outline-none"
              />
              <button
                type="button"
                disabled={testingAssembly}
                onClick={() => handleTestConnection('assemblyai')}
                className="min-h-[46px] px-4 rounded-xl bg-[#101C36] hover:bg-[#16264A] border border-slate-700 text-cyan-300 text-xs md:text-sm font-medium disabled:opacity-45 whitespace-nowrap"
              >
                {testingAssembly ? 'Testing...' : 'Test Connection'}
              </button>
              {status?.assemblyAi.keyStatus.source === 'settings' && (
                <button
                  type="button"
                  disabled={savingKeys}
                  onClick={() => handleClearKey('assemblyai')}
                  className="min-h-[46px] px-3.5 rounded-xl bg-[#101C36] hover:bg-red-950/60 border border-slate-700 text-slate-300 hover:text-red-200 text-xs font-medium whitespace-nowrap"
                >
                  Clear
                </button>
              )}
            </div>

            <p className="text-xs text-slate-400">{status?.assemblyAi.costNote}</p>

            {assemblyTestResult && (
              <p
                role="status"
                className={`text-xs flex items-start gap-1.5 ${
                  assemblyTestResult.ok ? 'text-emerald-300' : 'text-red-300'
                }`}
              >
                {assemblyTestResult.ok ? (
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                ) : (
                  <XCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                )}
                <span>{assemblyTestResult.message}</span>
              </p>
            )}
          </div>

          <button
            type="submit"
            disabled={savingKeys}
            className="min-h-[48px] px-6 rounded-xl bg-blue-600 hover:bg-blue-500 active:bg-blue-700 text-white text-sm font-semibold transition-colors disabled:opacity-50"
          >
            {savingKeys ? 'Saving Configuration...' : 'Save Configuration'}
          </button>
        </form>

        {/* Right: Nara Mini v1 & Actual Status */}
        <div className="lg:col-span-5 space-y-6">
          {/* Nara Mini v1 Voice & Test */}
          <div className="rounded-2xl bg-[#0B1325] border border-slate-800/90 p-5 md:p-6 space-y-5">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-[#101C36] border border-slate-800 flex items-center justify-center shrink-0">
                <Volume2 className="w-5 h-5 text-cyan-400" aria-hidden="true" />
              </div>
              <div className="space-y-0.5">
                <h2 className="text-base font-semibold text-white">
                  Nara Mini v1
                </h2>
                <p
                  className={`text-xs font-medium ${
                    status?.naraMiniV1.synthesisVerified
                      ? 'text-emerald-300'
                      : 'text-amber-300'
                  }`}
                >
                  {status?.naraMiniV1.statusLabel ?? 'Checking model availability...'}
                </p>
              </div>
            </div>

            <p className="text-xs text-slate-400 leading-relaxed">
              {status?.naraMiniV1.detail}
            </p>

            <dl className="space-y-2 text-xs">
              <div className="flex justify-between gap-4">
                <dt className="text-slate-400">Model ID</dt>
                <dd className="font-mono text-slate-200">
                  {status?.naraMiniV1.modelId ?? 'YeeNyunn/nara-mini-v1'}
                </dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-slate-400">Cached Voices</dt>
                <dd className="font-mono text-slate-200">
                  {status?.naraMiniV1.cachedVoices?.length
                    ? status.naraMiniV1.cachedVoices.join(', ')
                    : 'None yet'}
                </dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-slate-400">Model Loading Status</dt>
                <dd className="text-slate-200 font-medium">
                  {status?.naraMiniV1.loaded
                    ? `Loaded (${status.naraMiniV1.loadedVoiceId})`
                    : 'Not Loaded'}
                </dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-slate-400">Synthesis Status</dt>
                <dd
                  className={
                    status?.naraMiniV1.synthesisVerified
                      ? 'text-emerald-300 font-medium'
                      : 'text-amber-300 font-medium'
                  }
                >
                  {status?.naraMiniV1.synthesisVerified ? 'Verified' : 'Not Tested Yet'}
                </dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-slate-400">Free Memory / Storage</dt>
                <dd className="font-mono text-slate-300">
                  {status
                    ? `${status.naraMiniV1.freeMemoryMb} MB / ${status.naraMiniV1.freeStorageMb} MB`
                    : '--'}
                </dd>
              </div>
            </dl>

            <div className="space-y-2">
              <label
                htmlFor="settings-nara-voice"
                className="block text-xs font-medium text-slate-400"
              >
                Verified Myanmar Voice
              </label>
              <select
                id="settings-nara-voice"
                value={status?.defaultVoiceId ?? 'shoon'}
                onChange={(e) => handleDefaultVoiceChange(e.target.value)}
                className="w-full min-h-[46px] px-3.5 rounded-xl bg-[#101C36] border border-slate-700/80 text-sm text-white focus:border-cyan-400 focus:outline-none"
              >
                {(status?.voices ?? []).map((voice) => (
                  <option key={voice.id} value={voice.id}>
                    {voice.label} — {voice.language}
                  </option>
                ))}
              </select>
            </div>

            <button
              type="button"
              disabled={testingVoice || !status}
              onClick={handleTestVoice}
              className="w-full min-h-[46px] px-4 rounded-xl bg-[#101C36] hover:bg-[#16264A] border border-cyan-500/50 text-cyan-200 text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
            >
              <Volume2 className="w-4 h-4 text-cyan-400" aria-hidden="true" />
              <span>
                {testingVoice
                  ? 'Synthesizing Myanmar Voice...'
                  : 'Test Voice (Nara Mini v1)'}
              </span>
            </button>

            {voiceTestResult && (
              <div
                role="status"
                className={`rounded-xl p-3 text-xs flex items-start gap-2 border ${
                  voiceTestResult.ok
                    ? 'bg-emerald-950/40 border-emerald-700/60 text-emerald-200'
                    : 'bg-red-950/40 border-red-700/60 text-red-200'
                }`}
              >
                {voiceTestResult.ok ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" aria-hidden="true" />
                ) : (
                  <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" aria-hidden="true" />
                )}
                <span>{voiceTestResult.message}</span>
              </div>
            )}

            {testAudioUrl && (
              <audio
                controls
                autoPlay
                src={testAudioUrl}
                className="w-full h-10"
              />
            )}
          </div>

          {/* Connection & Model Status Summary */}
          <div className="rounded-2xl bg-[#0B1325] border border-slate-800/90 p-5 md:p-6 space-y-4">
            <div className="flex items-center gap-2.5">
              <Server className="w-4 h-4 text-cyan-400" aria-hidden="true" />
              <h2 className="text-base font-semibold text-white">
                Connection &amp; Model Status
              </h2>
            </div>

            <dl className="space-y-3 text-xs md:text-sm">
              <div className="flex items-center justify-between gap-4">
                <dt className="text-slate-400">Groq Recap API</dt>
                <dd
                  className={
                    groqTestResult?.ok
                      ? 'text-emerald-300 font-medium'
                      : groqTestResult?.ok === false
                        ? 'text-red-300 font-medium'
                        : 'text-amber-300 font-medium'
                  }
                >
                  {groqStatusLabel}
                </dd>
              </div>

              <div className="flex items-center justify-between gap-4">
                <dt className="text-slate-400">AssemblyAI STT</dt>
                <dd
                  className={
                    assemblyTestResult?.ok
                      ? 'text-emerald-300 font-medium'
                      : assemblyTestResult?.ok === false
                        ? 'text-red-300 font-medium'
                        : 'text-amber-300 font-medium'
                  }
                >
                  {assemblyStatusLabel}
                </dd>
              </div>

              <div className="flex items-center justify-between gap-4">
                <dt className="text-slate-400">Nara Mini v1</dt>
                <dd
                  className={
                    status?.naraMiniV1.synthesisVerified
                      ? 'text-emerald-300 font-medium'
                      : 'text-amber-300 font-medium'
                  }
                >
                  {status?.naraMiniV1.synthesisVerified
                    ? 'Synthesis Verified'
                    : status?.naraMiniV1.weightsDetected
                      ? 'Cached (Run Test Voice)'
                      : 'Not Downloaded'}
                </dd>
              </div>

              <div className="flex items-center justify-between gap-4">
                <dt className="text-slate-400">FFmpeg Engine</dt>
                <dd
                  className={
                    status?.ffmpeg.available
                      ? 'text-emerald-300 font-medium'
                      : 'text-amber-300 font-medium'
                  }
                >
                  {status?.ffmpeg.available ? 'Available ($0)' : 'Not Detected'}
                </dd>
              </div>
            </dl>

            {status?.ffmpeg.available && (
              <p className="text-[11px] font-mono text-slate-500 truncate">
                {status.ffmpeg.version}
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
