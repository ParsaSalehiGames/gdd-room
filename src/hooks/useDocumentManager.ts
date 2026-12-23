import { useCallback, useEffect, useRef, useState } from 'react';
import { api, type ApiError } from '../api';
import type {
  DocumentConflictState,
  UnsavedGuardPrompt,
} from '../components/DocumentConflictModal';
import type { FileNode, GitSummary, IdeaItem, TaskBoard } from '../types';

export type DocSaveStatus = 'idle' | 'unsaved' | 'saving' | 'saved' | 'error';

const AUTOSAVE_STORAGE_KEY = 'gddroom.autosaveDelayMs';

export function loadAutosaveDelay(): number {
  try {
    const raw = localStorage.getItem(AUTOSAVE_STORAGE_KEY);
    if (raw !== null) {
      const n = Number(raw);
      if (Number.isFinite(n) && n >= 0 && n <= 30000) return n;
    }
  } catch {
    // ignore
  }
  return 2000; // Default 2s debounced autosave
}

export interface UndoEntryInput {
  label: string;
  coalesceKey?: string;
  undo: () => Promise<void>;
  redo: () => Promise<void>;
}

interface UseDocumentManagerOptions {
  projectId: string | null;
  onTreeUpdated: (tree: FileNode[]) => void;
  onGitUpdated: (git: GitSummary) => void;
  onBoardUpdated: (board: TaskBoard) => void;
  onIdeasUpdated: (ideas: IdeaItem[]) => void;
  onStateSnippetUpdated: (snippet: string) => void;
  onJumpToDocs: () => void;
  onNotify: (msg: string) => void;
  pushUndo: (entry: UndoEntryInput) => void;
}

