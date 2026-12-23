import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api';
import type { BalanceData } from '../types';

export type SaveStatus = 'idle' | 'unsaved' | 'saving' | 'saved' | 'error';

interface BalanceJob {
  projectId: string;
  data: BalanceData;
  seq: number;
}

export interface BalanceQueueControllerCallbacks {
  getProjectId: () => string | null;
  saveBalance: (projectId: string, data: BalanceData) => Promise<BalanceData>;
  debounceMs?: number;
  onStatusChange?: (status: SaveStatus, errorMessage: string) => void;
  onSaved?: (saved: BalanceData, savedAt: string) => void;
  onError?: (msg: string) => void;
}

/**
 * Pure, framework-agnostic debounced + serialized latest-write-wins queue controller.
 * - Monotonic `seq` prevents an older failed snapshot from ever overwriting a newer queued snapshot.
 * - `waiters` tracks every promise returned by debounced/immediate enqueue/flush/retry so none are ever abandoned.
 */
export function createBalanceQueueController(opts: BalanceQueueControllerCallbacks) {
  const debounceMs = opts.debounceMs ?? 450;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let inFlight: Promise<void> | null = null;
  let pending: BalanceJob | null = null;
  let failed: BalanceJob | null = null;
  let nextSeq = 0;
  let waiters: Array<() => void> = [];

  const settleWaiters = () => {
    if (waiters.length === 0) return;
    const toResolve = waiters;
    waiters = [];
    for (const resolve of toResolve) {
      resolve();
    }
  };

  const clearTimer = () => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
  };

  const runDrain = async (): Promise<void> => {
    if (inFlight) {
      await inFlight;
      if (pending && !timer) {
        return runDrain();
      }
      return;
    }

    const drainLoop = (async () => {
      while (pending) {
        const job = pending;
        pending = null;
        if (failed && failed.seq <= job.seq) {
          failed = null;
        }
        opts.onStatusChange?.('saving', '');
        try {
          const saved = await opts.saveBalance(job.projectId, job.data);
          if (failed && failed.seq <= job.seq) {
            failed = null;
          }
          if (opts.getProjectId() === job.projectId) {
            const savedAt = new Date().toLocaleTimeString([], {
              hour: '2-digit',
              minute: '2-digit',
            });
            opts.onSaved?.(saved, savedAt);
            if (!pending) {
              opts.onStatusChange?.('saved', '');
            }
          }
        } catch (err) {
          const msg = (err as Error)?.message || 'Failed to save Balance Sheet';
          // Never store an older failed snapshot if a newer snapshot was queued while in flight
          const currentPending = pending as BalanceJob | null;
          if (!currentPending || currentPending.seq < job.seq) {
            failed = job;
          } else {
            failed = null;
          }
          if (opts.getProjectId() === job.projectId) {
            opts.onStatusChange?.('error', msg);
            opts.onError?.(msg);
          }
          break;
        }
      }
    })();

    inFlight = drainLoop;
    try {
      await drainLoop;
    } finally {
      inFlight = null;
      if (!timer && !pending) {
        settleWaiters();
      } else if (!timer && pending && failed === null) {
        // Loop broke on error while a newer snapshot was already pending; do not leave waiters hanging
        settleWaiters();
      } else if (!timer) {
        settleWaiters();
      }
    }
  };

  const enqueue = (data: BalanceData, immediate = false): Promise<void> => {
    const pid = opts.getProjectId();
    if (!pid) return Promise.resolve();

    nextSeq += 1;
    pending = { projectId: pid, data: structuredClone(data), seq: nextSeq };
    // A newer snapshot supersedes any older failed snapshot
    if (failed && failed.seq < nextSeq) {
      failed = null;
    }

    clearTimer();

    if (immediate) {
      return new Promise<void>((resolve) => {
        waiters.push(resolve);
        void runDrain();
      });
    }

    opts.onStatusChange?.('unsaved', '');
    return new Promise<void>((resolve) => {
      waiters.push(resolve);
      timer = setTimeout(() => {
        timer = null;
        void runDrain();
      }, debounceMs);
    });
  };

  const flush = async (): Promise<void> => {
    clearTimer();
    if (pending || inFlight) {
      await runDrain();
    } else {
      settleWaiters();
    }
  };

  const retry = async (): Promise<void> => {
    clearTimer();
    // Always preserve a newer queued snapshot over an older failed snapshot
    if (pending && failed && pending.seq >= failed.seq) {
      failed = null;
    } else if (failed && (!pending || failed.seq > pending.seq)) {
      pending = failed;
      failed = null;
    }
    if (pending || inFlight) {
      await runDrain();
    } else {
      settleWaiters();
    }
  };

  const reset = () => {
    clearTimer();
    pending = null;
    failed = null;
    opts.onStatusChange?.('idle', '');
    settleWaiters();
  };

  const dispose = () => {
    clearTimer();
    if (pending) {
      void runDrain();
    } else {
      settleWaiters();
    }
  };

  return {
    enqueue,
    flush,
    retry,
    reset,
    dispose,
    _debugState: () => ({
      pendingSeq: pending?.seq ?? null,
      failedSeq: failed?.seq ?? null,
      waiterCount: waiters.length,
    }),
  };
}

interface UseBalanceQueueOptions {
  projectId: string | null;
  debounceMs?: number;
  onSynced?: (saved: BalanceData) => void;
  onError?: (msg: string) => void;
}

/**
 * Debounced, serialized, latest-write-wins persistence queue for BALANCE.json.
 * Guarantees at most one HTTP PUT in flight at a time and no out-of-order overwrites.
 */
export function useBalanceQueue({
  projectId,
  debounceMs = 450,
  onSynced,
  onError,
}: UseBalanceQueueOptions) {
  const [status, setStatus] = useState<SaveStatus>('idle');
  const [errorMessage, setErrorMessage] = useState('');
  const [lastSavedAt, setLastSavedAt] = useState('');

  const projectIdRef = useRef<string | null>(projectId);
  projectIdRef.current = projectId;
  const onSyncedRef = useRef(onSynced);
  onSyncedRef.current = onSynced;
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  const controllerRef = useRef<ReturnType<typeof createBalanceQueueController> | null>(null);
  if (!controllerRef.current) {
    controllerRef.current = createBalanceQueueController({
      getProjectId: () => projectIdRef.current,
      saveBalance: (pid, data) => api.saveBalance(pid, data),
      debounceMs,
      onStatusChange: (nextStatus, nextErr) => {
        setStatus(nextStatus);
        setErrorMessage(nextErr);
      },
      onSaved: (saved, savedAt) => {
        setLastSavedAt(savedAt);
        onSyncedRef.current?.(saved);
      },
      onError: (msg) => onErrorRef.current?.(msg),
    });
  }

  const enqueue = useCallback(
    (data: BalanceData, immediate = false) => controllerRef.current!.enqueue(data, immediate),
    []
  );

  const flush = useCallback(() => controllerRef.current!.flush(), []);
  const retry = useCallback(() => controllerRef.current!.retry(), []);
  const reset = useCallback(() => {
    controllerRef.current!.reset();
    setLastSavedAt('');
  }, []);

  useEffect(() => {
    const ctrl = controllerRef.current!;
    return () => {
      ctrl.dispose();
    };
  }, []);

  const hasPending = status === 'unsaved' || status === 'saving' || status === 'error';

  return {
    status,
    errorMessage,
    lastSavedAt,
    hasPending,
    enqueue,
    flush,
    retry,
    reset,
  };
}
