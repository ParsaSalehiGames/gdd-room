import React, { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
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
  Menu,
  X,
  AlertTriangle,
  RefreshCw,
  Server,
} from 'lucide-react';
import { api } from './api';
import { ErrorBoundary } from './components/ErrorBoundary';
import {
  DocumentConflictModal,
  UnsavedChangesModal,
} from './components/DocumentConflictModal';
import { useThemeTypography } from './hooks/useThemeTypography';
import { useUndoRedo } from './hooks/useUndoRedo';
import { useBalanceQueue } from './hooks/useBalanceQueue';
import { useDocumentManager } from './hooks/useDocumentManager';
import { useProjectCollaboration } from './hooks/useProjectCollaboration';
import { useCollaborativeDoc } from './hooks/useCollaborativeDoc';
import { PresenceBar } from './components/PresenceBar';
import type {
  AudioAsset,
  AuthState,
  AuthUser,
  BalanceData,
  BoardData,
  BoardItem,
  BoardLink,
  CollabSyncEvent,
  ConceptArtAsset,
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
} from './types';
import { ProjectsDashboard } from './components/ProjectsDashboard';
import { ProjectOverview } from './components/ProjectOverview';
import { UnifiedSettingsModal, type SettingsTab } from './components/UnifiedSettingsModal';
import { AuthModal } from './components/AuthModal';
import { CommandPalette } from './components/CommandPalette';
import { LightboxModal, type LightboxImage } from './components/LightboxModal';

const FileTree = lazy(() => import('./components/FileTree').then((m) => ({ default: m.FileTree })));
const GddWorkspace = lazy(() =>
  import('./components/GddWorkspace').then((m) => ({ default: m.GddWorkspace }))
);
const KanbanBoard = lazy(() =>
  import('./components/KanbanBoard').then((m) => ({ default: m.KanbanBoard }))
);
const IdeasVault = lazy(() =>
  import('./components/IdeasVault').then((m) => ({ default: m.IdeasVault }))
);
const GitPanel = lazy(() => import('./components/GitPanel').then((m) => ({ default: m.GitPanel })));
const AiHub = lazy(() => import('./components/AiHub').then((m) => ({ default: m.AiHub })));
const ConceptArtStudio = lazy(() =>
  import('./components/ConceptArtStudio').then((m) => ({ default: m.ConceptArtStudio }))
);
const BalanceSheet = lazy(() =>
  import('./components/BalanceSheet').then((m) => ({ default: m.BalanceSheet }))
);
const DevlogTimeline = lazy(() =>
  import('./components/DevlogTimeline').then((m) => ({ default: m.DevlogTimeline }))
);
const SfxBrowser = lazy(() =>
  import('./components/SfxBrowser').then((m) => ({ default: m.SfxBrowser }))
);
const DialogueEditor = lazy(() =>
  import('./components/DialogueEditor').then((m) => ({ default: m.DialogueEditor }))
);
const LevelBoard = lazy(() =>
  import('./components/LevelBoard').then((m) => ({ default: m.LevelBoard }))
);
const BalanceSimulator = lazy(() =>
  import('./components/BalanceSimulator').then((m) => ({ default: m.BalanceSimulator }))
);
const PlaytestTracker = lazy(() =>
  import('./components/PlaytestTracker').then((m) => ({ default: m.PlaytestTracker }))
);

type NavGroupKey = 'create' | 'design' | 'produce' | 'validate' | 'ai';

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

const DEFAULT_META_STATE: ProjectMeta = {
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
};

const DEFAULT_GIT_STATE: GitSummary = {
  isRepo: false,
  branch: '',
  remote: '',
  dirtyCount: 0,
  ahead: 0,
  behind: 0,
  changes: [],
  branches: [],
};

