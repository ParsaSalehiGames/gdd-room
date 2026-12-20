import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  FileText,
  Kanban,
  Lightbulb,
  GitBranch,
  LayoutDashboard,
  FolderTree,
  Sparkles,
  ImagePlus,
  ArrowLeft,
  Undo2,
  Redo2,
  Search,
  Volume2,
  PanelRightOpen,
  Table2,
  BookOpen,
  GitFork,
  Map,
  Calculator,
  Bug,
  ChevronDown,
  ChevronRight,
  Settings,
  User,
} from 'lucide-react';
import { api } from './api';
import { ErrorBoundary } from './components/ErrorBoundary';
import type {
  AudioAsset,
  AuthState,
  AuthUser,
  BalanceData,
  BoardData,
  ConceptArtAsset,
  CustomThemeConfig,
  DevlogEntry,
  DialogueData,
  EnvStatus,
  FileNode,
  GitSummary,
  IdeaItem,
  PlaytestBug,
  PlaytestData,
  ProjectMeta,
  ProjectSummary,
  TaskBoard,
  ThemeId,
  TypographyConfig,
} from './types';
import { ProjectsDashboard } from './components/ProjectsDashboard';
import { ProjectOverview } from './components/ProjectOverview';
import { FileTree } from './components/FileTree';
import { GddWorkspace } from './components/GddWorkspace';
import { KanbanBoard } from './components/KanbanBoard';
import { IdeasVault } from './components/IdeasVault';
import { GitPanel } from './components/GitPanel';
import { UnifiedSettingsModal, type SettingsTab } from './components/UnifiedSettingsModal';
import { AuthModal } from './components/AuthModal';
import { AiHub } from './components/AiHub';
import { ConceptArtStudio } from './components/ConceptArtStudio';
import { CommandPalette } from './components/CommandPalette';
import { BalanceSheet } from './components/BalanceSheet';
import { DevlogTimeline } from './components/DevlogTimeline';
import { LightboxModal, type LightboxImage } from './components/LightboxModal';
import { SfxBrowser } from './components/SfxBrowser';
import { DialogueEditor } from './components/DialogueEditor';
import { LevelBoard } from './components/LevelBoard';
import { BalanceSimulator } from './components/BalanceSimulator';
import { PlaytestTracker } from './components/PlaytestTracker';

type WorkspaceView =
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

interface UndoEntry {
  label: string;
  coalesceKey?: string;
  timestamp: number;
  undo: () => Promise<void>;
  redo: () => Promise<void>;
}

