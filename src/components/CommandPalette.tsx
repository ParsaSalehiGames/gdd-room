import React, { useEffect, useState } from 'react';
import {
  Search,
  FileText,
  Kanban,
  Lightbulb,
  ImagePlus,
  GitBranch,
  Sparkles,
  LayoutDashboard,
  FolderTree,
  Palette,
  Table2,
  BookOpen,
  Volume2,
  GitFork,
  Map,
  Calculator,
  Bug,
} from 'lucide-react';
import { api } from '../api';
import type { SearchMatch, ThemeId } from '../types';

type NavView =
  | 'overview'
  | 'docs'
  | 'ideas'
  | 'art'
  | 'sfx'
  | 'dialogue'
  | 'board'
  | 'balance'
  | 'simulator'
  | 'kanban'
  | 'playtest'
  | 'devlog'
  | 'files'
  | 'git'
  | 'ai';

interface Props {
  projectId: string | null;
  onNavigate: (view: NavView) => void;
  onOpenFile: (relPath: string) => void;
  onSelectTheme: (theme: ThemeId) => void;
  onClose: () => void;
}

const NAV_ACTIONS: Array<{
  id: NavView;
  label: string;
  icon: React.ReactNode;
}> = [
  { id: 'overview', label: 'Go to Overview (Bento)', icon: <LayoutDashboard size={14} /> },
  { id: 'docs', label: 'Go to GDD & Docs', icon: <FileText size={14} /> },
  { id: 'ideas', label: 'Go to Ideas Vault', icon: <Lightbulb size={14} /> },
  { id: 'art', label: 'Go to Concept Art', icon: <ImagePlus size={14} /> },
  { id: 'sfx', label: 'Go to SFX & Foley Bank', icon: <Volume2 size={14} /> },
  { id: 'dialogue', label: 'Go to Dialogue & Quest Graph', icon: <GitFork size={14} /> },
  { id: 'board', label: 'Go to Level Sketchpad Board', icon: <Map size={14} /> },
  { id: 'balance', label: 'Go to Balance Sheet (BALANCE.json)', icon: <Table2 size={14} /> },
  { id: 'simulator', label: 'Go to Balance Simulator (TTK / Drop)', icon: <Calculator size={14} /> },
  { id: 'kanban', label: 'Go to Kanban Board', icon: <Kanban size={14} /> },
  { id: 'playtest', label: 'Go to Playtest, Bugs & Timer', icon: <Bug size={14} /> },
  { id: 'devlog', label: 'Go to Devlog Timeline (DEVLOG.md)', icon: <BookOpen size={14} /> },
  { id: 'files', label: 'Go to Project Files', icon: <FolderTree size={14} /> },
  { id: 'git', label: 'Go to GitHub Sync', icon: <GitBranch size={14} /> },
  { id: 'ai', label: 'Go to AI Chat (Gemini / ChatGPT)', icon: <Sparkles size={14} /> },
];

const THEMES: Array<{ id: ThemeId; label: string }> = [
  { id: 'light', label: 'Theme: Paper Light' },
  { id: 'snow', label: 'Theme: Snow Studio (Light)' },
  { id: 'mint', label: 'Theme: Mint Daylight (Light)' },
  { id: 'lavender', label: 'Theme: Lavender Mist (Light)' },
  { id: 'peach', label: 'Theme: Warm Peach (Light)' },
  { id: 'sky', label: 'Theme: Clean Sky (Light)' },
  { id: 'cream', label: 'Theme: Sepia Cream (Light)' },
  { id: 'sage', label: 'Theme: Quiet Sage (Light)' },
  { id: 'terracotta', label: 'Theme: Warm Terracotta (Dark)' },
  { id: 'midnight', label: 'Theme: Linear Midnight (Dark)' },
  { id: 'emerald', label: 'Theme: Emerald Forest (Dark)' },
  { id: 'amber', label: 'Theme: Cyber Amber (Dark)' },
  { id: 'nord', label: 'Theme: Nord Arctic (Dark)' },
  { id: 'rose', label: 'Theme: Obsidian Rose (Dark)' },
  { id: 'ocean', label: 'Theme: Deep Ocean (Dark)' },
  { id: 'violet', label: 'Theme: Neon Violet (Dark)' },
];

export function CommandPalette({ projectId, onNavigate, onOpenFile, onSelectTheme, onClose }: Props) {
  const [query, setQuery] = useState('');
  const [matches, setMatches] = useState<SearchMatch[]>([]);
  const [searching, setSearching] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    if (!projectId || query.trim().length < 2) {
      setMatches([]);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(async () => {
      setSearching(true);
      try {
        const res = await api.searchProject(projectId, query.trim());
        if (!cancelled) setMatches(res);
      } finally {
        if (!cancelled) setSearching(false);
      }
    }, 180);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [projectId, query]);

  const q = query.trim().toLowerCase();
  const filteredNav = projectId
    ? NAV_ACTIONS.filter((a) => !q || a.label.toLowerCase().includes(q))
    : [];
  const filteredThemes = THEMES.filter((t) => !q || t.label.toLowerCase().includes(q));

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="cmdk-card" onClick={(e) => e.stopPropagation()}>
        <div className="cmdk-input-row">
          <Search size={16} style={{ color: 'var(--text-muted)' }} />
          <input
            className="cmdk-input"
            dir="auto"
            placeholder="Jump to view, switch theme, or search inside project files..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            autoFocus
          />
          <span className="badge">ESC</span>
        </div>

        <div className="cmdk-list">
          {projectId && q.length >= 2 && (
            <>
              <div className="nav-section-label">
                PROJECT FILE MATCHES {searching ? '...' : `(${matches.length})`}
              </div>
              {matches.map((m, idx) => (
                <button
                  key={`${m.path}-${idx}`}
                  className="cmdk-item"
                  onClick={() => {
                    onOpenFile(m.path);
                    onClose();
                  }}
                >
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontFamily: 'var(--font-mono)', fontSize: 12, color: 'var(--accent)' }}>
                      {m.path}:{m.line}
                    </div>
                    <div
                      style={{
                        fontSize: 12,
                        color: 'var(--text-secondary)',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {m.snippet}
                    </div>
                  </div>
                </button>
              ))}
            </>
          )}

          {filteredNav.length > 0 && (
            <>
              <div className="nav-section-label">WORKSPACE</div>
              {filteredNav.map((a) => (
                <button
                  key={a.id}
                  className="cmdk-item"
                  onClick={() => {
                    onNavigate(a.id);
                    onClose();
                  }}
                >
                  <span style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
                    {a.icon} {a.label}
                  </span>
                </button>
              ))}
            </>
          )}

          {filteredThemes.length > 0 && (
            <>
              <div className="nav-section-label">COLOR THEMES</div>
              {filteredThemes.map((t) => (
                <button
                  key={t.id}
                  className="cmdk-item"
                  onClick={() => {
                    onSelectTheme(t.id);
                    onClose();
                  }}
                >
                  <span style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
                    <Palette size={14} /> {t.label}
                  </span>
                </button>
              ))}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
