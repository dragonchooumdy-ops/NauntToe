import {useCallback, useEffect, useState} from 'react';
import {AppShell} from './components/AppShell';
import {
  deleteProjectApi,
  fetchProjects,
  fetchSettingsStatus,
  startProjectRecapApi,
} from './lib/api';
import {DEFAULT_STUDIO_SETTINGS} from './lib/format';
import {HomePage} from './pages/HomePage';
import {ProcessPage} from './pages/ProcessPage';
import {ProjectsPage} from './pages/ProjectsPage';
import {SettingsPage} from './pages/SettingsPage';
import {StudioPage} from './pages/StudioPage';
import type {
  NaraVoiceOption,
  NavTab,
  RecapProject,
  SettingsStatusResponse,
  StudioSettings,
} from './types/recap';

const FALLBACK_VOICES: NaraVoiceOption[] = [
  {
    id: 'nara-mm-su',
    label: 'Su Myat (Female)',
    language: 'Myanmar',
    gender: 'Female',
    description: 'Clear narrative tone suited for dramatic and mystery recaps',
    basePitchHz: 440,
  },
];

export default function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('home');
  const [projects, setProjects] = useState<RecapProject[]>([]);
  const [projectsLoading, setProjectsLoading] = useState(true);

  const [settingsStatus, setSettingsStatus] = useState<SettingsStatusResponse | null>(null);
  const [settingsLoading, setSettingsLoading] = useState(true);

  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const [studioSettings, setStudioSettings] = useState<StudioSettings>(
    DEFAULT_STUDIO_SETTINGS,
  );
  const [part1Notice, setPart1Notice] = useState<string | null>(null);

  const loadInitialData = useCallback(async () => {
    setProjectsLoading(true);
    setSettingsLoading(true);
    try {
      const [loadedProjects, loadedStatus] = await Promise.all([
        fetchProjects(),
        fetchSettingsStatus(),
      ]);
      setProjects(loadedProjects);
      setSettingsStatus(loadedStatus);
      setStudioSettings((prev) => ({
        ...prev,
        voiceId: loadedStatus.defaultVoiceId || prev.voiceId,
      }));
    } catch {
      // Initial fetch failure is handled gracefully by empty/retry UI
    } finally {
      setProjectsLoading(false);
      setSettingsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadInitialData();
  }, [loadInitialData]);

  const activeProject =
    projects.find((project) => project.id === activeProjectId) ?? null;

  const voices = settingsStatus?.voices?.length
    ? settingsStatus.voices
    : FALLBACK_VOICES;

  function handleNewRecap() {
    setActiveProjectId(null);
    setPart1Notice(null);
    setStudioSettings({
      ...DEFAULT_STUDIO_SETTINGS,
      voiceId: settingsStatus?.defaultVoiceId ?? DEFAULT_STUDIO_SETTINGS.voiceId,
    });
    setActiveTab('studio');
    window.scrollTo({top: 0});
  }

  function handleOpenProjectInStudio(project: RecapProject) {
    setActiveProjectId(project.id);
    setStudioSettings(project.settings);
    setPart1Notice(null);
    setActiveTab('studio');
    window.scrollTo({top: 0});
  }

  function handleInspectProjectProcess(project: RecapProject) {
    setActiveProjectId(project.id);
    setStudioSettings(project.settings);
    setPart1Notice(null);
    setActiveTab('process');
    window.scrollTo({top: 0});
  }

  function handleProjectSaved(saved: RecapProject) {
    setProjects((prev) => {
      const exists = prev.some((p) => p.id === saved.id);
      if (exists) {
        return prev.map((p) => (p.id === saved.id ? saved : p));
      }
      return [saved, ...prev];
    });
    setActiveProjectId(saved.id);
  }

  async function handleProjectCleared() {
    if (activeProjectId) {
      const idToRemove = activeProjectId;
      setActiveProjectId(null);
      try {
        await deleteProjectApi(idToRemove);
        setProjects((prev) => prev.filter((p) => p.id !== idToRemove));
      } catch {
        // Ignore if already deleted
      }
    }
  }

  async function handleDeleteProject(id: string) {
    await deleteProjectApi(id);
    setProjects((prev) => prev.filter((p) => p.id !== id));
    if (activeProjectId === id) {
      setActiveProjectId(null);
    }
  }

  async function handleStartRecap(project: RecapProject) {
    const res = await startProjectRecapApi(project.id, studioSettings);
    handleProjectSaved(res.project);
    setPart1Notice(res.part1Notice);
    setActiveTab('process');
    window.scrollTo({top: 0});
  }

  function handleNavigate(tab: NavTab) {
    setActiveTab(tab);
    window.scrollTo({top: 0});
  }

  return (
    <AppShell
      activeTab={activeTab}
      onNavigate={handleNavigate}
      onNewRecap={handleNewRecap}
    >
      {activeTab === 'home' && (
        <HomePage
          projects={projects}
          loading={projectsLoading}
          onNewRecap={handleNewRecap}
          onOpenProject={handleOpenProjectInStudio}
          onNavigate={handleNavigate}
        />
      )}

      {activeTab === 'studio' && (
        <StudioPage
          activeProject={activeProject}
          settings={studioSettings}
          voices={voices}
          onSettingsChange={setStudioSettings}
          onProjectSaved={handleProjectSaved}
          onProjectCleared={handleProjectCleared}
          onStartRecap={handleStartRecap}
        />
      )}

      {activeTab === 'process' && (
        <ProcessPage
          project={activeProject}
          voices={voices}
          part1Notice={part1Notice}
          onNavigate={handleNavigate}
        />
      )}

      {activeTab === 'projects' && (
        <ProjectsPage
          projects={projects}
          loading={projectsLoading}
          onNewRecap={handleNewRecap}
          onOpenProject={handleOpenProjectInStudio}
          onInspectProcess={handleInspectProjectProcess}
          onDeleteProject={handleDeleteProject}
        />
      )}

      {activeTab === 'settings' && (
        <SettingsPage
          status={settingsStatus}
          loading={settingsLoading}
          onStatusUpdated={(next) => setSettingsStatus(next)}
        />
      )}
    </AppShell>
  );
}
