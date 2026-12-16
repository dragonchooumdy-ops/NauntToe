import {ArrowRight, Film, FolderOpen, Plus} from 'lucide-react';
import {
  formatDuration,
  formatFileSize,
  formatRelativeDate,
  getStatusLabel,
} from '../lib/format';
import type {NavTab, RecapProject} from '../types/recap';

interface HomePageProps {
  projects: RecapProject[];
  loading: boolean;
  onNewRecap: () => void;
  onOpenProject: (project: RecapProject) => void;
  onNavigate: (tab: NavTab) => void;
}

export function HomePage({
  projects,
  loading,
  onNewRecap,
  onOpenProject,
  onNavigate,
}: HomePageProps) {
  const recentProjects = projects.slice(0, 5);

  return (
    <div className="space-y-10">
      {/* Clean Hero Section */}
      <section className="rounded-2xl bg-[#0B1325] border border-slate-800/80 p-6 md:p-10">
        <div className="max-w-2xl space-y-5">
          <div className="space-y-2">
            <h1 className="text-3xl md:text-5xl font-bold tracking-tight text-white text-balance">
              NT <span className="text-cyan-400">Recap</span>
            </h1>
            <p className="text-base md:text-lg text-slate-300 font-medium">
              AI Movie Recap Studio
            </p>
          </div>

          <p className="text-sm md:text-base text-slate-400 leading-relaxed max-w-xl">
            Prepare MP4 and MOV videos, configure Myanmar narration with Nara Mini v1,
            and manage your recap projects from mobile or desktop.
          </p>

          <div className="pt-1 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={onNewRecap}
              className="min-h-[48px] px-6 rounded-xl bg-blue-600 hover:bg-blue-500 active:bg-blue-700 text-white text-sm font-semibold inline-flex items-center gap-2 transition-colors whitespace-nowrap focus-visible:outline-2 focus-visible:outline-cyan-400"
            >
              <Plus className="w-4 h-4 text-cyan-200" aria-hidden="true" />
              <span>New Recap</span>
            </button>

            <button
              type="button"
              onClick={() => onNavigate('settings')}
              className="min-h-[48px] px-5 rounded-xl bg-[#101C36] hover:bg-[#16264A] border border-slate-700/80 text-slate-200 text-sm font-medium inline-flex items-center gap-2 transition-colors whitespace-nowrap focus-visible:outline-2 focus-visible:outline-cyan-400"
            >
              <span>API &amp; Voice Settings</span>
              <ArrowRight className="w-4 h-4 text-slate-400" aria-hidden="true" />
            </button>
          </div>
        </div>
      </section>

      {/* Recent Projects */}
      <section className="space-y-4">
        <div className="flex items-center justify-between gap-4">
          <h2 className="text-lg md:text-xl font-semibold text-white">
            Recent Projects
          </h2>
          {projects.length > 0 && (
            <button
              type="button"
              onClick={() => onNavigate('projects')}
              className="text-xs md:text-sm font-medium text-cyan-400 hover:text-cyan-300 min-h-[44px] inline-flex items-center gap-1 whitespace-nowrap"
            >
              <span>View all</span>
              <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          )}
        </div>

        {loading ? (
          <div className="rounded-2xl bg-[#0B1325] border border-slate-800/80 divide-y divide-slate-800/70">
            {[0, 1].map((idx) => (
              <div key={idx} className="p-4 flex items-center justify-between gap-4">
                <div className="space-y-2 flex-1">
                  <div className="h-4 w-44 bg-slate-800 rounded" />
                  <div className="h-3 w-64 bg-slate-800/70 rounded" />
                </div>
                <div className="h-9 w-20 bg-slate-800 rounded-lg" />
              </div>
            ))}
          </div>
        ) : recentProjects.length === 0 ? (
          <div className="rounded-2xl bg-[#0B1325] border border-slate-800/80 p-6 md:p-8 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-start gap-3.5">
              <div className="w-10 h-10 rounded-xl bg-[#101C36] border border-slate-800 flex items-center justify-center shrink-0">
                <FolderOpen className="w-5 h-5 text-cyan-400" aria-hidden="true" />
              </div>
              <div className="space-y-1">
                <p className="text-sm font-medium text-slate-200">
                  No recap projects yet
                </p>
                <p className="text-xs md:text-sm text-slate-400">
                  Select an MP4 or MOV video in Studio to start your first Myanmar movie recap.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onNewRecap}
              className="min-h-[44px] px-4 rounded-xl bg-[#101C36] hover:bg-[#16264A] border border-slate-700 text-cyan-300 text-sm font-medium whitespace-nowrap self-start sm:self-center"
            >
              Open Studio
            </button>
          </div>
        ) : (
          <div className="rounded-2xl bg-[#0B1325] border border-slate-800/80 divide-y divide-slate-800/70">
            {recentProjects.map((project) => (
              <button
                key={project.id}
                type="button"
                onClick={() => onOpenProject(project)}
                className="w-full text-left p-4 md:px-5 md:py-4 flex items-center justify-between gap-4 hover:bg-[#101C36]/70 transition-colors min-h-[68px] first:rounded-t-2xl last:rounded-b-2xl focus-visible:outline-2 focus-visible:outline-cyan-400"
              >
                <div className="flex items-center gap-3.5 min-w-0">
                  <div className="w-10 h-10 rounded-xl bg-[#101C36] border border-slate-800 flex items-center justify-center shrink-0">
                    <Film className="w-5 h-5 text-cyan-400" aria-hidden="true" />
                  </div>
                  <div className="min-w-0 space-y-1">
                    <p className="text-sm md:text-base font-medium text-white truncate">
                      {project.title}
                    </p>
                    <p className="text-xs text-slate-400 font-mono truncate">
                      <span>{formatFileSize(project.fileSize)}</span>
                      <span className="mx-1.5" aria-hidden="true">
                        ·
                      </span>
                      <span>
                        {project.durationSeconds > 0
                          ? formatDuration(project.durationSeconds)
                          : 'Duration pending'}
                      </span>
                      <span className="mx-1.5" aria-hidden="true">
                        ·
                      </span>
                      <span className="font-sans text-slate-300">
                        {getStatusLabel(project.status)}
                      </span>
                      <span className="mx-1.5 hidden sm:inline" aria-hidden="true">
                        ·
                      </span>
                      <span className="hidden sm:inline font-sans">
                        {formatRelativeDate(project.updatedAt)}
                      </span>
                    </p>
                  </div>
                </div>
                <span className="text-xs font-medium text-cyan-400 whitespace-nowrap shrink-0">
                  Open
                </span>
              </button>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
