import {useState} from 'react';
import {Activity, Film, FolderOpen, Play, Plus, Trash2} from 'lucide-react';
import {
  formatDuration,
  formatFileSize,
  formatRelativeDate,
  getStatusLabel,
} from '../lib/format';
import type {RecapProject} from '../types/recap';

interface ProjectsPageProps {
  projects: RecapProject[];
  loading: boolean;
  onNewRecap: () => void;
  onOpenProject: (project: RecapProject) => void;
  onInspectProcess: (project: RecapProject) => void;
  onDeleteProject: (id: string) => Promise<void>;
}

export function ProjectsPage({
  projects,
  loading,
  onNewRecap,
  onOpenProject,
  onInspectProcess,
  onDeleteProject,
}: ProjectsPageProps) {
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function handleConfirmDelete(id: string) {
    setDeletingId(id);
    setError(null);
    try {
      await onDeleteProject(id);
      setConfirmDeleteId(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete project.');
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl md:text-2xl font-bold text-white">Projects</h1>
          <p className="text-xs md:text-sm text-slate-400">
            Saved videos, final rendered MP4 recaps, and processing history.
          </p>
        </div>

        <button
          type="button"
          onClick={onNewRecap}
          className="min-h-[44px] px-4 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-sm font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
        >
          <Plus className="w-4 h-4 text-cyan-200" aria-hidden="true" />
          <span>New Recap</span>
        </button>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-xl bg-red-950/50 border border-red-700/70 p-4 text-sm text-red-200"
        >
          {error}
        </div>
      )}

      {loading ? (
        <div className="rounded-2xl bg-[#0B1325] border border-slate-800/80 divide-y divide-slate-800/70">
          {[0, 1, 2].map((idx) => (
            <div key={idx} className="p-5 flex items-center justify-between gap-4">
              <div className="space-y-2 flex-1">
                <div className="h-4 w-48 bg-slate-800 rounded" />
                <div className="h-3 w-72 bg-slate-800/70 rounded" />
              </div>
              <div className="h-10 w-28 bg-slate-800 rounded-xl" />
            </div>
          ))}
        </div>
      ) : projects.length === 0 ? (
        <div className="rounded-2xl bg-[#0B1325] border border-slate-800/80 p-8 text-center space-y-4">
          <div className="w-12 h-12 rounded-2xl bg-[#101C36] border border-slate-800 mx-auto flex items-center justify-center">
            <FolderOpen className="w-6 h-6 text-cyan-400" aria-hidden="true" />
          </div>
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-white">
              No saved projects
            </h2>
            <p className="text-sm text-slate-400 max-w-md mx-auto">
              Upload an MP4 or MOV clip in Studio to save your first recap project.
            </p>
          </div>
          <button
            type="button"
            onClick={onNewRecap}
            className="min-h-[46px] px-5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-sm font-semibold inline-flex items-center gap-2"
          >
            <Plus className="w-4 h-4" aria-hidden="true" />
            <span>Create First Project</span>
          </button>
        </div>
      ) : (
        <div className="rounded-2xl bg-[#0B1325] border border-slate-800/80 divide-y divide-slate-800/70">
          {projects.map((project) => {
            const confirming = confirmDeleteId === project.id;
            const deleting = deletingId === project.id;
            const hasFinalMp4 =
              project.status === 'completed' && Boolean(project.finalMp4Url);

            return (
              <div
                key={project.id}
                className="p-4 md:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
              >
                <div className="flex items-start gap-3.5 min-w-0">
                  <div className="w-10 h-10 rounded-xl bg-[#101C36] border border-slate-800 flex items-center justify-center shrink-0 mt-0.5">
                    <Film className="w-5 h-5 text-cyan-400" aria-hidden="true" />
                  </div>
                  <div className="min-w-0 space-y-1">
                    <h2 className="text-sm md:text-base font-semibold text-white truncate">
                      {project.title}
                    </h2>
                    <p className="text-xs text-slate-400 font-mono truncate">
                      <span>{project.filename}</span>
                      <span className="mx-1.5" aria-hidden="true">
                        ·
                      </span>
                      <span>{formatFileSize(project.fileSize)}</span>
                      <span className="mx-1.5" aria-hidden="true">
                        ·
                      </span>
                      <span>
                        {project.durationSeconds > 0
                          ? formatDuration(project.durationSeconds)
                          : '--:--'}
                      </span>
                    </p>
                    <p className="text-xs text-slate-300">
                      <span
                        className={
                          project.status === 'completed'
                            ? 'text-cyan-300 font-medium'
                            : project.status === 'error' || project.status === 'blocked'
                              ? 'text-red-300 font-medium'
                              : ''
                        }
                      >
                        {getStatusLabel(project.status)}
                      </span>
                      <span className="mx-1.5 text-slate-500" aria-hidden="true">
                        ·
                      </span>
                      <span className="text-slate-400">
                        {formatRelativeDate(project.createdAt)}
                      </span>
                    </p>
                    {hasFinalMp4 && (
                      <p className="text-xs text-cyan-300/90 font-mono truncate">
                        Final MP4:{' '}
                        {project.finalVideoDurationSeconds
                          ? formatDuration(project.finalVideoDurationSeconds)
                          : '--:--'}
                        {project.finalFileSize
                          ? ` · ${formatFileSize(project.finalFileSize)}`
                          : ''}
                        {project.finalWidth && project.finalHeight
                          ? ` · ${project.finalWidth}×${project.finalHeight}`
                          : ''}
                      </p>
                    )}
                    {project.errorMessage && (
                      <p className="text-xs text-red-300/90 break-words line-clamp-2">
                        {project.errorMessage}
                      </p>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {hasFinalMp4 ? (
                    <button
                      type="button"
                      onClick={() => onInspectProcess(project)}
                      className="min-h-[44px] px-4 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs md:text-sm font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <Play className="w-3.5 h-3.5 fill-current" aria-hidden="true" />
                      <span>Preview &amp; Download</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onInspectProcess(project)}
                      className="min-h-[44px] px-3.5 rounded-xl bg-[#101C36] hover:bg-[#16264A] border border-slate-800 text-slate-200 text-xs md:text-sm font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <Activity className="w-4 h-4 text-slate-400" aria-hidden="true" />
                      <span>Process</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => onOpenProject(project)}
                    className="min-h-[44px] px-4 rounded-xl bg-[#101C36] hover:bg-[#16264A] border border-slate-700/80 text-cyan-300 text-xs md:text-sm font-medium whitespace-nowrap"
                  >
                    Open in Studio
                  </button>

                  {confirming ? (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={deleting}
                        onClick={() => handleConfirmDelete(project.id)}
                        className="min-h-[44px] px-3.5 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-semibold whitespace-nowrap disabled:opacity-50"
                      >
                        {deleting ? 'Deleting...' : 'Confirm'}
                      </button>
                      <button
                        type="button"
                        disabled={deleting}
                        onClick={() => setConfirmDeleteId(null)}
                        className="min-h-[44px] px-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium whitespace-nowrap"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(project.id)}
                      aria-label={`Delete ${project.title}`}
                      className="min-h-[44px] min-w-[44px] px-3 rounded-xl bg-[#101C36] hover:bg-red-950/60 border border-slate-800 hover:border-red-800/70 text-slate-400 hover:text-red-300 inline-flex items-center justify-center transition-colors"
                    >
                      <Trash2 className="w-4 h-4" aria-hidden="true" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