export default function App() {
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [activeProject, setActiveProject] = useState<ProjectSummary | null>(null);
  const [view, setView] = useState<WorkspaceView>('overview');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('appearance');
  const [showAuthModal, setShowAuthModal] = useState(false);
  const [auth, setAuth] = useState<AuthState | null>(null);
  const [showCmdK, setShowCmdK] = useState(false);
  const [workspaceLoading, setWorkspaceLoading] = useState(false);
  const [workspaceErrors, setWorkspaceErrors] = useState<string[]>([]);
  const workspaceLoadIdRef = useRef(0);
  const activeProjectIdRef = useRef<string | null>(null);
  activeProjectIdRef.current = activeProject?.id || null;

  const [collapsedGroups, setCollapsedGroups] = useState<Record<NavGroupKey, boolean>>(() => {
    try {
      const raw = localStorage.getItem('studiolite.sidebarGroups.v2');
      if (raw) return JSON.parse(raw) as Record<NavGroupKey, boolean>;
    } catch {
      // ignore
    }
    return { create: false, design: false, produce: false, validate: false, ai: false };
  });

  const toggleGroup = (key: NavGroupKey) => {
    setCollapsedGroups((prev) => {
      const next = { ...prev, [key]: !prev[key] };
      try {
        localStorage.setItem('studiolite.sidebarGroups.v2', JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  };

  const openSettings = (tab: SettingsTab = 'appearance') => {
    setSettingsTab(tab);
    setShowSettings(true);
    setSidebarOpen(false);
  };
  const [lightbox, setLightbox] = useState<{ images: LightboxImage[]; index: number } | null>(null);
  const [audioPreviewPath, setAudioPreviewPath] = useState('');
  const { theme, setTheme, customTheme, setCustomTheme, typography, setTypography } =
    useThemeTypography();
  const [envStatus, setEnvStatus] = useState<EnvStatus | null>(null);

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

  const [meta, setMeta] = useState<ProjectMeta>(DEFAULT_META_STATE);
  const [stateSnippet, setStateSnippet] = useState('');
  const [tree, setTree] = useState<FileNode[]>([]);
  const [board, setBoard] = useState<TaskBoard>({ columns: [] });
  const [ideas, setIdeas] = useState<IdeaItem[]>([]);
  const [assets, setAssets] = useState<ConceptArtAsset[]>([]);
  const [balance, setBalance] = useState<BalanceData>({ tables: [] });
  const [devlog, setDevlog] = useState<DevlogEntry[]>([]);
  const [sfxFiles, setSfxFiles] = useState<AudioAsset[]>([]);
  const [dialogue, setDialogue] = useState<DialogueData>({ graphs: [] });
  const [levelBoard, setLevelBoard] = useState<BoardData>({ items: [], links: [] });
  const [playtest, setPlaytest] = useState<PlaytestData>({
    totalSeconds: 0,
    builds: [],
    bugs: [],
    checklist: [],
  });
  const lastMtimesRef = useRef<Record<string, number>>({});
  const [git, setGit] = useState<GitSummary>(DEFAULT_GIT_STATE);
  const [toast, setToast] = useState('');
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const flash = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => {
      setToast((cur) => (cur === msg ? '' : cur));
    }, 2800);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  const { undoStack, redoStack, pushUndo, performUndo, performRedo, clearHistory } =
    useUndoRedo(flash);

  const jumpToDocs = useCallback(() => {
    setView('docs');
    setSidebarOpen(false);
  }, []);

  const docManager = useDocumentManager({
    projectId: activeProject?.id || null,
    onTreeUpdated: setTree,
    onGitUpdated: setGit,
    onBoardUpdated: setBoard,
    onIdeasUpdated: setIdeas,
    onStateSnippetUpdated: setStateSnippet,
    onJumpToDocs: jumpToDocs,
    onNotify: flash,
    pushUndo,
  });

  const balanceQueue = useBalanceQueue({
    projectId: activeProject?.id || null,
    onError: flash,
  });

  // Protect against accidental browser/tab close with unsaved GDD or Balance edits
  useEffect(() => {
    const hasUnsaved = docManager.isDirty || balanceQueue.hasPending;
    if (!hasUnsaved) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [docManager.isDirty, balanceQueue.hasPending]);

  const navigateView = useCallback((next: WorkspaceView) => {
    setView(next);
    setSidebarOpen(false);
  }, []);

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

  const openFile = docManager.openFile;

  const loadWorkspace = useCallback(
    async (project: ProjectSummary) => {
      const loadId = ++workspaceLoadIdRef.current;
      await balanceQueue.flush();
      balanceQueue.reset();
      docManager.resetDocument();
      setActiveProject(project);
      activeProjectIdRef.current = project.id;
      setView('overview');
      setSidebarOpen(false);
      clearHistory();
      lastMtimesRef.current = {};
      setWorkspaceLoading(true);
      setWorkspaceErrors([]);

      const loaders: Array<{ label: string; promise: Promise<unknown> }> = [
        { label: 'File Tree', promise: api.getFileTree(project.id) },
        { label: 'Kanban Tasks', promise: api.getTasks(project.id) },
        { label: 'Ideas Vault', promise: api.getIdeas(project.id) },
        { label: 'Git Status', promise: api.getGit(project.id) },
        { label: 'Concept Art', promise: api.listAssets(project.id) },
        { label: 'Project Meta', promise: api.getMeta(project.id) },
        { label: 'Balance Sheet', promise: api.getBalance(project.id) },
        { label: 'Devlog', promise: api.getDevlog(project.id) },
        { label: 'SFX Bank', promise: api.listSfx(project.id) },
        { label: 'Dialogue Graph', promise: api.getDialogue(project.id) },
        { label: 'Level Board', promise: api.getBoard(project.id) },
        { label: 'Playtest Tracker', promise: api.getPlaytest(project.id) },
      ];

      const settled = await Promise.allSettled(loaders.map((l) => l.promise));
      if (loadId !== workspaceLoadIdRef.current || activeProjectIdRef.current !== project.id) {
        return; // Prevent stale async responses from overwriting a newer project
      }

      const failedLabels: string[] = [];
      const pick = <T,>(idx: number, fallback: T): T => {
        const res = settled[idx];
        if (res.status === 'fulfilled') return res.value as T;
        failedLabels.push(`${loaders[idx].label}: ${(res.reason as Error)?.message || 'Failed to load'}`);
        return fallback;
      };

      const nextTree = pick<FileNode[]>(0, []);
      const nextBoard = pick<TaskBoard>(1, { columns: [] });
      const nextIdeas = pick<IdeaItem[]>(2, []);
      const nextGit = pick<GitSummary>(3, DEFAULT_GIT_STATE);
      const nextAssets = pick<ConceptArtAsset[]>(4, []);
      const nextMeta = pick<ProjectMeta>(5, DEFAULT_META_STATE);
      const nextBalance = pick<BalanceData>(6, { tables: [] });
      const nextDevlog = pick<DevlogEntry[]>(7, []);
      const nextSfx = pick<AudioAsset[]>(8, []);
      const nextDialogue = pick<DialogueData>(9, { graphs: [] });
      const nextLevelBoard = pick<BoardData>(10, { items: [], links: [] });
      const nextPlaytest = pick<PlaytestData>(11, {
        totalSeconds: 0,
        builds: [],
        bugs: [],
        checklist: [],
      });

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
      setWorkspaceErrors(failedLabels);
      setWorkspaceLoading(false);

      api
        .readFile(project.id, 'PROJECT_STATE.md')
        .then((r) => {
          if (loadId === workspaceLoadIdRef.current && activeProjectIdRef.current === project.id) {
            setStateSnippet(r.content.slice(0, 420));
          }
        })
        .catch(() => {
          if (loadId === workspaceLoadIdRef.current && activeProjectIdRef.current === project.id) {
            setStateSnippet('');
          }
        });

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
        await docManager.openFile(project.id, defaultDoc, false, { bypassGuard: true });
      }
    },
    [balanceQueue, docManager, clearHistory]
  );

  const activeFile = docManager.activeFile;
  const isDirty = docManager.isDirty;

  // Compute current user's role in active project
  const activeProjectRole: 'owner' | 'editor' | 'viewer' | 'none' = (() => {
    if (!activeProject) return 'none';
    if (!auth?.vpsMode) return 'owner';
    const user = auth?.user || null;
    if (!user) return 'none';
    if (user.role === 'admin' || !activeProject.ownerId || activeProject.ownerId === user.id) return 'owner';
    const m = (activeProject.members || []).find((x) => x.userId === user.id);
    if (m) return m.role;
    return activeProject.visibility === 'team' ? 'editor' : 'none';
  })();
  const canWriteActiveProject = activeProjectRole === 'owner' || activeProjectRole === 'editor';
  const canManageActiveProject = activeProjectRole === 'owner';

  const handleCollabSync = useCallback(
    (event: CollabSyncEvent) => {
      if (!activeProjectIdRef.current || event.projectId !== activeProjectIdRef.current) return;
      if (event.resource === 'board') {
        const payload = event.payload as
          | { item?: BoardItem; itemId?: string; link?: BoardLink; linkId?: string; board?: BoardData }
          | undefined;
        if (event.action === 'board:replace' && payload?.board) {
          setLevelBoard(payload.board);
          return;
        }
        if (event.action === 'item:create' && payload?.item) {
          const created = payload.item;
          setLevelBoard((prev) => ({
            ...prev,
            items: prev.items.some((i) => i.id === created.id)
              ? prev.items.map((i) => (i.id === created.id ? created : i))
              : [...prev.items, created],
          }));
          return;
        }
        if ((event.action === 'item:update' || event.action === 'comment:add' || event.action === 'comment:delete') && payload?.item) {
          const updated = payload.item;
          setLevelBoard((prev) => ({
            ...prev,
            items: prev.items.some((i) => i.id === updated.id)
              ? prev.items.map((i) => (i.id === updated.id ? updated : i))
              : [...prev.items, updated],
          }));
          return;
        }
        if (event.action === 'item:delete' && payload?.itemId) {
          const delId = payload.itemId;
          setLevelBoard((prev) => ({
            items: prev.items.filter((i) => i.id !== delId),
            links: prev.links.filter((l) => l.from !== delId && l.to !== delId),
          }));
          return;
        }
        if (event.action === 'link:create' && payload?.link) {
          const createdLink = payload.link;
          setLevelBoard((prev) => ({
            ...prev,
            links: prev.links.some((l) => l.id === createdLink.id) ? prev.links : [...prev.links, createdLink],
          }));
          return;
        }
        if (event.action === 'link:delete' && payload?.linkId) {
          const delLinkId = payload.linkId;
          setLevelBoard((prev) => ({
            ...prev,
            links: prev.links.filter((l) => l.id !== delLinkId),
          }));
          return;
        }
      }
    },
    []
  );

  const collab = useProjectCollaboration({
    projectId: activeProject?.id || null,
    onMemberJoined: (member) => {
      if (member.userId !== auth?.user?.id) {
        flash(`${member.displayName} joined the project`);
      }
    },
    onSync: handleCollabSync,
  });

  const collabDoc = useCollaborativeDoc({
    projectId: activeProject?.id || null,
    filePath: view === 'docs' ? activeFile : '',
    wsStatus: collab.status,
    canWrite: canWriteActiveProject,
    sendJson: collab.sendJson,
    subscribe: collab.subscribe,
    onRemoteContent: (nextContent, revision) => {
      docManager.syncFromCollab(nextContent, revision);
    },
    onDocSaved: ({ revision, savedAt }) => {
      docManager.markSavedFromCollab(revision, savedAt);
    },
    onPeerJoined: (member) => {
      if (member.userId !== auth?.user?.id) {
        flash(`${member.displayName} opened ${activeFile.split('/').pop() || activeFile}`);
      }
    },
  });

  const handleBoardPresenceChange = useCallback(
    (info: { itemId: string; itemTitle: string; mode: 'viewing' | 'editing'; field?: string; isTyping?: boolean }) => {
      collab.updatePresence({
        view: 'board',
        mode: info.mode,
        itemId: info.itemId,
        itemTitle: info.itemTitle,
        field: info.field || '',
        isTyping: Boolean(info.isTyping),
        cursor: null,
      });
    },
    [collab.updatePresence]
  );

  const sendBoardPreview = useCallback(
    (itemId: string, patch: { x?: number; y?: number; w?: number; h?: number }) => {
      collab.sendJson({ type: 'board:preview', itemId, ...patch });
    },
    [collab.sendJson]
  );

  // Keep presence view/item/mode synced with workspace navigation
  useEffect(() => {
    if (!activeProject) return;
    if (view === 'docs') {
      collab.updatePresence({
        view: 'docs',
        mode: isDirty ? 'editing' : 'viewing',
        itemId: activeFile || '',
        itemTitle: activeFile ? activeFile.split('/').pop() || activeFile : '',
        field: isDirty ? 'editor' : '',
      });
    } else if (view !== 'board') {
      collab.updatePresence({
        view,
        mode: view === 'balance' && balanceQueue.hasPending ? 'editing' : 'viewing',
        itemId: '',
        itemTitle: '',
        field: '',
        isTyping: false,
        cursor: null,
      });
    } else {
      collab.updatePresence({
        view: 'board',
        mode: 'viewing',
        itemId: '',
        itemTitle: '',
        field: '',
        isTyping: false,
        cursor: null,
      });
    }
  }, [activeProject, view, activeFile, isDirty, balanceQueue.hasPending, collab.updatePresence]);

  // Live disk sync for Antigravity / external edits
  useEffect(() => {
    if (!activeProject) return;
    const pid = activeProject.id;
    let cancelled = false;
    const poll = async () => {
      try {
        const { mtimes } = await api.getSyncState(pid, activeFile || undefined);
        if (cancelled || activeProjectIdRef.current !== pid) return;
        const prev = lastMtimesRef.current;
        const hasPrev = Object.keys(prev).length > 0;
        let changed = false;
        for (const [k, v] of Object.entries(mtimes)) {
          if (hasPrev && prev[k] !== undefined && prev[k] !== v) {
            changed = true;
            if (k === 'TASK_BOARD.md') setBoard(await api.getTasks(pid));
            if (k === 'IDEAS.md') setIdeas(await api.getIdeas(pid));
            if (k === 'PROJECT_STATE.md') {
              api
                .readFile(pid, 'PROJECT_STATE.md')
                .then((r) => {
                  if (!cancelled && activeProjectIdRef.current === pid) {
                    setStateSnippet(r.content.slice(0, 420));
                  }
                })
                .catch(() => {});
            }
            if (k === activeFile) {
              await docManager.handleExternalFileChange(pid);
            }
          }
        }
        lastMtimesRef.current = mtimes;
        if (changed && !cancelled && activeProjectIdRef.current === pid) {
          setTree(await api.getFileTree(pid));
          setGit(await api.getGit(pid));
          flash('Synced external disk changes');
        }
      } catch {
        // ignore transient poll errors
      }
    };
    void poll();
    const timer = setInterval(poll, 3000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [activeProject, activeFile, docManager, flash]);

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
      if (activeProjectIdRef.current !== pid) return;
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
            if (!balanceQueue.hasPending) {
              setBalance(await api.getBalance(pid));
            }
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
            if (activeFile) {
              await docManager.handleExternalFileChange(pid);
            }
            api
              .readFile(pid, 'PROJECT_STATE.md')
              .then((r) => {
                if (activeProjectIdRef.current === pid) setStateSnippet(r.content.slice(0, 420));
              })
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
            if (activeProjectIdRef.current !== pid) return;
            setTree(nextTree);
            setBoard(nextBoard);
            setIdeas(nextIdeas);
            setMeta(nextMeta);
            setGit(nextGit);
            if (activeFile) {
              await docManager.handleExternalFileChange(pid);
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
          void handleSync(data.resource, data.byUser);
        }
      } catch {
        // ignore keepalive / non-JSON frames
      }
    };

    return () => {
      es?.close();
    };
  }, [activeProject, activeFile, auth?.user?.username, balanceQueue.hasPending, docManager, flash]);

  const handleSaveFile = useCallback(async () => {
    await docManager.performSave();
  }, [docManager]);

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

  const applyBalanceDirect = useCallback(
    async (projectId: string, next: BalanceData, immediate = true) => {
      if (activeProjectIdRef.current === projectId) {
        setBalance(next);
      }
      await balanceQueue.enqueue(next, immediate);
    },
    [balanceQueue]
  );

  const handleSaveBalance = async (next: BalanceData, opts?: { immediate?: boolean }) => {
    if (!activeProject) return;
    const prevSnapshot = structuredClone(balance);
    const nextSnapshot = structuredClone(next);
    const pid = activeProject.id;
    const immediate = opts?.immediate ?? false;
    setBalance(nextSnapshot);
    pushUndo({
      label: 'Balance Sheet',
      coalesceKey: immediate ? undefined : 'balance',
      undo: () => applyBalanceDirect(pid, prevSnapshot, true),
      redo: () => applyBalanceDirect(pid, nextSnapshot, true),
    });
    await balanceQueue.enqueue(nextSnapshot, immediate);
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
  const isDesktopWebView = Boolean(
    typeof window !== 'undefined' &&
      (window as unknown as { chrome?: { webview?: { postMessage: (msg: unknown) => void } } }).chrome?.webview
  );
  const openDesktopServerSwitcher = () => {
    const w = window as unknown as { chrome?: { webview?: { postMessage: (msg: unknown) => void } } };
    w.chrome?.webview?.postMessage({ action: 'openServerSwitcher' });
  };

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
              {isDesktopWebView && (
                <button
                  className="btn sm"
                  onClick={openDesktopServerSwitcher}
                  title="Switch between Local Studio and Remote Team VPS"
                >
                  <Server size={14} /> {auth?.vpsMode ? 'Switch Server' : 'Connect VPS'}
                </button>
              )}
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
          <div className="mobile-topbar">
            <button
              type="button"
              className="btn sm"
              aria-label="Toggle studio navigation"
              onClick={() => setSidebarOpen((v) => !v)}
            >
              {sidebarOpen ? <X size={15} /> : <Menu size={15} />} Menu
            </button>
            <strong
              style={{
                fontSize: 13.5,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {activeProject.name}
            </strong>
            <button
              type="button"
              className="btn ghost sm"
              aria-label="Quick search"
              onClick={() => setShowCmdK(true)}
            >
              <Search size={14} />
            </button>
          </div>

          {sidebarOpen && (
            <div
              className="sidebar-backdrop"
              aria-hidden="true"
              onClick={() => setSidebarOpen(false)}
            />
          )}

          {/* Categorized Studio Sidebar */}
          <aside className={`studio-sidebar ${sidebarOpen ? 'open' : ''}`} aria-label="Workspace navigation">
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
                type="button"
                className="nav-item"
                style={{ marginBottom: 8, background: 'var(--bg-surface)', border: '1px solid var(--border)' }}
                onClick={() => {
                  setShowCmdK(true);
                  setSidebarOpen(false);
                }}
              >
                <span className="nav-item-left">
                  <Search size={14} /> Quick Search
                </span>
                <span className="nav-count">Ctrl+K</span>
              </button>

              <button
                type="button"
                className={`nav-item ${view === 'overview' ? 'active' : ''}`}
                onClick={() => navigateView('overview')}
              >
                <span className="nav-item-left">
                  <LayoutDashboard size={15} /> Overview
                </span>
              </button>

              <button
                type="button"
                className="nav-section-label nav-section-toggle"
                aria-expanded={!collapsedGroups.create}
                onClick={() => toggleGroup('create')}
              >
                <span>CREATE</span>
                {collapsedGroups.create ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
              </button>
              {!collapsedGroups.create && (
                <>
                  <button
                    type="button"
                    className={`nav-item ${view === 'docs' ? 'active' : ''}`}
                    onClick={() => navigateView('docs')}
                  >
                    <span className="nav-item-left">
                      <FileText size={15} /> GDD &amp; Docs
                    </span>
                    {isDirty && <span className="badge amber" style={{ fontSize: 10, padding: '1px 5px' }}>●</span>}
                  </button>
                  <button
                    type="button"
                    className={`nav-item ${view === 'ideas' ? 'active' : ''}`}
                    onClick={() => navigateView('ideas')}
                  >
                    <span className="nav-item-left">
                      <Lightbulb size={15} /> Ideas Vault
                    </span>
                    <span className="nav-count">{ideas.length}</span>
                  </button>
                  <button
                    type="button"
                    className={`nav-item ${view === 'art' ? 'active' : ''}`}
                    onClick={() => navigateView('art')}
                  >
                    <span className="nav-item-left">
                      <ImagePlus size={15} /> Concept Art
                    </span>
                    <span className="nav-count">{assets.length}</span>
                  </button>
                  <button
                    type="button"
                    className={`nav-item ${view === 'sfx' ? 'active' : ''}`}
                    onClick={() => navigateView('sfx')}
                  >
                    <span className="nav-item-left">
                      <Volume2 size={15} /> SFX Bank
                    </span>
                    <span className="nav-count">{sfxFiles.length}</span>
                  </button>
                </>
              )}

              <button
                type="button"
                className="nav-section-label nav-section-toggle"
                aria-expanded={!collapsedGroups.design}
                onClick={() => toggleGroup('design')}
              >
                <span>DESIGN</span>
                {collapsedGroups.design ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
              </button>
              {!collapsedGroups.design && (
                <>
                  <button
                    type="button"
                    className={`nav-item ${view === 'dialogue' ? 'active' : ''}`}
                    onClick={() => navigateView('dialogue')}
                  >
                    <span className="nav-item-left">
                      <GitFork size={15} /> Dialogue Graph
                    </span>
                    <span className="nav-count">{dialogue.graphs.length}</span>
                  </button>
                  <button
                    type="button"
                    className={`nav-item ${view === 'board' ? 'active' : ''}`}
                    onClick={() => navigateView('board')}
                  >
                    <span className="nav-item-left">
                      <Map size={15} /> Level Board
                    </span>
                    <span className="nav-count">{levelBoard.items.length}</span>
                  </button>
                  <button
                    type="button"
                    className={`nav-item ${view === 'balance' ? 'active' : ''}`}
                    onClick={() => navigateView('balance')}
                  >
                    <span className="nav-item-left">
                      <Table2 size={15} /> Balance Sheet
                    </span>
                    <span className="nav-count">{balance.tables.length}</span>
                  </button>
                  <button
                    type="button"
                    className={`nav-item ${view === 'simulator' ? 'active' : ''}`}
                    onClick={() => navigateView('simulator')}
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
                aria-expanded={!collapsedGroups.produce}
                onClick={() => toggleGroup('produce')}
              >
                <span>PRODUCE</span>
                {collapsedGroups.produce ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
              </button>
              {!collapsedGroups.produce && (
                <>
                  <button
                    type="button"
                    className={`nav-item ${view === 'kanban' ? 'active' : ''}`}
                    onClick={() => navigateView('kanban')}
                  >
                    <span className="nav-item-left">
                      <Kanban size={15} /> Kanban Board
                    </span>
                    <span className="nav-count">{totalTasks}</span>
                  </button>
                  <button
                    type="button"
                    className={`nav-item ${view === 'devlog' ? 'active' : ''}`}
                    onClick={() => navigateView('devlog')}
                  >
                    <span className="nav-item-left">
                      <BookOpen size={15} /> Devlog
                    </span>
                    <span className="nav-count">{devlog.length}</span>
                  </button>
                  <button
                    type="button"
                    className={`nav-item ${view === 'files' ? 'active' : ''}`}
                    onClick={() => navigateView('files')}
                  >
                    <span className="nav-item-left">
                      <FolderTree size={15} /> Project Files
                    </span>
                  </button>
                  <button
                    type="button"
                    className={`nav-item ${view === 'git' ? 'active' : ''}`}
                    onClick={() => navigateView('git')}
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
                aria-expanded={!collapsedGroups.validate}
                onClick={() => toggleGroup('validate')}
              >
                <span>VALIDATE</span>
                {collapsedGroups.validate ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
              </button>
              {!collapsedGroups.validate && (
                <button
                  type="button"
                  className={`nav-item ${view === 'playtest' ? 'active' : ''}`}
                  onClick={() => navigateView('playtest')}
                >
                  <span className="nav-item-left">
                    <Bug size={15} /> Playtest &amp; Timer
                  </span>
                  <span className="nav-count">{playtest.bugs.filter((b) => b.status === 'Open').length}</span>
                </button>
              )}

              <button
                type="button"
                className="nav-section-label nav-section-toggle"
                aria-expanded={!collapsedGroups.ai}
                onClick={() => toggleGroup('ai')}
              >
                <span>AI STUDIO</span>
                {collapsedGroups.ai ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
              </button>
              {!collapsedGroups.ai && (
                <>
                  <button
                    type="button"
                    className={`nav-item ${view === 'ai' ? 'active' : ''}`}
                    onClick={() => navigateView('ai')}
                  >
                    <span className="nav-item-left">
                      <Sparkles size={15} /> AI Chat
                    </span>
                  </button>
                  {!auth?.vpsMode && (
                    <button
                      type="button"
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
                          void api.openWebApp('gemini');
                        }
                      }}
                    >
                      <span className="nav-item-left">
                        <PanelRightOpen size={15} /> Gemini Web Panel
                      </span>
                    </button>
                  )}
                </>
              )}
            </div>

            <div className="sidebar-footer">
              <div style={{ display: 'flex', gap: 6, marginBottom: 4 }}>
                <button
                  type="button"
                  className="btn sm"
                  style={{ flex: 1 }}
                  disabled={undoStack.length === 0}
                  onClick={() => void performUndo()}
                  title={
                    undoStack.length > 0
                      ? `Undo: ${undoStack[undoStack.length - 1].label} (Ctrl+Z)`
                      : 'Undo (Ctrl+Z)'
                  }
                >
                  <Undo2 size={13} /> Undo {undoStack.length > 0 ? `(${undoStack.length})` : ''}
                </button>
                <button
                  type="button"
                  className="btn sm"
                  style={{ flex: 1 }}
                  disabled={redoStack.length === 0}
                  onClick={() => void performRedo()}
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
                type="button"
                className="nav-item"
                onClick={() => {
                  docManager.guardUnsaved('All Games', () => {
                    void balanceQueue.flush().finally(() => {
                      docManager.resetDocument();
                      setActiveProject(null);
                      void loadProjects();
                    });
                  });
                }}
              >
                <span className="nav-item-left">
                  <ArrowLeft size={14} /> All Games
                </span>
                <span className="nav-count">{projects.length}</span>
              </button>
              {isDesktopWebView && (
                <button type="button" className="nav-item" onClick={openDesktopServerSwitcher}>
                  <span className="nav-item-left">
                    <Server size={14} /> {auth?.vpsMode ? 'Switch Server' : 'Connect VPS'}
                  </span>
                  <span className="nav-count">{auth?.vpsMode ? 'VPS' : 'Local'}</span>
                </button>
              )}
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
            <PresenceBar
              status={collab.status}
              selfClientId={collab.selfClientId}
              members={collab.members}
              offlineMembers={collab.offlineMembers}
              currentView={view}
              activeItemTitle={view === 'docs' && activeFile ? activeFile.split('/').pop() || activeFile : undefined}
            />
            {workspaceLoading && (
              <div className="workspace-loading-bar" role="status">
                <span>Loading workspace data for <strong>{activeProject.name}</strong>...</span>
              </div>
            )}
            {workspaceErrors.length > 0 && (
              <div className="workspace-error-bar" role="alert">
                <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <AlertTriangle size={14} style={{ color: 'var(--red)', flexShrink: 0 }} />
                  Failed to load {workspaceErrors.length} module{workspaceErrors.length > 1 ? 's' : ''}:{' '}
                  {workspaceErrors.slice(0, 2).join(' · ')}
                </span>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button
                    type="button"
                    className="btn sm"
                    onClick={() => void loadWorkspace(activeProject)}
                  >
                    <RefreshCw size={12} /> Retry
                  </button>
                  <button
                    type="button"
                    className="btn ghost sm"
                    onClick={() => setWorkspaceErrors([])}
                  >
                    Dismiss
                  </button>
                </div>
              </div>
            )}
            <ErrorBoundary resetKey={`${activeProject.id}:${view}`}>
              <Suspense
                fallback={
                  <div className="page-wrap" style={{ color: 'var(--text-muted)', fontSize: 13 }}>
                    Loading module...
                  </div>
                }
              >
            {view === 'overview' && (
              <ProjectOverview
                project={activeProject}
                meta={meta}
                projectStateSnippet={stateSnippet}
                board={board}
                ideas={ideas}
                assets={assets}
                git={git}
                onNavigate={(v) => navigateView(v)}
                onQuickGit={quickGit}
                onCoverUploaded={handleSetCover}
                onNotify={flash}
              />
            )}

            {view === 'docs' && (
              <GddWorkspace
                filePath={docManager.activeFile}
                content={docManager.fileContent}
                dirty={docManager.isDirty}
                saveStatus={docManager.saveStatus}
                saveError={docManager.saveError}
                readError={docManager.readError}
                externalChangePending={Boolean(docManager.externalNotice)}
                savedAt={docManager.savedAt}
                autosaveDelayMs={docManager.autosaveDelayMs}
                tree={tree}
                canWrite={canWriteActiveProject}
                collabLive={collabDoc.ready && collab.status === 'connected'}
                collabLastSyncedBy={collabDoc.lastSyncedBy}
                collaborators={collab.members.filter(
                  (m) => m.view === 'docs' && m.itemId === docManager.activeFile && m.clientId !== collab.selfClientId
                )}
                onCursorChange={(cursor, isTyping) => {
                  collab.updatePresence({
                    view: 'docs',
                    mode: canWriteActiveProject && (isTyping || docManager.isDirty) ? 'editing' : 'viewing',
                    itemId: docManager.activeFile || '',
                    itemTitle: docManager.activeFile ? docManager.activeFile.split('/').pop() || docManager.activeFile : '',
                    field: isTyping ? 'editor' : '',
                    isTyping,
                    cursor,
                  });
                }}
                onChange={(next) => {
                  if (collabDoc.ready) {
                    collabDoc.applyLocalText(next);
                  }
                  docManager.handleContentChange(next);
                }}
                onSave={() => {
                  if (collabDoc.ready && collabDoc.flushSave()) return;
                  void handleSaveFile();
                }}
                onQuickOpen={(p) => void openFile(activeProject.id, p, true)}
                onAutosaveDelayChange={docManager.setAutosaveDelayMs}
                onReviewExternalConflict={docManager.openExternalConflictDiff}
                onRetryRead={(p) => void openFile(activeProject.id, p, true, { bypassGuard: true })}
                onCreateMissingFile={(p) => void docManager.createMissingFile(p)}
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
                tree={tree}
                taskBoard={board}
                currentUser={auth?.user || null}
                canWrite={canWriteActiveProject}
                canManage={canManageActiveProject}
                presenceMembers={collab.members}
                selfClientId={collab.selfClientId}
                onPresenceChange={handleBoardPresenceChange}
                sendBoardPreview={sendBoardPreview}
                subscribeCollab={collab.subscribe}
                onSave={handleSaveLevelBoard}
                onBoardChange={setLevelBoard}
                onOpenDoc={(relPath) => void openFile(activeProject.id, relPath, true)}
                onNotify={flash}
              />
            )}

            {view === 'balance' && (
              <BalanceSheet
                data={balance}
                saveStatus={balanceQueue.status}
                saveError={balanceQueue.errorMessage}
                lastSavedAt={balanceQueue.lastSavedAt}
                onSave={handleSaveBalance}
                onFlush={balanceQueue.flush}
                onRetrySave={balanceQueue.retry}
              />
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
                vpsMode={Boolean(auth?.vpsMode)}
                onOpenSettings={() => openSettings('ai')}
                onFileApplied={async (relPath) => {
                  const [nextTree, nextGit] = await Promise.all([
                    api.getFileTree(activeProject.id),
                    api.getGit(activeProject.id),
                  ]);
                  setTree(nextTree);
                  setGit(nextGit);
                  if (relPath === activeFile) {
                    await openFile(activeProject.id, relPath, false, { bypassGuard: true });
                  }
                  if (relPath === 'TASK_BOARD.md') setBoard(await api.getTasks(activeProject.id));
                  if (relPath === 'IDEAS.md') setIdeas(await api.getIdeas(activeProject.id));
                  flash(`Applied edit to ${relPath}`);
                }}
              />
            )}
              </Suspense>
            </ErrorBoundary>
          </main>
        </div>
      )}

      <UnsavedChangesModal prompt={docManager.unsavedPrompt} />
      <DocumentConflictModal conflict={docManager.conflictState} />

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
