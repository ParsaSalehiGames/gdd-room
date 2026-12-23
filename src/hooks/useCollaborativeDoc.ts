import { useCallback, useEffect, useRef, useState } from 'react';
import * as Y from 'yjs';
import type { CollabConnectionStatus, PresenceMember } from '../types';
import type { CollabRawListener } from './useProjectCollaboration';

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function base64ToUint8(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

interface UseCollaborativeDocOptions {
  projectId: string | null;
  filePath: string;
  wsStatus: CollabConnectionStatus;
  canWrite: boolean;
  sendJson: (payload: Record<string, unknown>) => boolean;
  subscribe: (listener: CollabRawListener) => () => void;
  onRemoteContent: (nextContent: string, revision?: string) => void;
  onDocSaved?: (info: { revision: string; savedAt: number; byUser: string }) => void;
  onPeerJoined?: (member: PresenceMember) => void;
}

export function useCollaborativeDoc({
  projectId,
  filePath,
  wsStatus,
  canWrite,
  sendJson,
  subscribe,
  onRemoteContent,
  onDocSaved,
  onPeerJoined,
}: UseCollaborativeDocOptions) {
  const [ready, setReady] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<number>(0);
  const [lastSyncedBy, setLastSyncedBy] = useState<string>('');

  const ydocRef = useRef<Y.Doc | null>(null);
  const ytextRef = useRef<Y.Text | null>(null);
  const activePathRef = useRef<string>('');
  const readyRef = useRef(false);

  const onRemoteContentRef = useRef(onRemoteContent);
  onRemoteContentRef.current = onRemoteContent;
  const onDocSavedRef = useRef(onDocSaved);
  onDocSavedRef.current = onDocSaved;
  const onPeerJoinedRef = useRef(onPeerJoined);
  onPeerJoinedRef.current = onPeerJoined;

  useEffect(() => {
    readyRef.current = false;
    setReady(false);

    if (!projectId || !filePath || wsStatus !== 'connected') {
      if (ydocRef.current) {
        ydocRef.current.destroy();
        ydocRef.current = null;
        ytextRef.current = null;
      }
      activePathRef.current = '';
      return;
    }

    const ydoc = new Y.Doc();
    const ytext = ydoc.getText('content');
    ydocRef.current = ydoc;
    ytextRef.current = ytext;
    activePathRef.current = filePath;

    const onLocalUpdate = (update: Uint8Array, origin: unknown) => {
      if (origin !== 'local') return;
      if (!canWrite) return;
      sendJson({
        type: 'doc:update',
        path: filePath,
        update: uint8ToBase64(update),
      });
    };
    ydoc.on('update', onLocalUpdate);

    const unsubscribe = subscribe((msg) => {
      if (msg.path !== filePath) return;

      if (msg.type === 'doc:init' && typeof msg.update === 'string') {
        try {
          Y.applyUpdate(ydoc, base64ToUint8(msg.update), 'remote');
          readyRef.current = true;
          setReady(true);
          setLastSyncedAt(Number(msg.savedAt) || Date.now());
          onRemoteContentRef.current(ytext.toString(), typeof msg.revision === 'string' ? msg.revision : undefined);
        } catch {
          // ignore malformed init
        }
        return;
      }

      if (msg.type === 'doc:update' && typeof msg.update === 'string') {
        try {
          Y.applyUpdate(ydoc, base64ToUint8(msg.update), 'remote');
          setLastSyncedAt(Date.now());
          if (typeof msg.byUser === 'string') setLastSyncedBy(msg.byUser);
          onRemoteContentRef.current(ytext.toString());
        } catch {
          // ignore malformed delta
        }
        return;
      }

      if (msg.type === 'doc:saved') {
        const rev = typeof msg.revision === 'string' ? msg.revision : '';
        const savedAt = Number(msg.savedAt) || Date.now();
        const byUser = typeof msg.byUser === 'string' ? msg.byUser : '';
        setLastSyncedAt(savedAt);
        if (byUser) setLastSyncedBy(byUser);
        onDocSavedRef.current?.({ revision: rev, savedAt, byUser });
        return;
      }

      if (msg.type === 'doc:peer-joined' && msg.member) {
        onPeerJoinedRef.current?.(msg.member as PresenceMember);
      }
    });

    sendJson({ type: 'doc:join', path: filePath });

    return () => {
      unsubscribe();
      ydoc.off('update', onLocalUpdate);
      sendJson({ type: 'doc:leave', path: filePath });
      ydoc.destroy();
      if (ydocRef.current === ydoc) {
        ydocRef.current = null;
        ytextRef.current = null;
      }
      readyRef.current = false;
      activePathRef.current = '';
    };
  }, [projectId, filePath, wsStatus, canWrite, sendJson, subscribe]);

  const applyLocalText = useCallback(
    (nextText: string): boolean => {
      const ydoc = ydocRef.current;
      const ytext = ytextRef.current;
      if (!ydoc || !ytext || !readyRef.current || !canWrite) return false;

      const prevText = ytext.toString();
      if (prevText === nextText) return true;

      let prefix = 0;
      const minLen = Math.min(prevText.length, nextText.length);
      while (prefix < minLen && prevText.charCodeAt(prefix) === nextText.charCodeAt(prefix)) {
        prefix += 1;
      }
      let suffix = 0;
      while (
        suffix < minLen - prefix &&
        prevText.charCodeAt(prevText.length - 1 - suffix) === nextText.charCodeAt(nextText.length - 1 - suffix)
      ) {
        suffix += 1;
      }
      const deleteLen = prevText.length - prefix - suffix;
      const insertStr = nextText.slice(prefix, nextText.length - suffix);

      ydoc.transact(() => {
        if (deleteLen > 0) ytext.delete(prefix, deleteLen);
        if (insertStr.length > 0) ytext.insert(prefix, insertStr);
      }, 'local');

      return true;
    },
    [canWrite]
  );

  const flushSave = useCallback(() => {
    if (!activePathRef.current || !readyRef.current || !canWrite) return false;
    return sendJson({ type: 'doc:flush', path: activePathRef.current });
  }, [canWrite, sendJson]);

  return {
    ready,
    lastSyncedAt,
    lastSyncedBy,
    applyLocalText,
    flushSave,
  };
}