export default function App() {
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [activeProject, setActiveProject] = useState<ProjectSummary | null>(null);
  const [view, setView] = useState<WorkspaceView>('overview');
  const [showSettings, setShowSettings] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('appearance');
  const [showAuthModal, setShowAuthModal] = useState(false);
  const [auth, setAuth] = useState<AuthState | null>(null);
  const [showCmdK, setShowCmdK] = useState(false);
  const [collapsedGroups, setCollapsedGroups] = useState<Record<'design' | 'build' | 'ai', boolean>>(() => {
    try {
      const raw = localStorage.getItem('studiolite.sidebarGroups');
      if (raw) return JSON.parse(raw) as Record<'design' | 'build' | 'ai', boolean>;
    } catch {
      // ignore
    }
    return { design: false, build: false, ai: false };
  });

  const toggleGroup = (key: 'design' | 'build' | 'ai') => {
    setCollapsedGroups((prev) => {
      const next = { ...prev, [key]: !prev[key] };
      localStorage.setItem('studiolite.sidebarGroups', JSON.stringify(next));
      return next;
    });
  };

  const openSettings = (tab: SettingsTab = 'appearance') => {
    setSettingsTab(tab);
    setShowSettings(true);
  };
  const [lightbox, setLightbox] = useState<{ images: LightboxImage[]; index: number } | null>(null);
  const [audioPreviewPath, setAudioPreviewPath] = useState('');
  const [theme, setTheme] = useState<ThemeId>(() => {
    const saved = localStorage.getItem('studiolite.theme') as ThemeId | null;
    return saved || 'terracotta';
  });
  const [customTheme, setCustomTheme] = useState<CustomThemeConfig>(() => {
    try {
      const raw = localStorage.getItem('studiolite.customTheme');
      if (raw) return JSON.parse(raw) as CustomThemeConfig;
    } catch {
      // ignore
    }
    return { base: 'light', accent: '#e86f3a' };
  });
  const [typography, setTypography] = useState<TypographyConfig>(() => {
    try {
      const raw = localStorage.getItem('studiolite.typography');
      if (raw) return JSON.parse(raw) as TypographyConfig;
    } catch {
      // ignore
    }
    return {
      fontFamily:
        "'Plus Jakarta Sans', 'Vazirmatn', -apple-system, BlinkMacSystemFont, 'Segoe UI', Tahoma, sans-serif",
      fontSize: 14,
    };
  });
  const [envStatus, setEnvStatus] = useState<EnvStatus | null>(null);

  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty('--font-sans', typography.fontFamily);
    document.body.style.fontSize = `${typography.fontSize}px`;
    localStorage.setItem('studiolite.typography', JSON.stringify(typography));
  }, [typography]);

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'custom') {
      root.dataset.theme = customTheme.base === 'light' ? 'snow' : 'terracotta';
      root.style.setProperty('--accent', customTheme.accent);
      root.style.setProperty('--accent-hover', customTheme.accent);
      root.style.setProperty('--accent-soft', `${customTheme.accent}24`);
    } else {
      root.dataset.theme = theme;
      root.style.removeProperty('--accent');
      root.style.removeProperty('--accent-hover');
      root.style.removeProperty('--accent-soft');
    }
    localStorage.setItem('studiolite.theme', theme);
    localStorage.setItem('studiolite.customTheme', JSON.stringify(customTheme));

    // Sync native Windows titlebar color with active StudioLite theme
    const isLight =
      ['light', 'snow', 'mint', 'lavender', 'peach', 'sky', 'cream', 'sage'].includes(theme) ||
      (theme === 'custom' && customTheme.base === 'light');
    const bgMap: Record<string, string> = {
      terracotta: '#151513',
      midnight: '#11131a',
      emerald: '#101815',
      amber: '#171510',
      nord: '#1d2431',
      rose: '#191216',
      ocean: '#0d1724',
      violet: '#151021',
      light: '#eceae3',
      snow: '#f1f5f9',
      mint: '#e7f2ec',
      lavender: '#edeaf7',
      peach: '#f7ece2',
      sky: '#e4f0fc',
      cream: '#efe6d2',
      sage: '#e6ece6',
    };
    const captionHex =
      theme === 'custom' ? (customTheme.base === 'light' ? '#f1f5f9' : '#151513') : bgMap[theme] || '#151513';
    const w = window as unknown as {
      chrome?: { webview?: { postMessage: (msg: unknown) => void } };
    };
    w.chrome?.webview?.postMessage({ action: 'setWindowTheme', dark: !isLight, bgHex: captionHex });
  }, [theme, customTheme]);

  useEffect(() => {
    const onCmdK = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setShowCmdK((v) => !v);
      }
    };
    window.addEventListener('keydown', onCmdK);
    return () => window.removeEventListener('keydown', onCmdK);
  }, []);

  const [meta, setMeta] = useState<ProjectMeta>({
    ideaCategories: ['Mechanic', 'Story', 'Art', 'Audio', 'Level'],
    artCategories: ['Characters', 'Environments', 'Props', 'UI'],
    sfxCategories: ['Footsteps', 'Monster', 'Foley', 'Impact', 'UI', 'Ambience'],
    coverImage: '',
    icon: '',
    ideaImages: {},
    taskImages: {},
    assetCategories: {},
    sfxTags: {},
    taskAssignees: {},
    sprint: { name: '', goal: '', startDate: '', endDate: '' },
  });
  const [stateSnippet, setStateSnippet] = useState('');
  const [tree, setTree] = useState<FileNode[]>([]);
  const [activeFile, setActiveFile] = useState('');
  const [fileContent, setFileContent] = useState('');
  const [savedContent, setSavedContent] = useState('');
  const [fileRevision, setFileRevision] = useState('');
  const [savingFile, setSavingFile] = useState(false);
  const [savedAt, setSavedAt] = useState('');

  const [board, setBoard] = useState<TaskBoard>({ columns: [] });
  const [ideas, setIdeas] = useState<IdeaItem[]>([]);
  const [assets, setAssets] = useState<ConceptArtAsset[]>([]);
  const [balance, setBalance] = useState<BalanceData>({ tables: [] });
  const [devlog, setDevlog] = useState<DevlogEntry[]>([]);
  const [sfxFiles, setSfxFiles] = useState<AudioAsset[]>([]);
  const [dialogue, setDialogue] = useState<DialogueData>({ graphs: [] });
  const [levelBoard, setLevelBoard] = useState<BoardData>({ items: [], links: [] });
  const [playtest, setPlaytest] = useState<PlaytestData>({ totalSeconds: 0, builds: [], bugs: [], checklist: [] });
  const lastMtimesRef = useRef<Record<string, number>>({});
  const [git, setGit] = useState<GitSummary>({
    isRepo: false,
    branch: '',
    remote: '',
    dirtyCount: 0,
    ahead: 0,
    behind: 0,
    changes: [],
    branches: [],
  });
  const [toast, setToast] = useState('');
  const [undoStack, setUndoStack] = useState<UndoEntry[]>([]);
  const [redoStack, setRedoStack] = useState<UndoEntry[]>([]);

  const pushUndo = useCallback((entry: Omit<UndoEntry, 'timestamp'>) => {
    const now = Date.now();
    setUndoStack((prev) => {
      const last = prev[prev.length - 1];
      if (
        entry.coalesceKey &&
        last &&
        last.coalesceKey === entry.coalesceKey &&
        now - last.timestamp < 700
      ) {
        return [...prev.slice(0, -1), { ...last, redo: entry.redo, timestamp: now }];
      }
      return [...prev.slice(-49), { ...entry, timestamp: now }];
    });
    setRedoStack([]);
  }, []);

  const performUndo = useCallback(async () => {
    if (undoStack.length === 0) return;
    const entry = undoStack[undoStack.length - 1];
    setUndoStack((prev) => prev.slice(0, -1));
    await entry.undo();
    setRedoStack((prev) => [...prev, entry]);
    flash(`Undo: ${entry.label}`);
  }, [undoStack]);

  const performRedo = useCallback(async () => {
    if (redoStack.length === 0) return;
    const entry = redoStack[redoStack.length - 1];
    setRedoStack((prev) => prev.slice(0, -1));
    await entry.redo();
    setUndoStack((prev) => [...prev, entry]);
    flash(`Redo: ${entry.label}`);
  }, [redoStack]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      const key = e.key.toLowerCase();
      if (key !== 'z' && key !== 'y') return;

      const el = document.activeElement as HTMLElement | null;
      const isTextInput =
        el &&
        (el.tagName === 'TEXTAREA' ||
          (el.tagName === 'INPUT' &&
            !['checkbox', 'radio', 'button', 'submit', 'file'].includes((el as HTMLInputElement).type)) ||
          el.isContentEditable);
      if (isTextInput) return; // Let native browser Ctrl+Z handle text editing

      if (key === 'z' && !e.shiftKey) {
        if (undoStack.length > 0) {
          e.preventDefault();
          performUndo();
        }
      } else if ((key === 'z' && e.shiftKey) || key === 'y') {
        if (redoStack.length > 0) {
          e.preventDefault();
          performRedo();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [undoStack, redoStack, performUndo, performRedo]);

  const flash = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? '' : cur)), 2600);
  };

  const loadProjects = useCallback(async () => {
    const list = await api.listProjects();
    setProjects(list);
  }, []);

  const loadAuth = useCallback(async () => {
    try {
      const state = await api.getAuthMe();
      setAuth(state);
      return state;
    } catch {
      return null;
    }
  }, []);

  useEffect(() => {
    loadAuth().then((state) => {
      if (!state || !state.required || state.user) {
        loadProjects().catch((err) => flash(err.message));
        api.getEnv().then(setEnvStatus).catch(() => {});
      }
    });
  }, [loadAuth, loadProjects]);

  const handleAuthenticated = async (user: AuthUser) => {
    setAuth((prev) => (prev ? { ...prev, user, hasUsers: true } : { vpsMode: false, required: false, user, hasUsers: true }));
    setShowAuthModal(false);
    flash(`Signed in as ${user.displayName || user.username}`);
    await loadAuth();
    loadProjects().catch((err) => flash(err.message));
    api.getEnv().then(setEnvStatus).catch(() => {});
  };

  const handleLogout = async () => {
    try {
      await api.logout();
      setActiveProject(null);
      setShowSettings(false);
      const next = await loadAuth();
      if (!next || !next.required) {
        loadProjects().catch(() => {});
      } else {
        setProjects([]);
      }
      flash('Signed out');
    } catch (err) {
      flash((err as Error).message);
    }
  };

  const openFile = useCallback(async (projectId: string, relPath: string, jumpToDocs = true) => {
    try {
      const res = await api.readFile(projectId, relPath);
      setActiveFile(res.path);
      setFileContent(res.content);
      setSavedContent(res.content);
      setFileRevision(res.revision || '');
      setSavedAt('');
      if (jumpToDocs) setView('docs');
    } catch {
      setActiveFile(relPath);
      setFileContent(`# ${relPath.replace(/\.md$/i, '')}\n\n`);
      setSavedContent('');
      setSavedAt('');
      if (jumpToDocs) setView('docs');
    }
  }, []);

  const loadWorkspace = useCallback(
    async (project: ProjectSummary) => {
      setActiveProject(project);
      setView('overview');
      setUndoStack([]);
      setRedoStack([]);
      lastMtimesRef.current = {};
      const settled = await Promise.allSettled([
        api.getFileTree(project.id),
        api.getTasks(project.id),
        api.getIdeas(project.id),
        api.getGit(project.id),
        api.listAssets(project.id),
        api.getMeta(project.id),
        api.getBalance(project.id),
        api.getDevlog(project.id),
        api.listSfx(project.id),
        api.getDialogue(project.id),
        api.getBoard(project.id),
        api.getPlaytest(project.id),
      ]);
      const pick = <T,>(idx: number, fallback: T): T =>
        settled[idx].status === 'fulfilled' ? (settled[idx] as PromiseFulfilledResult<T>).value : fallback;

      const nextTree = pick<FileNode[]>(0, []);
      const nextBoard = pick<TaskBoard>(1, { columns: [] });
      const nextIdeas = pick<IdeaItem[]>(2, []);
      const nextGit = pick<GitSummary>(3, {
        isRepo: false,
        branch: '',
        remote: '',
        dirtyCount: 0,
        ahead: 0,
        behind: 0,
        changes: [],
        branches: [],
      });
      const nextAssets = pick<ConceptArtAsset[]>(4, []);
      const nextMeta = pick<ProjectMeta>(5, {
        ideaCategories: ['Mechanic', 'Story', 'Art', 'Audio', 'Level'],
        artCategories: ['Characters', 'Environments', 'Props', 'UI'],
        sfxCategories: ['Footsteps', 'Monster', 'Foley', 'Impact', 'UI', 'Ambience'],
        coverImage: '',
        icon: '',
        ideaImages: {},
        taskImages: {},
        assetCategories: {},
        sfxTags: {},
        taskAssignees: {},
        sprint: { name: '', goal: '', startDate: '', endDate: '' },
      });
      const nextBalance = pick<BalanceData>(6, { tables: [] });
      const nextDevlog = pick<DevlogEntry[]>(7, []);
      const nextSfx = pick<AudioAsset[]>(8, []);
      const nextDialogue = pick<DialogueData>(9, { graphs: [] });
      const nextLevelBoard = pick<BoardData>(10, { items: [], links: [] });
      const nextPlaytest = pick<PlaytestData>(11, { totalSeconds: 0, builds: [], bugs: [], checklist: [] });

      setTree(nextTree);
      setBoard(nextBoard);
      setIdeas(nextIdeas);
      setGit(nextGit);
      setAssets(nextAssets);
      setMeta(nextMeta);
      setBalance(nextBalance);
      setDevlog(nextDevlog);
      setSfxFiles(nextSfx);
      setDialogue(nextDialogue);
      setLevelBoard(nextLevelBoard);
      setPlaytest(nextPlaytest);

      // Load PROJECT_STATE snippet for Bento Overview
      api
        .readFile(project.id, 'PROJECT_STATE.md')
        .then((r) => setStateSnippet(r.content.slice(0, 420)))
        .catch(() => setStateSnippet(''));

      const findFirstMd = (nodes: FileNode[], prefix = ''): string => {
        for (const n of nodes) {
          const full = prefix ? `${prefix}/${n.name}` : n.name;
          if (n.type === 'file' && n.name.toLowerCase().endsWith('.md')) return full;
        }
        for (const n of nodes) {
          const full = prefix ? `${prefix}/${n.name}` : n.name;
          if (n.type === 'dir' && n.children) {
            const sub = findFirstMd(n.children, full);
            if (sub) return sub;
          }
        }
        return '';
      };

      const defaultDoc =
        ['GDD.md', 'PROJECT_STATE.md', 'README.md'].find((f) =>
          nextTree.some((n) => n.type === 'file' && n.name === f)
        ) || findFirstMd(nextTree);
      if (defaultDoc) {
        await openFile(project.id, defaultDoc, false);
      } else {
        setActiveFile('');
        setFileContent('');
        setSavedContent('');
      }
    },
    [openFile]
  );

  const isDirty = fileContent !== savedContent;

  // Live disk sync for Antigravity / external edits
  useEffect(() => {
    if (!activeProject) return;
    let cancelled = false;
    const poll = async () => {
      try {
        const { mtimes } = await api.getSyncState(activeProject.id, activeFile || undefined);
        if (cancelled) return;
        const prev = lastMtimesRef.current;
        const hasPrev = Object.keys(prev).length > 0;
        let changed = false;
        for (const [k, v] of Object.entries(mtimes)) {
          if (hasPrev && prev[k] !== undefined && prev[k] !== v) {
            changed = true;
            if (k === 'TASK_BOARD.md') setBoard(await api.getTasks(activeProject.id));
            if (k === 'IDEAS.md') setIdeas(await api.getIdeas(activeProject.id));
            if (k === 'PROJECT_STATE.md') {
              api.readFile(activeProject.id, 'PROJECT_STATE.md').then((r) => setStateSnippet(r.content.slice(0, 420))).catch(() => {});
            }
            if (k === activeFile && !isDirty) {
              const f = await api.readFile(activeProject.id, activeFile);
              setFileContent(f.content);
              setSavedContent(f.content);
              setFileRevision(f.revision || '');
            }
          }
        }
        lastMtimesRef.current = mtimes;
        if (changed) {
          setTree(await api.getFileTree(activeProject.id));
          setGit(await api.getGit(activeProject.id));
          flash('Synced external disk changes');
        }
      } catch {
        // ignore transient poll errors
      }
    };
    poll();
    const timer = setInterval(poll, 3000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [activeProject, activeFile, isDirty]);

  // Real-time SSE sync for multi-user team collaboration
  useEffect(() => {
    if (!activeProject) return;
    const pid = activeProject.id;
    let es: EventSource | null = null;
    try {
      es = new EventSource(`/api/projects/${pid}/events`);
    } catch {
      return;
    }

    const handleSync = async (resource?: string, byUser?: string) => {
      try {
        switch (resource) {
          case 'tasks':
            setBoard(await api.getTasks(pid));
            break;
          case 'ideas':
            setIdeas(await api.getIdeas(pid));
            break;
          case 'meta':
            setMeta(await api.getMeta(pid));
            break;
          case 'assets':
            setAssets(await api.listAssets(pid));
            break;
          case 'balance':
            setBalance(await api.getBalance(pid));
            break;
          case 'devlog':
            setDevlog(await api.getDevlog(pid));
            break;
          case 'sfx':
            setSfxFiles(await api.listSfx(pid));
            break;
          case 'dialogue':
            setDialogue(await api.getDialogue(pid));
            break;
          case 'board':
            setLevelBoard(await api.getBoard(pid));
            break;
          case 'playtest':
            setPlaytest(await api.getPlaytest(pid));
            break;
          case 'git':
            setGit(await api.getGit(pid));
            break;
          case 'file':
          case 'files':
          case 'tree': {
            setTree(await api.getFileTree(pid));
            setGit(await api.getGit(pid));
            if (activeFile && !isDirty) {
              const f = await api.readFile(pid, activeFile);
              setFileContent(f.content);
              setSavedContent(f.content);
              setFileRevision(f.revision || '');
            }
            api
              .readFile(pid, 'PROJECT_STATE.md')
              .then((r) => setStateSnippet(r.content.slice(0, 420)))
              .catch(() => {});
            break;
          }
          default: {
            const [nextTree, nextBoard, nextIdeas, nextMeta, nextGit] = await Promise.all([
              api.getFileTree(pid),
              api.getTasks(pid),
              api.getIdeas(pid),
              api.getMeta(pid),
              api.getGit(pid),
            ]);
            setTree(nextTree);
            setBoard(nextBoard);
            setIdeas(nextIdeas);
            setMeta(nextMeta);
            setGit(nextGit);
            if (activeFile && !isDirty) {
              api
                .readFile(pid, activeFile)
                .then((f) => {
                  setFileContent(f.content);
                  setSavedContent(f.content);
                  setFileRevision(f.revision || '');
                })
                .catch(() => {});
            }
            break;
          }
        }
        if (byUser && byUser !== auth?.user?.username) {
          flash(`Synced ${resource || 'project'} from ${byUser}`);
        }
      } catch {
        // ignore transient SSE refresh errors
      }
    };

    es.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data) as {
          type?: string;
          resource?: string;
          byUser?: string;
          ts?: number;
        };
        if (data.type === 'sync') {
          handleSync(data.resource, data.byUser);
        }
      } catch {
        // ignore keepalive / non-JSON frames
      }
    };

    return () => {
      es?.close();
    };
  }, [activeProject, activeFile, isDirty, auth?.user?.username]);

  const handleSaveFile = useCallback(async () => {
    if (!activeProject || !activeFile) return;
    setSavingFile(true);
    const pid = activeProject.id;
    const relPath = activeFile;
    const prevContent = savedContent;
    const nextContent = fileContent;
    try {
      const saved = await api.writeFile(pid, relPath, nextContent, fileRevision || undefined);
      setSavedContent(nextContent);
      setFileRevision(saved.revision || '');
      setSavedAt(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
      const [nextTree, nextGit] = await Promise.all([
        api.getFileTree(pid),
        api.getGit(pid),
      ]);
      setTree(nextTree);
      setGit(nextGit);
      if (relPath === 'TASK_BOARD.md') setBoard(await api.getTasks(pid));
      if (relPath === 'IDEAS.md') setIdeas(await api.getIdeas(pid));
      if (relPath === 'PROJECT_STATE.md') setStateSnippet(nextContent.slice(0, 420));
      if (prevContent !== nextContent) {
        pushUndo({
          label: `Save ${relPath}`,
          undo: async () => {
            const r = await api.writeFile(pid, relPath, prevContent);
            setFileContent(prevContent);
            setSavedContent(prevContent);
            setFileRevision(r.revision || '');
            setGit(await api.getGit(pid));
          },
          redo: async () => {
            const r = await api.writeFile(pid, relPath, nextContent);
            setFileContent(nextContent);
            setSavedContent(nextContent);
            setFileRevision(r.revision || '');
            setGit(await api.getGit(pid));
          },
        });
      }
    } catch (err) {
      const apiErr = err as { status?: number; message?: string; data?: { currentRevision?: string; currentContent?: string } };
      if (apiErr.status === 409 && apiErr.data?.currentRevision) {
        const reloadLatest = window.confirm(
          'Conflict detected: this file was modified by another user or external editor.\n\nClick OK to reload the latest version (discarding your unsaved edits), or Cancel to keep your edits and overwrite on next Save.'
        );
        if (reloadLatest && typeof apiErr.data.currentContent === 'string') {
          setFileContent(apiErr.data.currentContent);
          setSavedContent(apiErr.data.currentContent);
          setFileRevision(apiErr.data.currentRevision);
          flash('Reloaded latest version from disk');
        } else {
          setFileRevision(apiErr.data.currentRevision);
          flash('Conflict acknowledged — press Save again to overwrite with your version');
        }
      } else {
        flash((err as Error).message);
      }
    } finally {
      setSavingFile(false);
    }
  }, [activeProject, activeFile, fileContent, savedContent, fileRevision, pushUndo]);

  const handleCreateFile = async (relPath: string) => {
    if (!activeProject) return;
    await api.writeFile(activeProject.id, relPath, `# ${relPath.replace(/\.md$/i, '')}\n\n`);
    setTree(await api.getFileTree(activeProject.id));
    await openFile(activeProject.id, relPath, true);
  };

  const applyBoardDirect = useCallback(async (projectId: string, next: TaskBoard) => {
    setBoard(next);
    const res = await api.saveTasks(projectId, next);
    setBoard(res.board);
    setGit(await api.getGit(projectId));
  }, []);

  const handleSaveBoard = async (next: TaskBoard) => {
    if (!activeProject) return;
    const prevSnapshot = structuredClone(board);
    const nextSnapshot = structuredClone(next);
    const pid = activeProject.id;
    await applyBoardDirect(pid, nextSnapshot);
    pushUndo({
      label: 'Kanban Board',
      undo: () => applyBoardDirect(pid, prevSnapshot),
      redo: () => applyBoardDirect(pid, nextSnapshot),
    });
  };

  const applyIdeasDirect = useCallback(async (projectId: string, next: IdeaItem[]) => {
    setIdeas(next);
    const res = await api.saveIdeas(projectId, next);
    setIdeas(res.ideas);
    setGit(await api.getGit(projectId));
  }, []);

  const handleSaveIdeas = async (next: IdeaItem[]) => {
    if (!activeProject) return;
    const prevSnapshot = structuredClone(ideas);
    const nextSnapshot = structuredClone(next);
    const pid = activeProject.id;
    await applyIdeasDirect(pid, nextSnapshot);
    pushUndo({
      label: 'Ideas Vault',
      undo: () => applyIdeasDirect(pid, prevSnapshot),
      redo: () => applyIdeasDirect(pid, nextSnapshot),
    });
  };

  const handleSaveCategories = async (nextCategories: string[]) => {
    if (!activeProject) return;
    const prevCats = [...meta.ideaCategories];
    const nextCats = [...nextCategories];
    const pid = activeProject.id;
    const updated = await api.saveMeta(pid, { ideaCategories: nextCats });
    setMeta(updated);
    flash('Categories updated');
    pushUndo({
      label: 'Idea Categories',
      undo: async () => setMeta(await api.saveMeta(pid, { ideaCategories: prevCats })),
      redo: async () => setMeta(await api.saveMeta(pid, { ideaCategories: nextCats })),
    });
  };

  const handleSetCover = async (relPath: string) => {
    if (!activeProject) return;
    const prevCover = meta.coverImage;
    const pid = activeProject.id;
    const updated = await api.saveMeta(pid, { coverImage: relPath });
    setMeta(updated);
    setAssets(await api.listAssets(pid));
    flash(relPath ? 'Project cover updated' : 'Cover cleared');
    pushUndo({
      label: 'Cover Image',
      undo: async () => setMeta(await api.saveMeta(pid, { coverImage: prevCover })),
      redo: async () => setMeta(await api.saveMeta(pid, { coverImage: relPath })),
    });
  };

  const applyBalanceDirect = useCallback(async (projectId: string, next: BalanceData) => {
    setBalance(next);
    await api.saveBalance(projectId, next);
  }, []);

  const handleSaveBalance = async (next: BalanceData) => {
    if (!activeProject) return;
    const prevSnapshot = structuredClone(balance);
    const nextSnapshot = structuredClone(next);
    const pid = activeProject.id;
    await applyBalanceDirect(pid, nextSnapshot);
    pushUndo({
      label: 'Balance Sheet',
      coalesceKey: 'balance',
      undo: () => applyBalanceDirect(pid, prevSnapshot),
      redo: () => applyBalanceDirect(pid, nextSnapshot),
    });
  };

  const applyDevlogDirect = useCallback(async (projectId: string, next: DevlogEntry[]) => {
    setDevlog(next);
    const res = await api.saveDevlog(projectId, next);
    setDevlog(res.entries);
    setGit(await api.getGit(projectId));
  }, []);

  const handleSaveDevlog = async (next: DevlogEntry[]) => {
    if (!activeProject) return;
    const prevSnapshot = structuredClone(devlog);
    const nextSnapshot = structuredClone(next);
    const pid = activeProject.id;
    await applyDevlogDirect(pid, nextSnapshot);
    pushUndo({
      label: 'Devlog',
      undo: () => applyDevlogDirect(pid, prevSnapshot),
      redo: () => applyDevlogDirect(pid, nextSnapshot),
    });
  };

  const handleSaveSfxCategories = async (nextCats: string[]) => {
    if (!activeProject) return;
    const prevCats = [...meta.sfxCategories];
    const nextCopy = [...nextCats];
    const pid = activeProject.id;
    const updated = await api.saveMeta(pid, { sfxCategories: nextCopy });
    setMeta(updated);
    flash('SFX categories updated');
    pushUndo({
      label: 'SFX Categories',
      undo: async () => setMeta(await api.saveMeta(pid, { sfxCategories: prevCats })),
      redo: async () => setMeta(await api.saveMeta(pid, { sfxCategories: nextCopy })),
    });
  };

  const handleSetSfxTag = async (relPath: string, category: string) => {
    if (!activeProject) return;
    const prevTags = { ...meta.sfxTags };
    const nextTags = { ...meta.sfxTags };
    if (category) nextTags[relPath] = category;
    else delete nextTags[relPath];
    const pid = activeProject.id;
    const updated = await api.saveMeta(pid, { sfxTags: nextTags });
    setMeta(updated);
    pushUndo({
      label: 'SFX Tag',
      undo: async () => setMeta(await api.saveMeta(pid, { sfxTags: prevTags })),
      redo: async () => setMeta(await api.saveMeta(pid, { sfxTags: nextTags })),
    });
  };

  const applyDialogueDirect = useCallback(async (projectId: string, next: DialogueData) => {
    setDialogue(next);
    await api.saveDialogue(projectId, next);
  }, []);

  const handleSaveDialogue = async (next: DialogueData) => {
    if (!activeProject) return;
    const prevSnapshot = structuredClone(dialogue);
    const nextSnapshot = structuredClone(next);
    const pid = activeProject.id;
    await applyDialogueDirect(pid, nextSnapshot);
    pushUndo({
      label: 'Dialogue Graph',
      coalesceKey: 'dialogue',
      undo: () => applyDialogueDirect(pid, prevSnapshot),
      redo: () => applyDialogueDirect(pid, nextSnapshot),
    });
  };

  const applyBoardCanvasDirect = useCallback(async (projectId: string, next: BoardData) => {
    setLevelBoard(next);
    await api.saveBoard(projectId, next);
  }, []);

  const handleSaveLevelBoard = async (next: BoardData) => {
    if (!activeProject) return;
    const prevSnapshot = structuredClone(levelBoard);
    const nextSnapshot = structuredClone(next);
    const pid = activeProject.id;
    await applyBoardCanvasDirect(pid, nextSnapshot);
    pushUndo({
      label: 'Level Board',
      coalesceKey: 'level-board',
      undo: () => applyBoardCanvasDirect(pid, prevSnapshot),
      redo: () => applyBoardCanvasDirect(pid, nextSnapshot),
    });
  };

  const applyPlaytestDirect = useCallback(async (projectId: string, next: PlaytestData) => {
    setPlaytest(next);
    await api.savePlaytest(projectId, next);
  }, []);

  const handleSavePlaytest = async (next: PlaytestData) => {
    if (!activeProject) return;
    const prevSnapshot = structuredClone(playtest);
    const nextSnapshot = structuredClone(next);
    const pid = activeProject.id;
    await applyPlaytestDirect(pid, nextSnapshot);
    pushUndo({
      label: 'Playtest Tracker',
      undo: () => applyPlaytestDirect(pid, prevSnapshot),
      redo: () => applyPlaytestDirect(pid, nextSnapshot),
    });
  };

  const handleSendBugToKanban = async (bug: PlaytestBug) => {
    if (!activeProject || board.columns.length === 0) return;
    const nextBoard: TaskBoard = {
      columns: board.columns.map((c, idx) =>
        idx === 0
          ? {
              ...c,
              items: [
                ...c.items,
                { id: Math.random().toString(36).slice(2, 9), title: `[BUG/${bug.severity}] ${bug.title}` },
              ],
            }
          : c
      ),
    };
    await handleSaveBoard(nextBoard);
    flash(`Sent bug "${bug.title}" to Kanban`);
  };

  const handleSaveArtCategories = async (nextCategories: string[]) => {
    if (!activeProject) return;
    const prevCats = [...meta.artCategories];
    const nextCats = [...nextCategories];
    const pid = activeProject.id;
    const updated = await api.saveMeta(pid, { artCategories: nextCats });
    setMeta(updated);
    flash('Art categories updated');
    pushUndo({
      label: 'Art Categories',
      undo: async () => setMeta(await api.saveMeta(pid, { artCategories: prevCats })),
      redo: async () => setMeta(await api.saveMeta(pid, { artCategories: nextCats })),
    });
  };

  const handleSetAssetCategory = async (relPath: string, category: string) => {
    if (!activeProject) return;
    const prevMap = { ...meta.assetCategories };
    const nextMap = { ...meta.assetCategories };
    if (category) nextMap[relPath] = category;
    else delete nextMap[relPath];
    const pid = activeProject.id;
    const updated = await api.saveMeta(pid, { assetCategories: nextMap });
    setMeta(updated);
    flash(`Moved image to ${category}`);
    pushUndo({
      label: 'Art Category',
      undo: async () => setMeta(await api.saveMeta(pid, { assetCategories: prevMap })),
      redo: async () => setMeta(await api.saveMeta(pid, { assetCategories: nextMap })),
    });
  };

  const handleSetIdeaImage = async (ideaTitle: string, relPath: string) => {
    if (!activeProject) return;
    const prevImages = { ...meta.ideaImages };
    const nextImages = { ...meta.ideaImages };
    if (relPath) nextImages[ideaTitle] = relPath;
    else delete nextImages[ideaTitle];
    const pid = activeProject.id;
    const updated = await api.saveMeta(pid, { ideaImages: nextImages });
    setMeta(updated);
    setAssets(await api.listAssets(pid));
    flash(relPath ? 'Idea image attached' : 'Idea image removed');
    pushUndo({
      label: 'Idea Image',
      undo: async () => setMeta(await api.saveMeta(pid, { ideaImages: prevImages })),
      redo: async () => setMeta(await api.saveMeta(pid, { ideaImages: nextImages })),
    });
  };

  const handleSetTaskImage = async (taskTitle: string, relPath: string) => {
    if (!activeProject) return;
    const prevImages = { ...meta.taskImages };
    const nextImages = { ...meta.taskImages };
    if (relPath) nextImages[taskTitle] = relPath;
    else delete nextImages[taskTitle];
    const pid = activeProject.id;
    const updated = await api.saveMeta(pid, { taskImages: nextImages });
    setMeta(updated);
    setAssets(await api.listAssets(pid));
    flash(relPath ? 'Task image attached' : 'Task image removed');
    pushUndo({
      label: 'Task Image',
      undo: async () => setMeta(await api.saveMeta(pid, { taskImages: prevImages })),
      redo: async () => setMeta(await api.saveMeta(pid, { taskImages: nextImages })),
    });
  };

  const handleSetTaskAssignee = async (taskTitle: string, assignee: string) => {
    if (!activeProject) return;
    const prevAssignees = { ...(meta.taskAssignees || {}) };
    const nextAssignees = { ...(meta.taskAssignees || {}) };
    const clean = assignee.trim();
    if (clean) nextAssignees[taskTitle] = clean;
    else delete nextAssignees[taskTitle];
    const pid = activeProject.id;
    const updated = await api.saveMeta(pid, { taskAssignees: nextAssignees });
    setMeta(updated);
    flash(clean ? `Assigned to @${clean}` : 'Assignee cleared');
    pushUndo({
      label: 'Task Assignee',
      undo: async () => setMeta(await api.saveMeta(pid, { taskAssignees: prevAssignees })),
      redo: async () => setMeta(await api.saveMeta(pid, { taskAssignees: nextAssignees })),
    });
  };

  const handleSaveSprint = async (nextSprint: ProjectMeta['sprint']) => {
    if (!activeProject) return;
    const prevSprint = meta.sprint || { name: '', goal: '', startDate: '', endDate: '' };
    const pid = activeProject.id;
    const updated = await api.saveMeta(pid, { sprint: nextSprint });
    setMeta(updated);
    flash(nextSprint.name ? `Sprint saved: ${nextSprint.name}` : 'Sprint cleared');
    pushUndo({
      label: 'Sprint Update',
      undo: async () => setMeta(await api.saveMeta(pid, { sprint: prevSprint })),
      redo: async () => setMeta(await api.saveMeta(pid, { sprint: nextSprint })),
    });
  };

  const handlePromoteIdea = async (idea: IdeaItem) => {
    if (board.columns.length === 0) return;
    const firstCol = board.columns[0];
    const nextBoard: TaskBoard = {
      columns: board.columns.map((c, idx) =>
        idx === 0
          ? {
              ...c,
              items: [
                ...c.items,
                { id: Math.random().toString(36).slice(2, 9), title: `[${idea.category}] ${idea.title}` },
              ],
            }
          : c
      ),
    };
    await handleSaveBoard(nextBoard);
    flash(`Added "${idea.title}" to ${firstCol.name}`);
  };

  const quickGit = async (op: 'pull' | 'push') => {
    if (!activeProject) return;
    try {
      const res = op === 'pull' ? await api.gitPull(activeProject.id) : await api.gitPush(activeProject.id);
      setGit(res.git);
      flash(res.ok ? `Git ${op} complete` : res.stderr || `Git ${op} failed`);
    } catch (err) {
      flash((err as Error).message);
    }
  };

  const totalTasks = board.columns.reduce((sum, c) => sum + c.items.length, 0);
  const hasAnyAiConfigured = Boolean(
    envStatus?.GEMINI_API_KEY?.isSet ||
      envStatus?.OPENAI_API_KEY?.isSet ||
      envStatus?.ANTHROPIC_API_KEY?.isSet ||
      envStatus?.OPENROUTER_API_KEY?.isSet ||
      envStatus?.OLLAMA_BASE_URL?.isSet ||
      envStatus?.CUSTOM_AI_BASE_URL?.isSet
  );
  const isAuthBlocked = Boolean(auth?.required && !auth.user);

  return (
    <div className="app-shell">
      {!activeProject ? (
        <>
          <header className="topbar">
            <div className="brand">
              <span className="brand-mark" aria-hidden="true">
                <svg width="18" height="18" viewBox="96 96 320 320" fill="none">
                  <path
                    fill="#f3f2ed"
                    d="M 390 126 L 218 126 A 96 96 0 0 0 122 222 L 122 290 A 96 96 0 0 0 218 386 L 316 386 L 316 330 L 218 330 A 40 40 0 0 1 178 290 L 178 222 A 40 40 0 0 1 218 182 L 334 182 Z"
                  />
                  <polygon fill="#e86f3a" points="284,228 390,228 390,386 334,386 334,284 228,284" />
                </svg>
              </span>
              <span style={{ display: 'flex', flexDirection: 'column', lineHeight: 1.1 }}>
                <span>GDD Room</span>
                <a
                  href="https://parsasalehigames.ir"
                  target="_blank"
                  rel="noreferrer"
                  style={{ fontSize: 10, fontWeight: 500, color: 'var(--text-muted)', textDecoration: 'none' }}
                >
                  by Parsa Salehi
                </a>
              </span>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <button className="btn sm" onClick={() => openSettings('appearance')}>
                <Settings size={14} /> Settings
              </button>
              <button
                className="btn sm"
                onClick={() => (auth?.user ? openSettings('account') : setShowAuthModal(true))}
              >
                <User size={14} />
                {auth?.user ? auth.user.displayName || auth.user.username : 'Sign In'}
              </button>
            </div>
          </header>
          <ProjectsDashboard
            projects={projects}
            onSelect={(proj) => loadWorkspace(proj)}
            onRefresh={loadProjects}
          />
        </>
      ) : (
        <div className="studio-layout">
          {/* Concept 1: Categorized Studio Sidebar */}
          <aside className="studio-sidebar">
            <div>
              <div className="project-pill-header">
                <div className="project-thumb-mini">
                  {meta.coverImage ? (
                    <img
                      src={`/api/projects/${activeProject.id}/asset-file?path=${encodeURIComponent(meta.coverImage)}`}
                      alt={activeProject.name}
                    />
                  ) : meta.icon ? (
                    <span style={{ fontSize: 18 }}>{meta.icon}</span>
                  ) : (
                    activeProject.name.slice(0, 1).toUpperCase()
                  )}
                </div>
                <div style={{ overflow: 'hidden' }}>
                  <div
                    style={{
                      fontWeight: 700,
                      fontSize: 13.5,
                      whiteSpace: 'nowrap',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                    }}
                  >
                    {activeProject.name}
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{activeProject.engine}</div>
                </div>
              </div>

              <button
                className="nav-item"
                style={{ marginBottom: 8, background: 'var(--bg-surface)', border: '1px solid var(--border)' }}
                onClick={() => setShowCmdK(true)}
              >
                <span className="nav-item-left">
                  <Search size={14} /> Quick Search
                </span>
                <span className="nav-count">Ctrl+K</span>
              </button>

              <button
                className={`nav-item ${view === 'overview' ? 'active' : ''}`}
                onClick={() => setView('overview')}
              >
                <span className="nav-item-left">
                  <LayoutDashboard size={15} /> Overview
                </span>
              </button>

              <button
                type="button"
                className="nav-section-label nav-section-toggle"
                onClick={() => toggleGroup('design')}
              >
                <span>DESIGN</span>
                {collapsedGroups.design ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
              </button>
              {!collapsedGroups.design && (
                <>
                  <button
                    className={`nav-item ${view === 'docs' ? 'active' : ''}`}
                    onClick={() => setView('docs')}
                  >
                    <span className="nav-item-left">
                      <FileText size={15} /> GDD & Docs
                    </span>
                  </button>
                  <button
                    className={`nav-item ${view === 'ideas' ? 'active' : ''}`}
                    onClick={() => setView('ideas')}
                  >
                    <span className="nav-item-left">
                      <Lightbulb size={15} /> Ideas Vault
                    </span>
                    <span className="nav-count">{ideas.length}</span>
                  </button>
                  <button
                    className={`nav-item ${view === 'art' ? 'active' : ''}`}
                    onClick={() => setView('art')}
                  >
                    <span className="nav-item-left">
                      <ImagePlus size={15} /> Concept Art
                    </span>
                    <span className="nav-count">{assets.length}</span>
                  </button>
                  <button
                    className={`nav-item ${view === 'sfx' ? 'active' : ''}`}
                    onClick={() => setView('sfx')}
                  >
                    <span className="nav-item-left">
                      <Volume2 size={15} /> SFX Bank
                    </span>
                    <span className="nav-count">{sfxFiles.length}</span>
                  </button>
                  <button
                    className={`nav-item ${view === 'dialogue' ? 'active' : ''}`}
                    onClick={() => setView('dialogue')}
                  >
                    <span className="nav-item-left">
                      <GitFork size={15} /> Dialogue Graph
                    </span>
                    <span className="nav-count">{dialogue.graphs.length}</span>
                  </button>
                  <button
                    className={`nav-item ${view === 'board' ? 'active' : ''}`}
                    onClick={() => setView('board')}
                  >
                    <span className="nav-item-left">
                      <Map size={15} /> Level Board
                    </span>
                    <span className="nav-count">{levelBoard.items.length}</span>
                  </button>
                  <button
                    className={`nav-item ${view === 'balance' ? 'active' : ''}`}
                    onClick={() => setView('balance')}
                  >
                    <span className="nav-item-left">
                      <Table2 size={15} /> Balance Sheet
                    </span>
                    <span className="nav-count">{balance.tables.length}</span>
                  </button>
                  <button
                    className={`nav-item ${view === 'simulator' ? 'active' : ''}`}
                    onClick={() => setView('simulator')}
                  >
                    <span className="nav-item-left">
                      <Calculator size={15} /> Simulator
                    </span>
                  </button>
                </>
              )}

              <button
                type="button"
                className="nav-section-label nav-section-toggle"
                onClick={() => toggleGroup('build')}
              >
                <span>BUILD</span>
                {collapsedGroups.build ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
              </button>
              {!collapsedGroups.build && (
                <>
                  <button
                    className={`nav-item ${view === 'kanban' ? 'active' : ''}`}
                    onClick={() => setView('kanban')}
                  >
                    <span className="nav-item-left">
                      <Kanban size={15} /> Kanban Board
                    </span>
                    <span className="nav-count">{totalTasks}</span>
                  </button>
                  <button
                    className={`nav-item ${view === 'playtest' ? 'active' : ''}`}
                    onClick={() => setView('playtest')}
                  >
                    <span className="nav-item-left">
                      <Bug size={15} /> Playtest & Timer
                    </span>
                    <span className="nav-count">{playtest.bugs.filter((b) => b.status === 'Open').length}</span>
                  </button>
                  <button
                    className={`nav-item ${view === 'devlog' ? 'active' : ''}`}
                    onClick={() => setView('devlog')}
                  >
                    <span className="nav-item-left">
                      <BookOpen size={15} /> Devlog
                    </span>
                    <span className="nav-count">{devlog.length}</span>
                  </button>
                  <button
                    className={`nav-item ${view === 'files' ? 'active' : ''}`}
                    onClick={() => setView('files')}
                  >
                    <span className="nav-item-left">
                      <FolderTree size={15} /> Project Files
                    </span>
                  </button>
                  <button
                    className={`nav-item ${view === 'git' ? 'active' : ''}`}
                    onClick={() => setView('git')}
                  >
                    <span className="nav-item-left">
                      <GitBranch size={15} /> GitHub Sync
                    </span>
                    {git.dirtyCount > 0 && <span className="badge amber">{git.dirtyCount}</span>}
                  </button>
                </>
              )}

              <button
                type="button"
                className="nav-section-label nav-section-toggle"
                onClick={() => toggleGroup('ai')}
              >
                <span>AI STUDIO</span>
                {collapsedGroups.ai ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
              </button>
              {!collapsedGroups.ai && (
                <>
                  <button
                    className={`nav-item ${view === 'ai' ? 'active' : ''}`}
                    onClick={() => setView('ai')}
                  >
                    <span className="nav-item-left">
                      <Sparkles size={15} /> AI Chat
                    </span>
                  </button>
                  <button
                    className="nav-item"
                    onClick={() => {
                      const w = window as unknown as {
                        chrome?: { webview?: { postMessage: (msg: unknown) => void } };
                      };
                      if (w.chrome?.webview) {
                        w.chrome.webview.postMessage({
                          action: 'toggleWebPanel',
                          url: 'https://gemini.google.com/app',
                        });
                      } else {
                        api.openWebApp('gemini');
                      }
                    }}
                  >
                    <span className="nav-item-left">
                      <PanelRightOpen size={15} /> Gemini Web Panel
                    </span>
                  </button>
                </>
              )}
            </div>

            <div className="sidebar-footer">
              <div style={{ display: 'flex', gap: 6, marginBottom: 4 }}>
                <button
                  className="btn sm"
                  style={{ flex: 1 }}
                  disabled={undoStack.length === 0}
                  onClick={performUndo}
                  title={
                    undoStack.length > 0
                      ? `Undo: ${undoStack[undoStack.length - 1].label} (Ctrl+Z)`
                      : 'Undo (Ctrl+Z)'
                  }
                >
                  <Undo2 size={13} /> Undo {undoStack.length > 0 ? `(${undoStack.length})` : ''}
                </button>
                <button
                  className="btn sm"
                  style={{ flex: 1 }}
                  disabled={redoStack.length === 0}
                  onClick={performRedo}
                  title={
                    redoStack.length > 0
                      ? `Redo: ${redoStack[redoStack.length - 1].label} (Ctrl+Y)`
                      : 'Redo (Ctrl+Y)'
                  }
                >
                  <Redo2 size={13} /> Redo {redoStack.length > 0 ? `(${redoStack.length})` : ''}
                </button>
              </div>
              <button
                className="nav-item"
                onClick={() => {
                  setActiveProject(null);
                  loadProjects();
                }}
              >
                <span className="nav-item-left">
                  <ArrowLeft size={14} /> All Games
                </span>
                <span className="nav-count">{projects.length}</span>
              </button>
              <button className="nav-item" onClick={() => openSettings('appearance')}>
                <span className="nav-item-left">
                  <Settings size={14} /> Settings
                </span>
                <span
                  style={{
                    width: 7,
                    height: 7,
                    borderRadius: '50%',
                    background: hasAnyAiConfigured ? 'var(--green)' : 'var(--amber)',
                  }}
                />
              </button>
              <button
                className="nav-item"
                style={{ background: 'var(--bg-surface)', border: '1px solid var(--border)' }}
                onClick={() => (auth?.user ? openSettings('account') : setShowAuthModal(true))}
              >
                <span className="nav-item-left" style={{ minWidth: 0 }}>
                  <User size={14} />
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {auth?.user ? auth.user.displayName || auth.user.username : 'Sign In'}
                  </span>
                </span>
                {auth?.user && <span className="nav-count">@{auth.user.username}</span>}
              </button>
              <a
                href="https://parsasalehigames.ir"
                target="_blank"
                rel="noreferrer"
                style={{
                  fontSize: 11,
                  color: 'var(--text-muted)',
                  textDecoration: 'none',
                  textAlign: 'center',
                  paddingTop: 4,
                }}
              >
                Made by <strong style={{ color: 'var(--text-secondary)' }}>Parsa Salehi</strong>
              </a>
            </div>
          </aside>

          {/* Calm Single-Focus Main Stage */}
          <main className="main-stage">
            <ErrorBoundary resetKey={`${activeProject.id}:${view}`}>
            {view === 'overview' && (
              <ProjectOverview
                project={activeProject}
                meta={meta}
                projectStateSnippet={stateSnippet}
                board={board}
                ideas={ideas}
                assets={assets}
                git={git}
                onNavigate={(v) => setView(v)}
                onQuickGit={quickGit}
                onCoverUploaded={handleSetCover}
                onNotify={flash}
              />
            )}

            {view === 'docs' && (
              <GddWorkspace
                filePath={activeFile}
                content={fileContent}
                dirty={isDirty}
                saving={savingFile}
                savedAt={savedAt}
                tree={tree}
                onChange={setFileContent}
                onSave={handleSaveFile}
                onQuickOpen={(p) => openFile(activeProject.id, p, true)}
              />
            )}

            {view === 'ideas' && (
              <IdeasVault
                projectId={activeProject.id}
                ideas={ideas}
                ideaImages={meta.ideaImages}
                categories={meta.ideaCategories}
                onSave={handleSaveIdeas}
                onSaveCategories={handleSaveCategories}
                onSetIdeaImage={handleSetIdeaImage}
                onPromoteToTask={handlePromoteIdea}
                onOpenLightbox={(images, index) => setLightbox({ images, index })}
              />
            )}

            {view === 'art' && (
              <ConceptArtStudio
                projectId={activeProject.id}
                assets={assets}
                artCategories={meta.artCategories}
                assetCategories={meta.assetCategories}
                coverImage={meta.coverImage}
                envStatus={envStatus}
                onSaveArtCategories={handleSaveArtCategories}
                onSetAssetCategory={handleSetAssetCategory}
                onSetCover={handleSetCover}
                onOpenSettings={() => openSettings('ai')}
                onOpenLightbox={(images, index) => setLightbox({ images, index })}
                onRegisterUndo={pushUndo}
                onRefresh={async () => {
                  const [nextAssets, nextTree, nextGit] = await Promise.all([
                    api.listAssets(activeProject.id),
                    api.getFileTree(activeProject.id),
                    api.getGit(activeProject.id),
                  ]);
                  setAssets(nextAssets);
                  setTree(nextTree);
                  setGit(nextGit);
                }}
              />
            )}

            {view === 'sfx' && (
              <SfxBrowser
                projectId={activeProject.id}
                engine={activeProject.engine}
                files={sfxFiles}
                categories={meta.sfxCategories}
                tags={meta.sfxTags}
                onSaveCategories={handleSaveSfxCategories}
                onSetTag={handleSetSfxTag}
                onRefresh={async () => setSfxFiles(await api.listSfx(activeProject.id))}
              />
            )}

            {view === 'dialogue' && (
              <DialogueEditor data={dialogue} onSave={handleSaveDialogue} />
            )}

            {view === 'board' && (
              <LevelBoard
                projectId={activeProject.id}
                data={levelBoard}
                assets={assets}
                sfxFiles={sfxFiles}
                onSave={handleSaveLevelBoard}
              />
            )}

            {view === 'balance' && (
              <BalanceSheet data={balance} onSave={handleSaveBalance} />
            )}

            {view === 'simulator' && <BalanceSimulator balance={balance} />}

            {view === 'kanban' && (
              <KanbanBoard
                projectId={activeProject.id}
                board={board}
                taskImages={meta.taskImages}
                taskAssignees={meta.taskAssignees || {}}
                sprint={meta.sprint || { name: '', goal: '', startDate: '', endDate: '' }}
                members={activeProject.members || []}
                onSave={handleSaveBoard}
                onSetTaskImage={handleSetTaskImage}
                onSetTaskAssignee={handleSetTaskAssignee}
                onSaveSprint={handleSaveSprint}
              />
            )}

            {view === 'playtest' && (
              <PlaytestTracker
                projectId={activeProject.id}
                data={playtest}
                onSave={handleSavePlaytest}
                onSendBugToKanban={handleSendBugToKanban}
                onOpenLightbox={(images, index) => setLightbox({ images, index })}
              />
            )}

            {view === 'devlog' && (
              <DevlogTimeline
                projectId={activeProject.id}
                entries={devlog}
                onSave={handleSaveDevlog}
                onOpenLightbox={(images, index) => setLightbox({ images, index })}
              />
            )}

            {view === 'files' && (
              <div className="page-wrap" style={{ maxWidth: 820, margin: '0 auto', width: '100%' }}>
                <div className="page-header">
                  <h2>
                    <span className="icon-box blue">
                      <FolderTree size={16} />
                    </span>
                    Project Files
                  </h2>
                </div>
                {audioPreviewPath && (
                  <div className="panel-box" style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                      <span className="icon-box accent">
                        <Volume2 size={15} />
                      </span>
                      <span style={{ fontFamily: 'var(--font-mono)', fontSize: 12, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {audioPreviewPath}
                      </span>
                    </div>
                    <audio
                      key={audioPreviewPath}
                      controls
                      autoPlay
                      src={`/api/projects/${activeProject.id}/asset-file?path=${encodeURIComponent(audioPreviewPath)}`}
                      style={{ height: 34 }}
                    />
                  </div>
                )}
                <div className="panel-box" style={{ flex: 1 }}>
                  <FileTree
                    tree={tree}
                    activeFile={activeFile}
                    onSelectFile={(p) => {
                      if (/\.(wav|mp3|ogg|flac|m4a)$/i.test(p)) {
                        setAudioPreviewPath(p);
                      } else {
                        openFile(activeProject.id, p, true);
                      }
                    }}
                    onCreateFile={handleCreateFile}
                    onRefresh={async () => setTree(await api.getFileTree(activeProject.id))}
                  />
                </div>
              </div>
            )}

            {view === 'git' && (
              <div className="page-wrap" style={{ maxWidth: 880, margin: '0 auto', width: '100%' }}>
                <GitPanel projectId={activeProject.id} git={git} onGitUpdated={setGit} />
              </div>
            )}

            {view === 'ai' && (
              <AiHub
                projectId={activeProject.id}
                activeFile={activeFile}
                tree={tree}
                envStatus={envStatus}
                onOpenSettings={() => openSettings('ai')}
                onFileApplied={async (relPath) => {
                  const [nextTree, nextGit] = await Promise.all([
                    api.getFileTree(activeProject.id),
                    api.getGit(activeProject.id),
                  ]);
                  setTree(nextTree);
                  setGit(nextGit);
                  if (relPath === activeFile) await openFile(activeProject.id, relPath, false);
                  if (relPath === 'TASK_BOARD.md') setBoard(await api.getTasks(activeProject.id));
                  if (relPath === 'IDEAS.md') setIdeas(await api.getIdeas(activeProject.id));
                  flash(`Applied edit to ${relPath}`);
                }}
              />
            )}
            </ErrorBoundary>
          </main>
        </div>
      )}

      {toast && <div className="toast-float">{toast}</div>}

      {showSettings && (
        <UnifiedSettingsModal
          initialTab={settingsTab}
          theme={theme}
          customTheme={customTheme}
          typography={typography}
          auth={auth}
          onSelectTheme={setTheme}
          onChangeCustom={setCustomTheme}
          onChangeTypography={setTypography}
          onEnvUpdated={(next) => setEnvStatus(next)}
          onOpenAuth={() => setShowAuthModal(true)}
          onLogout={handleLogout}
          onClose={() => setShowSettings(false)}
        />
      )}

      {(isAuthBlocked || showAuthModal) && (
        <AuthModal
          auth={auth || { vpsMode: false, required: false, user: null, hasUsers: false }}
          blocking={isAuthBlocked}
          onAuthenticated={handleAuthenticated}
          onClose={isAuthBlocked ? undefined : () => setShowAuthModal(false)}
        />
      )}

      {showCmdK && (
        <CommandPalette
          projectId={activeProject?.id || null}
          onNavigate={(v) => setView(v)}
          onOpenFile={(relPath) => activeProject && openFile(activeProject.id, relPath, true)}
          onSelectTheme={(t) => setTheme(t)}
          onClose={() => setShowCmdK(false)}
        />
      )}

      {lightbox && (
        <LightboxModal
          images={lightbox.images}
          initialIndex={lightbox.index}
          onClose={() => setLightbox(null)}
        />
      )}
    </div>
  );
}
