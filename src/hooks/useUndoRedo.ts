import { useCallback, useEffect, useRef, useState } from 'react';

export interface UndoEntry {
  label: string;
  coalesceKey?: string;
  timestamp: number;
  undo: () => Promise<void>;
  redo: () => Promise<void>;
}

export interface UndoRedoController {
  getStacks: () => { undoStack: UndoEntry[]; redoStack: UndoEntry[]; busy: boolean };
  pushUndo: (entry: Omit<UndoEntry, 'timestamp'>) => void;
  performUndo: () => Promise<boolean>;
  performRedo: () => Promise<boolean>;
  clearHistory: () => void;
}

/**
 * Pure undo/redo stack controller with atomic error recovery and concurrency protection.
 * Entries are only moved between stacks AFTER the async undo/redo promise resolves.
 */
export function createUndoRedoController(opts: {
  onNotify: (msg: string) => void;
  onChange?: (undoStack: UndoEntry[], redoStack: UndoEntry[]) => void;
}): UndoRedoController {
  let undoStack: UndoEntry[] = [];
  let redoStack: UndoEntry[] = [];
  let busy = false;

  const emit = () => {
    opts.onChange?.([...undoStack], [...redoStack]);
  };

  const pushUndo = (entry: Omit<UndoEntry, 'timestamp'>) => {
    const now = Date.now();
    const last = undoStack[undoStack.length - 1];
    if (
      entry.coalesceKey &&
      last &&
      last.coalesceKey === entry.coalesceKey &&
      now - last.timestamp < 900
    ) {
      undoStack = [...undoStack.slice(0, -1), { ...last, redo: entry.redo, timestamp: now }];
    } else {
      undoStack = [...undoStack.slice(-49), { ...entry, timestamp: now }];
    }
    redoStack = [];
    emit();
  };

  const performUndo = async (): Promise<boolean> => {
    if (busy || undoStack.length === 0) return false;
    const entry = undoStack[undoStack.length - 1];
    busy = true;
    try {
      await entry.undo();
      // Only mutate stacks after the async undo succeeds
      const idx = undoStack.lastIndexOf(entry);
      if (idx !== -1) {
        undoStack = [...undoStack.slice(0, idx), ...undoStack.slice(idx + 1)];
      }
      redoStack = [...redoStack, entry];
      emit();
      opts.onNotify(`Undo: ${entry.label}`);
      return true;
    } catch (err) {
      const msg = (err as Error)?.message || 'Operation failed';
      opts.onNotify(`Undo failed (${entry.label}): ${msg}`);
      return false;
    } finally {
      busy = false;
    }
  };

  const performRedo = async (): Promise<boolean> => {
    if (busy || redoStack.length === 0) return false;
    const entry = redoStack[redoStack.length - 1];
    busy = true;
    try {
      await entry.redo();
      // Only mutate stacks after the async redo succeeds
      const idx = redoStack.lastIndexOf(entry);
      if (idx !== -1) {
        redoStack = [...redoStack.slice(0, idx), ...redoStack.slice(idx + 1)];
      }
      undoStack = [...undoStack, entry];
      emit();
      opts.onNotify(`Redo: ${entry.label}`);
      return true;
    } catch (err) {
      const msg = (err as Error)?.message || 'Operation failed';
      opts.onNotify(`Redo failed (${entry.label}): ${msg}`);
      return false;
    } finally {
      busy = false;
    }
  };

  const clearHistory = () => {
    undoStack = [];
    redoStack = [];
    emit();
  };

  return {
    getStacks: () => ({ undoStack: [...undoStack], redoStack: [...redoStack], busy }),
    pushUndo,
    performUndo,
    performRedo,
    clearHistory,
  };
}

export function useUndoRedo(onNotify: (msg: string) => void) {
  const [undoStack, setUndoStack] = useState<UndoEntry[]>([]);
  const [redoStack, setRedoStack] = useState<UndoEntry[]>([]);

  const onNotifyRef = useRef(onNotify);
  onNotifyRef.current = onNotify;

  const controllerRef = useRef<UndoRedoController | null>(null);
  if (!controllerRef.current) {
    controllerRef.current = createUndoRedoController({
      onNotify: (msg) => onNotifyRef.current(msg),
      onChange: (nextUndo, nextRedo) => {
        setUndoStack(nextUndo);
        setRedoStack(nextRedo);
      },
    });
  }

  const pushUndo = useCallback(
    (entry: Omit<UndoEntry, 'timestamp'>) => controllerRef.current!.pushUndo(entry),
    []
  );
  const performUndo = useCallback(() => controllerRef.current!.performUndo(), []);
  const performRedo = useCallback(() => controllerRef.current!.performRedo(), []);
  const clearHistory = useCallback(() => controllerRef.current!.clearHistory(), []);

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
            !['checkbox', 'radio', 'button', 'submit', 'file'].includes(
              (el as HTMLInputElement).type
            )) ||
          el.isContentEditable);
      if (isTextInput) return;

      if (key === 'z' && !e.shiftKey) {
        if (controllerRef.current!.getStacks().undoStack.length > 0) {
          e.preventDefault();
          void performUndo();
        }
      } else if ((key === 'z' && e.shiftKey) || key === 'y') {
        if (controllerRef.current!.getStacks().redoStack.length > 0) {
          e.preventDefault();
          void performRedo();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [performUndo, performRedo]);

  return {
    undoStack,
    redoStack,
    pushUndo,
    performUndo,
    performRedo,
    clearHistory,
  };
}
