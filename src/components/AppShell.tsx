import type {ReactNode} from 'react';
import {Activity, Film, FolderKanban, Home, Plus, Settings} from 'lucide-react';
import type {NavTab} from '../types/recap';

interface AppShellProps {
  activeTab: NavTab;
  onNavigate: (tab: NavTab) => void;
  onNewRecap: () => void;
  children: ReactNode;
}

const NAV_ITEMS: Array<{
  id: NavTab;
  label: string;
  icon: typeof Home;
}> = [
  {id: 'home', label: 'Home', icon: Home},
  {id: 'studio', label: 'Studio', icon: Film},
  {id: 'process', label: 'Process', icon: Activity},
  {id: 'projects', label: 'Projects', icon: FolderKanban},
  {id: 'settings', label: 'Settings', icon: Settings},
];

export function AppShell({
  activeTab,
  onNavigate,
  onNewRecap,
  children,
}: AppShellProps) {
  return (
    <div className="min-h-dvh bg-[#060B16] text-slate-100 flex flex-col">
      {/* Compact Sticky Top Bar — 3-zone contract on desktop, clean brand + action on mobile */}
      <header className="sticky top-0 z-30 h-[52px] md:h-16 bg-[#060B16]/95 backdrop-blur-md border-b border-slate-800/80">
        <div className="max-w-6xl mx-auto h-full px-4 md:px-6 flex items-center justify-between gap-4 md:gap-8">
          {/* Zone 1: Plain typographic brand */}
          <button
            type="button"
            onClick={() => onNavigate('home')}
            className="text-lg md:text-xl font-bold tracking-tight whitespace-nowrap shrink-0 min-h-[44px] flex items-center focus-visible:outline-2 focus-visible:outline-cyan-400 rounded-md"
          >
            <span className="text-white">NT</span>
            <span className="ml-1.5 text-cyan-400">Recap</span>
          </button>

          {/* Zone 2: 5 concise single-line nav links (Desktop) */}
          <nav
            aria-label="Primary Navigation"
            className="hidden md:flex items-center gap-6"
          >
            {NAV_ITEMS.map((item) => {
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onNavigate(item.id)}
                  className={`relative py-2 text-sm font-medium transition-colors whitespace-nowrap shrink-0 min-h-[44px] flex items-center focus-visible:outline-2 focus-visible:outline-cyan-400 ${
                    isActive
                      ? 'text-cyan-300'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  {item.label}
                  {isActive && (
                    <span
                      aria-hidden="true"
                      className="absolute bottom-0 left-0 right-0 h-0.5 bg-cyan-400 rounded-full"
                    />
                  )}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: 1 Primary CTA */}
          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={onNewRecap}
              className="px-3.5 md:px-4 min-h-[40px] md:min-h-[42px] rounded-lg bg-blue-600 hover:bg-blue-500 active:bg-blue-700 text-white text-xs md:text-sm font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-cyan-400"
            >
              <Plus className="w-4 h-4 text-cyan-200" aria-hidden="true" />
              <span>New Recap</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Content — Note: No overflow-hidden/overflow-auto here so Studio sticky preview works cleanly */}
      <main className="flex-1 w-full max-w-6xl mx-auto px-4 md:px-6 pt-4 md:pt-7 pb-24 md:pb-12">
        {children}
      </main>

      {/* Mobile Bottom Tab Bar (5 tabs, >=44px touch targets, Android-friendly) */}
      <nav
        aria-label="Mobile Navigation"
        className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-[#081022]/95 backdrop-blur-md border-t border-slate-800/90 pb-[env(safe-area-inset-bottom)]"
      >
        <div className="grid grid-cols-5 h-16">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onNavigate(item.id)}
                className={`flex flex-col items-center justify-center min-h-[44px] px-1 transition-colors focus-visible:outline-2 focus-visible:outline-cyan-400 ${
                  isActive
                    ? 'text-cyan-400'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Icon className="w-5 h-5" aria-hidden="true" />
                <span className="text-[11px] font-medium mt-1 whitespace-nowrap truncate max-w-full">
                  {item.label}
                </span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
