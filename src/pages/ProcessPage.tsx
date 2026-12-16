import {ArrowLeft, CheckCircle2, Clock, Film, FolderKanban} from 'lucide-react';
import {
  formatDuration,
  formatFileSize,
  getStatusLabel,
} from '../lib/format';
import type {NaraVoiceOption, NavTab, RecapProject} from '../types/recap';

interface ProcessPageProps {
  project: RecapProject | null;
  voices: NaraVoiceOption[];
  part1Notice: string | null;
  onNavigate: (tab: NavTab) => void;
}

const PIPELINE_STEPS = [
  {
    step: '01',
    title: 'Source Video Upload & Validation',
    part1Done: true,
    detail: 'MP4/MOV validated, stored in project workspace, and inspected.',
  },
  {
    step: '02',
    title: 'Audio Transcription (AssemblyAI)',
    part1Done: false,
    detail: 'Scheduled for Part 2 — extracts timed dialogue from the movie clip.',
  },
  {
    step: '03',
    title: 'Myanmar Recap Script (Groq)',
    part1Done: false,
    detail: 'Scheduled for Part 2 — condenses dialogue into a Myanmar recap script.',
  },
  {
    step: '04',
    title: 'Narration Voiceover (Nara Mini v1)',
    part1Done: false,
    detail: 'Scheduled for Part 2 — synthesizes Myanmar audio using your selected Nara voice.',
  },
  {
    step: '05',
    title: 'Final Video & Subtitle Render (FFmpeg)',
    part1Done: false,
    detail: 'Scheduled for Part 2 — mixes narration and burns styled subtitles into MP4.',
  },
];

export function ProcessPage({
  project,
  voices,
  part1Notice,
  onNavigate,
}: ProcessPageProps) {
  const voiceLabel =
    voices.find((v) => v.id === project?.settings.voiceId)?.label ??
    project?.settings.voiceId ??
    'Su Myat (Female)';

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl md:text-2xl font-bold text-white">Process</h1>
          <p className="text-xs md:text-sm text-slate-400">
            Pipeline status and Part 1 foundation overview.
          </p>
        </div>

        <button
          type="button"
          onClick={() => onNavigate('studio')}
          className="min-h-[44px] px-4 rounded-xl bg-[#0B1325] hover:bg-[#101C36] border border-slate-800 text-slate-200 text-sm font-medium inline-flex items-center gap-2 whitespace-nowrap"
        >
          <ArrowLeft className="w-4 h-4 text-cyan-400" aria-hidden="true" />
          <span>Back to Studio</span>
        </button>
      </div>

      {part1Notice && (
        <div className="rounded-2xl bg-blue-950/40 border border-cyan-500/40 p-4 text-sm text-cyan-100">
          {part1Notice}
        </div>
      )}

      {!project ? (
        <div className="rounded-2xl bg-[#0B1325] border border-slate-800/90 p-6 md:p-8 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-white">
              No active project selected
            </h2>
            <p className="text-sm text-slate-400">
              Upload a video in Studio or open an existing project to review its pipeline status.
            </p>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => onNavigate('studio')}
              className="min-h-[44px] px-4 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-sm font-semibold whitespace-nowrap"
            >
              Open Studio
            </button>
            <button
              type="button"
              onClick={() => onNavigate('projects')}
              className="min-h-[44px] px-4 rounded-xl bg-[#101C36] hover:bg-[#16264A] border border-slate-700 text-slate-200 text-sm font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <FolderKanban className="w-4 h-4" aria-hidden="true" />
              <span>Projects</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Active Project Summary */}
          <div className="lg:col-span-5 rounded-2xl bg-[#0B1325] border border-slate-800/90 p-5 space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-[#101C36] border border-slate-800 flex items-center justify-center shrink-0">
                <Film className="w-5 h-5 text-cyan-400" aria-hidden="true" />
              </div>
              <div className="min-w-0 space-y-1">
                <h2 className="text-base font-semibold text-white truncate">
                  {project.title}
                </h2>
                <p className="text-xs text-slate-400 font-mono truncate">
                  {project.filename} · {formatFileSize(project.fileSize)} ·{' '}
                  {project.durationSeconds > 0
                    ? formatDuration(project.durationSeconds)
                    : '--:--'}
                </p>
              </div>
            </div>

            <div className="h-px bg-slate-800/80" />

            <dl className="space-y-2.5 text-sm">
              <div className="flex justify-between gap-4">
                <dt className="text-slate-400">Status</dt>
                <dd className="font-medium text-cyan-300">
                  {getStatusLabel(project.status)}
                </dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-slate-400">Language</dt>
                <dd className="text-slate-100">Myanmar</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-slate-400">TTS Engine</dt>
                <dd className="text-slate-100">Nara Mini v1</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-slate-400">Voice</dt>
                <dd className="text-slate-100 text-right">{voiceLabel}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-slate-400">Speed</dt>
                <dd className="font-mono text-slate-100">
                  {project.settings.speechSpeed.toFixed(2)}x
                </dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-slate-400">Subtitles</dt>
                <dd className="text-slate-100">
                  {project.settings.subtitlesEnabled
                    ? `Enabled (${project.settings.subtitleFontSize})`
                    : 'Disabled'}
                </dd>
              </div>
            </dl>

            <p className="text-xs text-slate-400 pt-1 leading-relaxed">
              {project.statusNote}
            </p>
          </div>

          {/* Honest 5-stage Part 1 / Part 2 Pipeline View */}
          <div className="lg:col-span-7 rounded-2xl bg-[#0B1325] border border-slate-800/90 divide-y divide-slate-800/70">
            {PIPELINE_STEPS.map((stage) => {
              const stageReady = stage.part1Done;
              return (
                <div
                  key={stage.step}
                  className="p-4 md:p-5 flex items-start justify-between gap-4"
                >
                  <div className="flex items-start gap-3.5">
                    {stageReady ? (
                      <CheckCircle2
                        className="w-5 h-5 text-cyan-400 shrink-0 mt-0.5"
                        aria-hidden="true"
                      />
                    ) : (
                      <Clock
                        className="w-5 h-5 text-slate-500 shrink-0 mt-0.5"
                        aria-hidden="true"
                      />
                    )}
                    <div className="space-y-1">
                      <p className="text-sm font-semibold text-white">
                        <span className="font-mono text-slate-400 mr-2">
                          {stage.step}.
                        </span>
                        {stage.title}
                      </p>
                      <p className="text-xs md:text-sm text-slate-400">
                        {stage.detail}
                      </p>
                    </div>
                  </div>

                  <span
                    className={`text-xs font-medium whitespace-nowrap shrink-0 ${
                      stageReady ? 'text-cyan-300' : 'text-slate-500'
                    }`}
                  >
                    {stageReady ? 'Complete' : 'Part 2'}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