export function useDocumentManager({
  projectId,
  onTreeUpdated,
  onGitUpdated,
  onBoardUpdated,
  onIdeasUpdated,
  onStateSnippetUpdated,
  onJumpToDocs,
  onNotify,
  pushUndo,
}: UseDocumentManagerOptions) {
  const [activeFile, setActiveFile] = useState('');
  const [fileContent, setFileContent] = useState('');
  const [savedContent, setSavedContent] = useState('');
  const [fileRevision, setFileRevision] = useState('');
  const [saveStatus, setSaveStatus] = useState<DocSaveStatus>('idle');
  const [saveError, setSaveError] = useState('');
  const [readError, setReadError] = useState<{ path: string; message: string; isNotFound: boolean } | null>(null);
  const [savedAt, setSavedAt] = useState('');
  const [autosaveDelayMs, setAutosaveDelayMsState] = useState<number>(loadAutosaveDelay);

  const [unsavedPrompt, setUnsavedPrompt] = useState<UnsavedGuardPrompt | null>(null);
  const [conflictState, setConflictState] = useState<DocumentConflictState | null>(null);
  const [externalNotice, setExternalNotice] = useState<{
    filePath: string;
    diskContent: string;
    diskRevision: string;
  } | null>(null);

  const isDirty = Boolean(activeFile) && fileContent !== savedContent;
  const savingRef = useRef(false);
  const openRequestIdRef = useRef(0);
  const projectIdRef = useRef(projectId);
  projectIdRef.current = projectId;

  const setAutosaveDelayMs = useCallback((ms: number) => {
    const safe = Math.max(0, Math.min(30000, Math.round(ms)));
    setAutosaveDelayMsState(safe);
    try {
      localStorage.setItem(AUTOSAVE_STORAGE_KEY, String(safe));
    } catch {
      // ignore
    }
  }, []);

  const resetDocument = useCallback(() => {
    openRequestIdRef.current += 1;
    setActiveFile('');
    setFileContent('');
    setSavedContent('');
    setFileRevision('');
    setSaveStatus('idle');
    setSaveError('');
    setReadError(null);
    setSavedAt('');
    setUnsavedPrompt(null);
    setConflictState(null);
    setExternalNotice(null);
  }, []);

  const handleContentChange = useCallback(
    (next: string) => {
      setFileContent(next);
      setSaveError('');
      setSaveStatus(next === savedContent ? 'saved' : 'unsaved');
    },
    [savedContent]
  );

  const performSave = useCallback(
    async (opts?: { forceOverwrite?: boolean; overrideRevision?: string }): Promise<boolean> => {
      const pid = projectIdRef.current;
      if (!pid || !activeFile) return false;
      if (savingRef.current) return false;
      savingRef.current = true;
      setSaveStatus('saving');
      setSaveError('');

      const relPath = activeFile;
      const prevContent = savedContent;
      const nextContent = fileContent;
      const revToSend = opts?.forceOverwrite
        ? undefined
        : opts?.overrideRevision || fileRevision || undefined;

      let saved: { path: string; saved: boolean; revision?: string };
      try {
        saved = await api.writeFile(pid, relPath, nextContent, revToSend);
      } catch (err) {
        const apiErr = err as ApiError;
        if (
          apiErr.status === 409 &&
          typeof apiErr.data?.currentRevision === 'string' &&
          typeof apiErr.data?.currentContent === 'string'
        ) {
          const diskContent = apiErr.data.currentContent;
          const diskRevision = apiErr.data.currentRevision;
          setSaveStatus('error');
          setSaveError('Revision conflict — file changed on disk');
          setConflictState({
            filePath: relPath,
            reason: 'save-conflict',
            localContent: nextContent,
            diskContent,
            diskRevision,
            onUseDisk: () => {
              setFileContent(diskContent);
              setSavedContent(diskContent);
              setFileRevision(diskRevision);
              setSaveStatus('saved');
              setSaveError('');
              setConflictState(null);
              setExternalNotice(null);
              onNotify('Loaded latest version from disk');
            },
            onOverwriteWithLocal: async () => {
              setConflictState(null);
              await performSave({ forceOverwrite: true });
            },
            onCancel: () => {
              setConflictState(null);
            },
          });
          savingRef.current = false;
          return false;
        }
        const msg = apiErr.message || 'Failed to save file';
        setSaveStatus('error');
        setSaveError(msg);
        onNotify(msg);
        savingRef.current = false;
        return false;
      }

      try {
        if (projectIdRef.current !== pid) return false;
        // Document write succeeded — commit saved state & revision before secondary refreshes
        setSavedContent(nextContent);
        setFileRevision(saved.revision || '');
        setSaveStatus('saved');
        setSaveError('');
        setExternalNotice(null);
        setConflictState(null);
        setSavedAt(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));

        if (relPath === 'PROJECT_STATE.md') {
          onStateSnippetUpdated(nextContent.slice(0, 420));
        }

        if (prevContent !== nextContent) {
          pushUndo({
            label: `Save ${relPath}`,
            undo: async () => {
              const r = await api.writeFile(pid, relPath, prevContent);
              setFileContent(prevContent);
              setSavedContent(prevContent);
              setFileRevision(r.revision || '');
              setSaveStatus('saved');
              api.getGit(pid).then(onGitUpdated).catch(() => {});
            },
            redo: async () => {
              const r = await api.writeFile(pid, relPath, nextContent);
              setFileContent(nextContent);
              setSavedContent(nextContent);
              setFileRevision(r.revision || '');
              setSaveStatus('saved');
              api.getGit(pid).then(onGitUpdated).catch(() => {});
            },
          });
        }

        // Secondary metadata refreshes are isolated so failures never corrupt save status
        const refreshJobs: Array<Promise<void>> = [
          api.getFileTree(pid).then((nextTree) => {
            if (projectIdRef.current === pid) onTreeUpdated(nextTree);
          }),
          api.getGit(pid).then((nextGit) => {
            if (projectIdRef.current === pid) onGitUpdated(nextGit);
          }),
        ];
        if (relPath === 'TASK_BOARD.md') {
          refreshJobs.push(
            api.getTasks(pid).then((nextBoard) => {
              if (projectIdRef.current === pid) onBoardUpdated(nextBoard);
            })
          );
        }
        if (relPath === 'IDEAS.md') {
          refreshJobs.push(
            api.getIdeas(pid).then((nextIdeas) => {
              if (projectIdRef.current === pid) onIdeasUpdated(nextIdeas);
            })
          );
        }
        await Promise.allSettled(refreshJobs);
        return true;
      } finally {
        savingRef.current = false;
      }
    },
    [
      activeFile,
      fileContent,
      savedContent,
      fileRevision,
      onTreeUpdated,
      onGitUpdated,
      onBoardUpdated,
      onIdeasUpdated,
      onStateSnippetUpdated,
      onNotify,
      pushUndo,
    ]
  );

  const openFileUnsafe = useCallback(
    async (targetProjectId: string, relPath: string, jumpToDocs = true) => {
      const reqId = ++openRequestIdRef.current;
      setReadError(null);
      setExternalNotice(null);
      setConflictState(null);
      try {
        const res = await api.readFile(targetProjectId, relPath);
        if (reqId !== openRequestIdRef.current || projectIdRef.current !== targetProjectId) return;
        setActiveFile(res.path);
        setFileContent(res.content);
        setSavedContent(res.content);
        setFileRevision(res.revision || '');
        setSaveStatus('idle');
        setSaveError('');
        setSavedAt('');
        if (jumpToDocs) onJumpToDocs();
      } catch (err) {
        if (reqId !== openRequestIdRef.current || projectIdRef.current !== targetProjectId) return;
        const apiErr = err as ApiError;
        const isNotFound = apiErr.status === 404;
        setReadError({
          path: relPath,
          message: apiErr.message || `Failed to open ${relPath}`,
          isNotFound,
        });
        onNotify(isNotFound ? `File not found: ${relPath}` : `Could not read ${relPath}: ${apiErr.message}`);
        if (jumpToDocs) onJumpToDocs();
      }
    },
    [onJumpToDocs, onNotify]
  );

  const createMissingFile = useCallback(
    async (relPath: string) => {
      const pid = projectIdRef.current;
      if (!pid) return;
      const starter = `# ${relPath.replace(/\.md$/i, '')}\n\n`;
      try {
        await api.writeFile(pid, relPath, starter);
        onTreeUpdated(await api.getFileTree(pid));
        await openFileUnsafe(pid, relPath, true);
      } catch (err) {
        onNotify((err as Error).message);
      }
    },
    [onTreeUpdated, openFileUnsafe, onNotify]
  );

  const guardUnsaved = useCallback(
    (targetLabel: string, proceed: () => void) => {
      if (!isDirty) {
        proceed();
        return;
      }
      setUnsavedPrompt({
        filePath: activeFile,
        targetLabel,
        onSaveAndContinue: async () => {
          setUnsavedPrompt(null);
          const ok = await performSave();
          if (ok) proceed();
        },
        onDiscardAndContinue: () => {
          setUnsavedPrompt(null);
          setFileContent(savedContent);
          setSaveStatus('idle');
          setSaveError('');
          proceed();
        },
        onCancel: () => {
          setUnsavedPrompt(null);
        },
      });
    },
    [isDirty, activeFile, savedContent, performSave]
  );

  const openFile = useCallback(
    async (
      targetProjectId: string,
      relPath: string,
      jumpToDocs = true,
      options?: { bypassGuard?: boolean }
    ) => {
      if (relPath === activeFile && !readError) {
        if (jumpToDocs) onJumpToDocs();
        return;
      }
      if (!options?.bypassGuard && isDirty) {
        guardUnsaved(relPath, () => {
          void openFileUnsafe(targetProjectId, relPath, jumpToDocs);
        });
        return;
      }
      await openFileUnsafe(targetProjectId, relPath, jumpToDocs);
    },
    [activeFile, readError, isDirty, guardUnsaved, openFileUnsafe, onJumpToDocs]
  );

  // Called by disk polling or SSE when the currently open file changed externally
  const handleExternalFileChange = useCallback(
    async (targetProjectId: string) => {
      if (!activeFile || projectIdRef.current !== targetProjectId) return;
      try {
        const disk = await api.readFile(targetProjectId, activeFile);
        if (projectIdRef.current !== targetProjectId) return;
        if (disk.revision && disk.revision === fileRevision) return;
        if (!isDirty) {
          setFileContent(disk.content);
          setSavedContent(disk.content);
          setFileRevision(disk.revision || '');
          setSaveStatus('saved');
          setExternalNotice(null);
        } else if (disk.content !== fileContent) {
          setExternalNotice({
            filePath: activeFile,
            diskContent: disk.content,
            diskRevision: disk.revision || '',
          });
        }
      } catch {
        // ignore transient read error during sync
      }
    },
    [activeFile, fileRevision, isDirty, fileContent]
  );

  const openExternalConflictDiff = useCallback(() => {
    if (!externalNotice) return;
    const { filePath, diskContent, diskRevision } = externalNotice;
    setConflictState({
      filePath,
      reason: 'external-change',
      localContent: fileContent,
      diskContent,
      diskRevision,
      onUseDisk: () => {
        setFileContent(diskContent);
        setSavedContent(diskContent);
        setFileRevision(diskRevision);
        setSaveStatus('saved');
        setSaveError('');
        setExternalNotice(null);
        setConflictState(null);
        onNotify('Loaded external version from disk');
      },
      onOverwriteWithLocal: async () => {
        setConflictState(null);
        await performSave({ forceOverwrite: true });
      },
      onCancel: () => {
        setConflictState(null);
      },
    });
  }, [externalNotice, fileContent, onNotify, performSave]);

  // Debounced autosave when dirty, autosaveDelayMs > 0, no active conflict, and not saving
  useEffect(() => {
    if (!projectId || !activeFile || !isDirty || autosaveDelayMs <= 0) return;
    if (conflictState || externalNotice || unsavedPrompt || saveStatus === 'error') return;
    const timer = setTimeout(() => {
      void performSave();
    }, autosaveDelayMs);
    return () => clearTimeout(timer);
  }, [
    projectId,
    activeFile,
    isDirty,
    fileContent,
    autosaveDelayMs,
    conflictState,
    externalNotice,
    unsavedPrompt,
    saveStatus,
    performSave,
  ]);

  const syncFromCollab = useCallback((nextContent: string, nextRevision?: string) => {
    setFileContent(nextContent);
    if (nextRevision !== undefined) {
      setSavedContent(nextContent);
      if (nextRevision) setFileRevision(nextRevision);
      setSaveStatus('saved');
      setSaveError('');
      setExternalNotice(null);
      setConflictState(null);
    }
  }, []);

  const markSavedFromCollab = useCallback((revision: string, savedAtMs: number) => {
    setFileContent((cur) => {
      setSavedContent(cur);
      return cur;
    });
    if (revision) setFileRevision(revision);
    setSaveStatus('saved');
    setSaveError('');
    setExternalNotice(null);
    setConflictState(null);
    setSavedAt(new Date(savedAtMs || Date.now()).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
  }, []);

  return {
    activeFile,
    fileContent,
    savedContent,
    fileRevision,
    isDirty,
    saveStatus,
    saveError,
    readError,
    savedAt,
    autosaveDelayMs,
    unsavedPrompt,
    conflictState,
    externalNotice,
    setAutosaveDelayMs,
    handleContentChange,
    performSave,
    openFile,
    createMissingFile,
    guardUnsaved,
    resetDocument,
    handleExternalFileChange,
    openExternalConflictDiff,
    syncFromCollab,
    markSavedFromCollab,
    dismissReadError: () => setReadError(null),
  };
}
