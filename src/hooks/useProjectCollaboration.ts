import { useCallback, useEffect, useRef, useState } from 'react';
import type { CollabConnectionStatus, CollabSyncEvent, PresenceCursor, PresenceMember } from '../types';

export interface PresencePayload {
  view: string;
  mode: 'viewing' | 'editing';
  itemId?: string;
  itemTitle?: string;
  field?: string;
  isTyping?: boolean;
  cursor?: PresenceCursor | null;
}

export type CollabRawListener = (msg: Record<string, unknown>) => void;

interface UseProjectCollaborationOptions {
  projectId: string | null;
  onMemberJoined?: (member: PresenceMember) => void;
  onSync?: (event: CollabSyncEvent) => void;
}

export function useProjectCollaboration({
  projectId,
  onMemberJoined,
  onSync,
}: UseProjectCollaborationOptions) {
  const [status, setStatus] = useState<CollabConnectionStatus>('offline');
  const [selfClientId, setSelfClientId] = useState<string>('');
  const [members, setMembers] = useState<PresenceMember[]>([]);
  const [offlineMembers, setOfflineMembers] = useState<PresenceMember[]>([]);
  const [lastSyncedAt, setLastSyncedAt] = useState<number>(0);

  const wsRef = useRef<WebSocket | null>(null);
  const listenersRef = useRef<Set<CollabRawListener>>(new Set());
  const latestPresenceRef = useRef<PresencePayload>({
    view: 'overview',
    mode: 'viewing',
    itemId: '',
    itemTitle: '',
    field: '',
    isTyping: false,
    cursor: null,
  });
  const onMemberJoinedRef = useRef(onMemberJoined);
  onMemberJoinedRef.current = onMemberJoined;
  const onSyncRef = useRef(onSync);
  onSyncRef.current = onSync;

  const subscribe = useCallback((listener: CollabRawListener) => {
    listenersRef.current.add(listener);
    return () => {
      listenersRef.current.delete(listener);
    };
  }, []);

  const sendJson = useCallback((payload: Record<string, unknown>) => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return false;
    try {
      ws.send(JSON.stringify(payload));
      return true;
    } catch {
      return false;
    }
  }, []);

  const updatePresence = useCallback(
    (next: Partial<PresencePayload>) => {
      const merged: PresencePayload = {
        ...latestPresenceRef.current,
        ...next,
      };
      const prev = latestPresenceRef.current;
      const prevCur = prev.cursor;
      const nextCur = merged.cursor;
      const cursorSame =
        (!prevCur && !nextCur) ||
        (Boolean(prevCur && nextCur) &&
          prevCur!.start === nextCur!.start &&
          prevCur!.end === nextCur!.end &&
          prevCur!.line === nextCur!.line &&
          prevCur!.col === nextCur!.col);

      const unchanged =
        prev.view === merged.view &&
        prev.mode === merged.mode &&
        (prev.itemId || '') === (merged.itemId || '') &&
        (prev.itemTitle || '') === (merged.itemTitle || '') &&
        (prev.field || '') === (merged.field || '') &&
        Boolean(prev.isTyping) === Boolean(merged.isTyping) &&
        cursorSame;
      if (unchanged) return;
      latestPresenceRef.current = merged;
      sendJson({ type: 'presence:update', ...merged });
    },
    [sendJson]
  );

  useEffect(() => {
    if (!projectId) {
      setStatus('offline');
      setSelfClientId('');
      setMembers([]);
      setOfflineMembers([]);
      return;
    }

    let disposed = false;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let pingTimer: ReturnType<typeof setInterval> | null = null;
    let attempt = 0;

    const clearTimers = () => {
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      if (pingTimer) {
        clearInterval(pingTimer);
        pingTimer = null;
      }
    };

    const connect = () => {
      if (disposed) return;
      clearTimers();
      setStatus(attempt === 0 ? 'connecting' : 'reconnecting');

      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const url = `${proto}//${window.location.host}/ws/projects/${encodeURIComponent(projectId)}`;

      let ws: WebSocket;
      try {
        ws = new WebSocket(url);
      } catch {
        scheduleReconnect();
        return;
      }
      wsRef.current = ws;

      ws.onopen = () => {
        if (disposed) {
          ws.close();
          return;
        }
        attempt = 0;
        setStatus('connected');
        sendJson({ type: 'presence:update', ...latestPresenceRef.current });

        pingTimer = setInterval(() => {
          sendJson({ type: 'ping' });
        }, 15000);
      };

      ws.onmessage = (event) => {
        if (disposed) return;
        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(String(event.data));
        } catch {
          return;
        }
        const type = msg.type;
        if (type === 'welcome') {
          setSelfClientId(String(msg.clientId || ''));
          if (Array.isArray(msg.members)) setMembers(msg.members as PresenceMember[]);
          if (Array.isArray(msg.offlineMembers)) setOfflineMembers(msg.offlineMembers as PresenceMember[]);
          setLastSyncedAt(Date.now());
        } else if (type === 'presence:state') {
          if (Array.isArray(msg.members)) setMembers(msg.members as PresenceMember[]);
          if (Array.isArray(msg.offlineMembers)) setOfflineMembers(msg.offlineMembers as PresenceMember[]);
        } else if (type === 'presence:join') {
          const member = msg.member as PresenceMember | undefined;
          const alreadyOnline = Boolean(msg.alreadyOnline);
          if (member && !alreadyOnline) {
            onMemberJoinedRef.current?.(member);
          }
        } else if (type === 'sync') {
          setLastSyncedAt(Date.now());
          onSyncRef.current?.(msg as unknown as CollabSyncEvent);
        }

        for (const listener of listenersRef.current) {
          try {
            listener(msg);
          } catch {
            // isolate subscriber errors
          }
        }
      };

      ws.onerror = () => {
        // onclose will trigger reconnect
      };

      ws.onclose = () => {
        clearTimers();
        if (wsRef.current === ws) wsRef.current = null;
        if (disposed) return;
        scheduleReconnect();
      };
    };

    const scheduleReconnect = () => {
      if (disposed) return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        setStatus('offline');
      } else {
        setStatus('reconnecting');
      }
      const delay = Math.min(15000, 1000 * Math.pow(2, Math.min(attempt, 4)));
      attempt += 1;
      reconnectTimer = setTimeout(connect, delay);
    };

    const handleOnline = () => {
      if (disposed) return;
      if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) {
        attempt = 0;
        connect();
      }
    };

    const handleOffline = () => {
      if (disposed) return;
      setStatus('reconnecting');
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    connect();

    return () => {
      disposed = true;
      clearTimers();
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      const ws = wsRef.current;
      wsRef.current = null;
      if (ws) {
        try {
          ws.close();
        } catch {
          // ignore
        }
      }
    };
  }, [projectId, sendJson]);

  return {
    status,
    selfClientId,
    members,
    offlineMembers,
    lastSyncedAt,
    updatePresence,
    sendJson,
    subscribe,
  };
}
