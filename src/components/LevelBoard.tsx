import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Map as MapIcon,
  Square,
  StickyNote,
  ImagePlus,
  Link2,
  Trash2,
  ZoomIn,
  ZoomOut,
  X,
  Volume2,
  Play,
  Pin,
  PinOff,
  MessageSquare,
  Send,
  LayoutGrid,
  FileText,
  Kanban,
  Filter,
  Check,
  Loader2,
  AlertTriangle,
  Search,
  Lock,
} from 'lucide-react';
import { api } from '../api';
import type {
  AudioAsset,
  AuthUser,
  BoardData,
  BoardItem,
  ConceptArtAsset,
  FileNode,
  PresenceMember,
  TaskBoard,
} from '../types';

interface Props {
  projectId: string;
  data: BoardData;
  assets: ConceptArtAsset[];
  sfxFiles: AudioAsset[];
  tree?: FileNode[];
  taskBoard?: TaskBoard;
  currentUser?: AuthUser | null;
  canWrite?: boolean;
  canManage?: boolean;
  presenceMembers?: PresenceMember[];
  selfClientId?: string;
  onPresenceChange?: (info: {
    itemId: string;
    itemTitle: string;
    mode: 'viewing' | 'editing';
    field?: string;
    isTyping?: boolean;
  }) => void;
  sendBoardPreview?: (itemId: string, patch: { x?: number; y?: number; w?: number; h?: number }) => void;
  subscribeCollab?: (listener: (msg: Record<string, unknown>) => void) => () => void;
  onSave: (next: BoardData) => Promise<void>;
  onBoardChange?: (next: BoardData) => void;
  onOpenDoc?: (relPath: string) => void;
  onNotify?: (msg: string) => void;
}

const COLORS = [
  '#f59e0b', // Amber (default note)
  '#e86f3a', // Terracotta
  '#10b981', // Emerald
  '#6366f1', // Indigo
  '#ec4899', // Pink
  '#0ea5e9', // Sky
  '#8b5cf6', // Violet
  '#64748b', // Slate
];

function collectDocFiles(nodes: FileNode[], prefix = ''): string[] {
  const out: string[] = [];
  for (const n of nodes) {
    if (n.name.startsWith('.')) continue;
    const full = prefix ? `${prefix}/${n.name}` : n.name;
    if (n.type === 'dir' && n.children) {
      out.push(...collectDocFiles(n.children, full));
    } else if (n.type === 'file' && /\.(md|txt)$/i.test(n.name)) {
      out.push(full);
    }
  }
  return out.sort((a, b) => a.localeCompare(b));
}

function formatShortTime(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const diffMs = Date.now() - d.getTime();
  if (diffMs < 60_000) return 'just now';
  if (diffMs < 3_600_000) return `${Math.floor(diffMs / 60_000)}m ago`;
  if (diffMs < 86_400_000) return `${Math.floor(diffMs / 3_600_000)}h ago`;
  return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

type SaveState = 'idle' | 'saving' | 'saved' | 'error';

export function LevelBoard({
  projectId,
  data,
  assets,
  sfxFiles,
  tree = [],
  taskBoard,
  currentUser = null,
  canWrite = true,
  canManage = false,
  presenceMembers = [],
  selfClientId = '',
  onPresenceChange,
  sendBoardPreview,
  subscribeCollab,
  onSave,
  onBoardChange,
  onOpenDoc,
  onNotify,
}: Props) {
  const [selectedId, setSelectedId] = useState<string>('');
  const [linkSourceId, setLinkSourceId] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [showArtPicker, setShowArtPicker] = useState(false);
  const [showSfxPicker, setShowSfxPicker] = useState(false);
  const [showFilters, setShowFilters] = useState(false);
  const [playingAudioId, setPlayingAudioId] = useState<string>('');
  const [saveState, setSaveState] = useState<SaveState>('idle');
  const [commentDraft, setCommentDraft] = useState('');
  const [commentSubmitting, setCommentSubmitting] = useState(false);

  // Filters
  const [filterType, setFilterType] = useState<'all' | BoardItem['type']>('all');
  const [filterColor, setFilterColor] = useState<string>('');
  const [filterAuthor, setFilterAuthor] = useState<string>('');
  const [filterPinnedOnly, setFilterPinnedOnly] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  // Local optimistic state for smooth drag/resize/typing without overwriting other items
  const [localItems, setLocalItems] = useState<BoardItem[]>(data.items);
  const [localLinks, setLocalLinks] = useState(data.links);
  const pendingPatchTimersRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const pendingPatchPayloadRef = useRef<Record<string, Partial<BoardItem>>>({});
  const localItemsRef = useRef<BoardItem[]>(localItems);
  localItemsRef.current = localItems;

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const canvasRef = useRef<HTMLDivElement | null>(null);
  const lastPreviewSentRef = useRef<number>(0);
  const typingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dragRef = useRef<{
    id: string;
    offsetX: number;
    offsetY: number;
    startX: number;
    startY: number;
    moved: boolean;
  } | null>(null);
  const resizeRef = useRef<{
    id: string;
    startClientX: number;
    startClientY: number;
    startW: number;
    startH: number;
    moved: boolean;
  } | null>(null);

  // Sync inbound server board changes while preserving any item actively being edited/dragged
  useEffect(() => {
    const activeIds = new Set(Object.keys(pendingPatchPayloadRef.current));
    if (dragRef.current) activeIds.add(dragRef.current.id);
    if (resizeRef.current) activeIds.add(resizeRef.current.id);

    if (activeIds.size === 0) {
      setLocalItems(data.items);
    } else {
      setLocalItems((prev) => {
        const prevMap = new Map(prev.map((i) => [i.id, i]));
        return data.items.map((srv) => (activeIds.has(srv.id) && prevMap.has(srv.id) ? prevMap.get(srv.id)! : srv));
      });
    }
    setLocalLinks(data.links);
  }, [data]);

  useEffect(() => {
    return () => {
      for (const t of Object.values(pendingPatchTimersRef.current)) {
        clearTimeout(t);
      }
      if (typingTimerRef.current) clearTimeout(typingTimerRef.current);
      audioRef.current?.pause();
    };
  }, []);

  // Apply real-time ephemeral drag/resize previews from collaborators
  useEffect(() => {
    if (!subscribeCollab) return;
    return subscribeCollab((msg) => {
      if (msg.type !== 'board:preview') return;
      const itemId = typeof msg.itemId === 'string' ? msg.itemId : '';
      const patch = msg.patch as { x?: number; y?: number; w?: number; h?: number } | undefined;
      if (!itemId || !patch) return;
      if (dragRef.current?.id === itemId || resizeRef.current?.id === itemId) return;
      setLocalItems((prev) => prev.map((it) => (it.id === itemId ? { ...it, ...patch } : it)));
    });
  }, [subscribeCollab]);

  const remoteBoardPeers = useMemo(
    () =>
      presenceMembers.filter(
        (m) => m.view === 'board' && m.clientId !== selfClientId
      ),
    [presenceMembers, selfClientId]
  );

  const peersByItemId = useMemo(() => {
    const map = new Map<string, PresenceMember[]>();
    for (const peer of remoteBoardPeers) {
      if (!peer.itemId) continue;
      const list = map.get(peer.itemId) || [];
      list.push(peer);
      map.set(peer.itemId, list);
    }
    return map;
  }, [remoteBoardPeers]);

  const selectedRef = useRef<BoardItem | null>(null);

  const reportFieldActivity = useCallback(
    (item: BoardItem | null, field: string, isTyping: boolean) => {
      if (!onPresenceChange) return;
      if (!item) {
        onPresenceChange({ itemId: '', itemTitle: '', mode: 'viewing', field: '', isTyping: false });
        return;
      }
      onPresenceChange({
        itemId: item.id,
        itemTitle: item.title || item.type,
        mode: canWrite && (isTyping || Boolean(field)) ? 'editing' : 'viewing',
        field,
        isTyping: canWrite && isTyping,
      });
      if (typingTimerRef.current) clearTimeout(typingTimerRef.current);
      if (isTyping) {
        typingTimerRef.current = setTimeout(() => {
          onPresenceChange({
            itemId: item.id,
            itemTitle: item.title || item.type,
            mode: canWrite ? 'editing' : 'viewing',
            field,
            isTyping: false,
          });
        }, 1800);
      }
    },
    [canWrite, onPresenceChange]
  );

  const syncUp = useCallback(
    (nextBoard: BoardData) => {
      setLocalItems(nextBoard.items);
      setLocalLinks(nextBoard.links);
      onBoardChange?.(nextBoard);
    },
    [onBoardChange]
  );

  const commitItemPatch = useCallback(
    async (itemId: string, patch: Partial<BoardItem>) => {
      if (!canWrite) return;
      setSaveState('saving');
      try {
        const res = await api.updateBoardItem(projectId, itemId, patch);
        // Merge server response for this item while keeping other local optimistic states
        setLocalItems((prev) =>
          prev.map((it) => (it.id === itemId ? { ...it, ...res.item, ...pendingPatchPayloadRef.current[itemId] } : it))
        );
        onBoardChange?.(res.board);
        setSaveState('saved');
      } catch (err) {
        setSaveState('error');
        onNotify?.((err as Error).message || 'Failed to save board item');
      }
    },
    [canWrite, projectId, onBoardChange, onNotify]
  );

  const scheduleItemPatch = useCallback(
    (itemId: string, patch: Partial<BoardItem>, immediate = false) => {
      if (!canWrite) return;
      setLocalItems((prev) => prev.map((i) => (i.id === itemId ? { ...i, ...patch } : i)));
      pendingPatchPayloadRef.current[itemId] = {
        ...(pendingPatchPayloadRef.current[itemId] || {}),
        ...patch,
      };
      if (pendingPatchTimersRef.current[itemId]) {
        clearTimeout(pendingPatchTimersRef.current[itemId]);
        delete pendingPatchTimersRef.current[itemId];
      }
      const flush = () => {
        const payload = pendingPatchPayloadRef.current[itemId];
        delete pendingPatchPayloadRef.current[itemId];
        delete pendingPatchTimersRef.current[itemId];
        if (payload && Object.keys(payload).length > 0) {
          void commitItemPatch(itemId, payload);
        }
      };
      if (immediate) {
        flush();
      } else {
        setSaveState('saving');
        pendingPatchTimersRef.current[itemId] = setTimeout(flush, 420);
      }
    },
    [canWrite, commitItemPatch]
  );

  const toggleAudio = (itemId: string, relPath: string) => {
    if (playingAudioId === itemId && audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
      setPlayingAudioId('');
      return;
    }
    audioRef.current?.pause();
    const audio = new Audio(`/api/projects/${projectId}/asset-file?path=${encodeURIComponent(relPath)}`);
    audio.onended = () => setPlayingAudioId((cur) => (cur === itemId ? '' : cur));
    audio.play().catch(() => {});
    audioRef.current = audio;
    setPlayingAudioId(itemId);
  };

  const docPaths = useMemo(() => collectDocFiles(tree), [tree]);
  const allTasks = useMemo(() => {
    const out: Array<{ id: string; title: string; column: string }> = [];
    for (const col of taskBoard?.columns || []) {
      for (const item of col.items || []) {
        out.push({ id: item.id, title: item.title, column: col.name });
      }
    }
    return out;
  }, [taskBoard]);

  const authors = useMemo(() => {
    const set = new Set<string>();
    for (const it of localItems) {
      if (it.authorName) set.add(it.authorName);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [localItems]);

  const activeFilterCount =
    (filterType !== 'all' ? 1 : 0) +
    (filterColor ? 1 : 0) +
    (filterAuthor ? 1 : 0) +
    (filterPinnedOnly ? 1 : 0) +
    (searchQuery.trim() ? 1 : 0);

  const visibleItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return localItems.filter((it) => {
      if (filterType !== 'all' && it.type !== filterType) return false;
      if (filterColor && it.color.toLowerCase() !== filterColor.toLowerCase()) return false;
      if (filterAuthor && (it.authorName || '') !== filterAuthor) return false;
      if (filterPinnedOnly && !it.pinned) return false;
      if (q) {
        const inTitle = (it.title || '').toLowerCase().includes(q);
        const inText = (it.text || '').toLowerCase().includes(q);
        const inAuthor = (it.authorName || '').toLowerCase().includes(q);
        const inComments = (it.comments || []).some((c) => c.text.toLowerCase().includes(q));
        if (!inTitle && !inText && !inAuthor && !inComments) return false;
      }
      return true;
    });
  }, [localItems, filterType, filterColor, filterAuthor, filterPinnedOnly, searchQuery]);

  const visibleIdSet = useMemo(() => new Set(visibleItems.map((i) => i.id)), [visibleItems]);
  const selected = localItems.find((i) => i.id === selectedId) || null;
  selectedRef.current = selected;

  useEffect(() => {
    if (!onPresenceChange) return;
    if (!selectedId) {
      onPresenceChange({ itemId: '', itemTitle: '', mode: 'viewing', field: '', isTyping: false });
      return;
    }
    const cur = localItemsRef.current.find((i) => i.id === selectedId);
    if (cur) {
      onPresenceChange({
        itemId: cur.id,
        itemTitle: cur.title || cur.type,
        mode: canWrite ? 'editing' : 'viewing',
        field: '',
        isTyping: false,
      });
    }
  }, [selectedId, canWrite, onPresenceChange]);

  const addItem = async (type: BoardItem['type'], mediaPath?: string) => {
    if (!canWrite) return;
    const idx = localItems.length;
    const payload: Partial<BoardItem> = {
      type,
      x: 70 + (idx % 4) * 260,
      y: 70 + Math.floor(idx / 4) * 195,
      w: type === 'image' ? 240 : type === 'sfx' ? 220 : 240,
      h: type === 'image' ? 180 : type === 'sfx' ? 104 : 155,
      title:
        type === 'room'
          ? `Room ${idx + 1}`
          : type === 'note'
          ? 'Board Note'
          : mediaPath?.split('/').pop() || (type === 'sfx' ? 'SFX Cue' : 'Image'),
      text: type === 'room' ? 'Objectives, enemies, exits...' : type === 'sfx' ? mediaPath || '' : '',
      color: type === 'room' ? '#10b981' : type === 'sfx' ? '#6366f1' : '#f59e0b',
      imagePath: type === 'image' ? mediaPath : undefined,
      audioPath: type === 'sfx' ? mediaPath : undefined,
    };
    setSaveState('saving');
    try {
      const res = await api.createBoardItem(projectId, payload);
      syncUp(res.board);
      setSelectedId(res.item.id);
      setSaveState('saved');
    } catch (err) {
      setSaveState('error');
      onNotify?.((err as Error).message || 'Failed to create board item');
    }
  };

  const deleteItem = async (id: string) => {
    if (!canWrite) return;
    if (pendingPatchTimersRef.current[id]) {
      clearTimeout(pendingPatchTimersRef.current[id]);
      delete pendingPatchTimersRef.current[id];
      delete pendingPatchPayloadRef.current[id];
    }
    setSaveState('saving');
    try {
      const res = await api.deleteBoardItem(projectId, id);
      syncUp(res.board);
      if (selectedId === id) setSelectedId('');
      setSaveState('saved');
    } catch (err) {
      setSaveState('error');
      onNotify?.((err as Error).message || 'Failed to delete board item');
    }
  };

  const togglePin = (item: BoardItem) => {
    if (!canWrite) return;
    const maxZ = localItems.reduce((acc, it) => Math.max(acc, Number(it.zIndex) || 0), 0);
    scheduleItemPatch(item.id, { pinned: !item.pinned, zIndex: maxZ + 1 }, true);
  };

  const handleAutoArrange = async () => {
    if (!canWrite || localItems.length === 0) return;
    const pinnedItems = localItems.filter((it) => Boolean(it.pinned));
    const unpinnedItems = localItems
      .filter((it) => !it.pinned)
      .sort((a, b) => {
        const ta = a.updatedAt || a.createdAt || '';
        const tb = b.updatedAt || b.createdAt || '';
        return tb.localeCompare(ta);
      });
    const cols = 4;
    const gapX = 28;
    const gapY = 28;
    const colWidth = 260;
    const rowHeight = 195;
    const maxPinnedBottom = pinnedItems.reduce((acc, it) => Math.max(acc, it.y + it.h), 0);
    const startY = pinnedItems.length > 0 ? Math.max(48, maxPinnedBottom + 36) : 48;
    const arrangedUnpinned = unpinnedItems.map((it, idx) => ({
      ...it,
      x: 48 + (idx % cols) * (colWidth + gapX),
      y: startY + Math.floor(idx / cols) * (rowHeight + gapY),
      zIndex: idx + 1,
    }));
    const arranged = [...pinnedItems, ...arrangedUnpinned];
    const nextBoard: BoardData = { items: arranged, links: localLinks };
    setLocalItems(arranged);
    setSaveState('saving');
    try {
      await onSave(nextBoard);
      setSaveState('saved');
      onNotify?.(
        pinnedItems.length > 0
          ? 'Unpinned items arranged (pinned cards kept locked)'
          : 'Board items arranged'
      );
    } catch (err) {
      setSaveState('error');
      onNotify?.((err as Error).message || 'Failed to arrange board');
    }
  };

  const handleAddComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canWrite || !selected || !commentDraft.trim() || commentSubmitting) return;
    setCommentSubmitting(true);
    setSaveState('saving');
    try {
      const res = await api.addBoardItemComment(projectId, selected.id, commentDraft.trim());
      syncUp(res.board);
      setCommentDraft('');
      setSaveState('saved');
    } catch (err) {
      setSaveState('error');
      onNotify?.((err as Error).message || 'Failed to add comment');
    } finally {
      setCommentSubmitting(false);
    }
  };

  const handleDeleteComment = async (itemId: string, commentId: string) => {
    if (!canWrite) return;
    setSaveState('saving');
    try {
      const res = await api.deleteBoardItemComment(projectId, itemId, commentId);
      syncUp(res.board);
      setSaveState('saved');
    } catch (err) {
      setSaveState('error');
      onNotify?.((err as Error).message || 'Failed to delete comment');
    }
  };

  const handleCardClick = async (id: string) => {
    if (linkSourceId) {
      if (canWrite && linkSourceId !== id) {
        const exists = localLinks.some((l) => l.from === linkSourceId && l.to === id);
        if (!exists) {
          setSaveState('saving');
          try {
            const res = await api.createBoardLink(projectId, { from: linkSourceId, to: id, label: '' });
            syncUp(res.board);
            setSaveState('saved');
          } catch (err) {
            setSaveState('error');
            onNotify?.((err as Error).message || 'Failed to connect cards');
          }
        }
      }
      setLinkSourceId(null);
      return;
    }
    setSelectedId(id);
  };

  const handleDeleteLink = async (linkId: string) => {
    if (!canWrite) return;
    setSaveState('saving');
    try {
      const res = await api.deleteBoardLink(projectId, linkId);
      syncUp(res.board);
      setSaveState('saved');
    } catch (err) {
      setSaveState('error');
      onNotify?.((err as Error).message || 'Failed to remove connection');
    }
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    if (!canWrite) return;
    const resize = resizeRef.current;
    if (resize) {
      const dx = (e.clientX - resize.startClientX) / zoom;
      const dy = (e.clientY - resize.startClientY) / zoom;
      const w = Math.max(160, Math.min(720, Math.round(resize.startW + dx)));
      const h = Math.max(96, Math.min(640, Math.round(resize.startH + dy)));
      resize.moved = true;
      setLocalItems((prev) => prev.map((it) => (it.id === resize.id ? { ...it, w, h } : it)));
      const now = Date.now();
      if (sendBoardPreview && now - lastPreviewSentRef.current >= 60) {
        lastPreviewSentRef.current = now;
        sendBoardPreview(resize.id, { w, h });
      }
      return;
    }
    const drag = dragRef.current;
    if (!drag || !canvasRef.current) return;
    const rect = canvasRef.current.getBoundingClientRect();
    const x = Math.max(8, Math.round((e.clientX - rect.left + canvasRef.current.scrollLeft) / zoom - drag.offsetX));
    const y = Math.max(8, Math.round((e.clientY - rect.top + canvasRef.current.scrollTop) / zoom - drag.offsetY));
    if (Math.abs(x - drag.startX) > 2 || Math.abs(y - drag.startY) > 2) {
      drag.moved = true;
    }
    setLocalItems((prev) => prev.map((it) => (it.id === drag.id ? { ...it, x, y } : it)));
    const now = Date.now();
    if (sendBoardPreview && drag.moved && now - lastPreviewSentRef.current >= 60) {
      lastPreviewSentRef.current = now;
      sendBoardPreview(drag.id, { x, y });
    }
  };

  const finishPointerOps = () => {
    if (resizeRef.current) {
      const { id, moved } = resizeRef.current;
      resizeRef.current = null;
      if (moved) {
        const cur = localItemsRef.current.find((i) => i.id === id);
        if (cur) scheduleItemPatch(id, { w: cur.w, h: cur.h }, true);
      }
    }
    if (dragRef.current) {
      const { id, moved } = dragRef.current;
      dragRef.current = null;
      if (moved) {
        const cur = localItemsRef.current.find((i) => i.id === id);
        if (cur) scheduleItemPatch(id, { x: cur.x, y: cur.y, zIndex: cur.zIndex }, true);
      }
    }
  };

  const clearFilters = () => {
    setFilterType('all');
    setFilterColor('');
    setFilterAuthor('');
    setFilterPinnedOnly(false);
    setSearchQuery('');
  };

  return (
    <div className="page-wrap" style={{ padding: '20px 24px', gap: 12, overflow: 'hidden', height: '100%' }}>
      <div className="page-header" style={{ flexWrap: 'wrap', gap: 10 }}>
        <h2>
          <span className="icon-box green">
            <MapIcon size={16} />
          </span>
          Level Board &amp; Team Notes
          <span className="badge">BOARD.json</span>
          {!canWrite && (
            <span className="badge amber" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              <Lock size={11} /> Read-only
            </span>
          )}
          {saveState === 'saving' && (
            <span className="badge" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              <Loader2 size={11} className="spin" /> Saving...
            </span>
          )}
          {saveState === 'saved' && (
            <span className="badge green" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              <Check size={11} /> Saved
            </span>
          )}
          {saveState === 'error' && (
            <span className="badge danger" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              <AlertTriangle size={11} /> Save failed
            </span>
          )}
        </h2>

        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
          <button className="btn sm primary" disabled={!canWrite} onClick={() => addItem('note')}>
            <StickyNote size={13} /> + Note
          </button>
          <button className="btn sm" disabled={!canWrite} onClick={() => addItem('room')}>
            <Square size={13} /> + Room
          </button>
          <button
            className="btn sm"
            disabled={!canWrite}
            onClick={() => {
              setShowArtPicker((v) => !v);
              setShowSfxPicker(false);
            }}
          >
            <ImagePlus size={13} /> + Art
          </button>
          <button
            className="btn sm"
            disabled={!canWrite}
            onClick={() => {
              setShowSfxPicker((v) => !v);
              setShowArtPicker(false);
            }}
          >
            <Volume2 size={13} /> + SFX
          </button>
          <button
            className={`btn sm ${linkSourceId ? 'primary' : ''}`}
            disabled={!canWrite || (!selectedId && !linkSourceId)}
            onClick={() => setLinkSourceId((cur) => (cur ? null : selectedId))}
            title="Select a card, click Connect, then click target card"
          >
            <Link2 size={13} /> {linkSourceId ? 'Click target...' : 'Connect'}
          </button>
          <button
            className="btn sm"
            disabled={!canWrite || localItems.length === 0}
            onClick={handleAutoArrange}
            title="Auto-arrange cards cleanly (pinned notes first)"
          >
            <LayoutGrid size={13} /> Arrange
          </button>
          <button
            className={`btn sm ${showFilters || activeFilterCount > 0 ? 'primary' : ''}`}
            onClick={() => setShowFilters((v) => !v)}
            title="Filter notes by color, author, pinned or text"
          >
            <Filter size={13} /> Filter{activeFilterCount > 0 ? ` (${activeFilterCount})` : ''}
          </button>
          <button className="btn ghost sm" onClick={() => setZoom((z) => Math.max(0.6, +(z - 0.1).toFixed(1)))}>
            <ZoomOut size={13} />
          </button>
          <span className="badge">{Math.round(zoom * 100)}%</span>
          <button className="btn ghost sm" onClick={() => setZoom((z) => Math.min(1.5, +(z + 0.1).toFixed(1)))}>
            <ZoomIn size={13} />
          </button>
        </div>
      </div>

      {/* Filter Bar */}
      {showFilters && (
        <div
          className="panel-box"
          style={{
            padding: '10px 12px',
            flexDirection: 'row',
            flexWrap: 'wrap',
            gap: 10,
            alignItems: 'center',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 180, flex: '1 1 180px' }}>
            <Search size={13} style={{ color: 'var(--text-muted)', flexShrink: 0 }} />
            <input
              className="input"
              dir="auto"
              placeholder="Search notes, text, comments..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              style={{ padding: '4px 8px', fontSize: 12 }}
            />
          </div>

          <select
            className="select"
            value={filterType}
            onChange={(e) => setFilterType(e.target.value as 'all' | BoardItem['type'])}
            style={{ width: 'auto', padding: '4px 8px', fontSize: 12 }}
          >
            <option value="all">All Types</option>
            <option value="note">Notes</option>
            <option value="room">Rooms</option>
            <option value="image">Art</option>
            <option value="sfx">SFX</option>
          </select>

          <select
            className="select"
            value={filterAuthor}
            onChange={(e) => setFilterAuthor(e.target.value)}
            style={{ width: 'auto', padding: '4px 8px', fontSize: 12 }}
          >
            <option value="">All Authors</option>
            {authors.map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
          </select>

          <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
            <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>Color:</span>
            {COLORS.map((c) => (
              <button
                key={c}
                type="button"
                className={`theme-dot ${filterColor === c ? 'active' : ''}`}
                style={{ background: c, width: 16, height: 16 }}
                onClick={() => setFilterColor((cur) => (cur === c ? '' : c))}
                title={`Filter by ${c}`}
              />
            ))}
          </div>

          <button
            type="button"
            className={`btn sm ${filterPinnedOnly ? 'primary' : 'ghost'}`}
            onClick={() => setFilterPinnedOnly((v) => !v)}
          >
            <Pin size={12} /> Pinned
          </button>

          <span className="badge" style={{ marginLeft: 'auto' }}>
            {visibleItems.length} / {localItems.length}
          </span>

          {activeFilterCount > 0 && (
            <button type="button" className="btn ghost sm" onClick={clearFilters}>
              <X size={12} /> Clear
            </button>
          )}
        </div>
      )}

      {showArtPicker && (
        <div className="panel-box" style={{ padding: 12, flexDirection: 'row', gap: 10, overflowX: 'auto', alignItems: 'center' }}>
          <span style={{ fontSize: 12, color: 'var(--text-secondary)', flexShrink: 0 }}>Click image to pin:</span>
          {assets.length === 0 ? (
            <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>No concept art uploaded yet.</span>
          ) : (
            assets.map((a) => (
              <img
                key={a.path}
                src={`/api/projects/${projectId}/asset-file?path=${encodeURIComponent(a.path)}`}
                alt={a.name}
                style={{ width: 58, height: 44, objectFit: 'cover', borderRadius: 6, cursor: 'pointer', border: '1px solid var(--border)' }}
                onClick={() => {
                  addItem('image', a.path);
                  setShowArtPicker(false);
                }}
              />
            ))
          )}
          <button className="btn ghost sm" style={{ marginLeft: 'auto' }} onClick={() => setShowArtPicker(false)}>
            <X size={13} />
          </button>
        </div>
      )}

      {showSfxPicker && (
        <div className="panel-box" style={{ padding: 12, flexDirection: 'row', gap: 8, overflowX: 'auto', alignItems: 'center' }}>
          <span style={{ fontSize: 12, color: 'var(--text-secondary)', flexShrink: 0 }}>Click SFX to pin:</span>
          {sfxFiles.length === 0 ? (
            <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>No audio files found yet. Upload in SFX Bank first.</span>
          ) : (
            sfxFiles.map((s) => (
              <button
                key={s.path}
                className="btn sm"
                style={{ flexShrink: 0 }}
                onClick={() => {
                  addItem('sfx', s.path);
                  setShowSfxPicker(false);
                }}
              >
                <Volume2 size={12} /> {s.name}
              </button>
            ))
          )}
          <button className="btn ghost sm" style={{ marginLeft: 'auto' }} onClick={() => setShowSfxPicker(false)}>
            <X size={13} />
          </button>
        </div>
      )}

      <div
        style={{
          flex: 1,
          display: 'grid',
          gridTemplateColumns: selected ? '1fr 320px' : '1fr',
          gap: 14,
          overflow: 'hidden',
          minHeight: 0,
        }}
      >
        <div
          ref={canvasRef}
          onMouseMove={handleMouseMove}
          onMouseUp={finishPointerOps}
          onMouseLeave={finishPointerOps}
          style={{
            position: 'relative',
            overflow: 'auto',
            borderRadius: 'var(--radius-lg)',
            border: '1px solid var(--border)',
            background:
              'linear-gradient(to right, var(--border) 1px, transparent 1px) 0 0 / 28px 28px, linear-gradient(to bottom, var(--border) 1px, transparent 1px) 0 0 / 28px 28px, var(--bg-surface)',
          }}
        >
          <div
            style={{
              position: 'relative',
              width: 2200,
              height: 1500,
              transform: `scale(${zoom})`,
              transformOrigin: 'top left',
            }}
          >
            {/* Arrow Links */}
            <svg width={2200} height={1500} style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}>
              <defs>
                <marker id="board-arrow" markerWidth="8" markerHeight="8" refX="7" refY="3" orient="auto">
                  <path d="M0,0 L0,6 L7,3 z" fill="var(--accent)" />
                </marker>
              </defs>
              {localLinks.map((lnk) => {
                if (!visibleIdSet.has(lnk.from) || !visibleIdSet.has(lnk.to)) return null;
                const a = localItems.find((i) => i.id === lnk.from);
                const b = localItems.find((i) => i.id === lnk.to);
                if (!a || !b) return null;
                const x1 = a.x + a.w / 2;
                const y1 = a.y + a.h / 2;
                const x2 = b.x + b.w / 2;
                const y2 = b.y + b.h / 2;
                return (
                  <g key={lnk.id}>
                    <line
                      x1={x1}
                      y1={y1}
                      x2={x2}
                      y2={y2}
                      stroke="var(--accent)"
                      strokeWidth={2}
                      strokeDasharray="6 4"
                      markerEnd="url(#board-arrow)"
                    />
                    {lnk.label && (
                      <text x={(x1 + x2) / 2} y={(y1 + y2) / 2 - 6} fill="var(--text-secondary)" fontSize="11" textAnchor="middle">
                        {lnk.label}
                      </text>
                    )}
                  </g>
                );
              })}
            </svg>

            {/* Draggable & Resizable Board Cards */}
            {visibleItems.map((item) => {
              const isSel = selectedId === item.id;
              const commentCount = item.comments?.length || 0;
              const cardPeers = peersByItemId.get(item.id) || [];
              const primaryPeer = cardPeers[0] || null;
              const zIndex = (item.pinned ? 100 : 10) + (Number(item.zIndex) || 0) + (isSel ? 500 : 0);
              return (
                <div
                  key={item.id}
                  onClick={() => handleCardClick(item.id)}
                  onMouseDown={(e) => {
                    if (!canWrite || item.pinned) return;
                    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
                    const maxZ = localItems.reduce((acc, it) => Math.max(acc, Number(it.zIndex) || 0), 0);
                    setLocalItems((prev) => prev.map((it) => (it.id === item.id ? { ...it, zIndex: maxZ + 1 } : it)));
                    dragRef.current = {
                      id: item.id,
                      offsetX: (e.clientX - rect.left) / zoom,
                      offsetY: (e.clientY - rect.top) / zoom,
                      startX: item.x,
                      startY: item.y,
                      moved: false,
                    };
                  }}
                  style={{
                    position: 'absolute',
                    left: item.x,
                    top: item.y,
                    width: item.w,
                    minHeight: item.h,
                    zIndex,
                    background: 'var(--bg-elevated)',
                    border: `2px solid ${
                      isSel ? 'var(--accent)' : primaryPeer ? primaryPeer.color : item.color || 'var(--border-strong)'
                    }`,
                    borderRadius: 12,
                    overflow: 'visible',
                    cursor: linkSourceId ? 'crosshair' : !canWrite || item.pinned ? 'pointer' : 'grab',
                    userSelect: 'none',
                    display: 'flex',
                    flexDirection: 'column',
                    boxShadow: primaryPeer
                      ? `0 0 0 3px ${primaryPeer.color}38, 0 6px 18px rgba(0,0,0,0.2)`
                      : item.pinned
                      ? `0 6px 20px -4px ${item.color}40`
                      : isSel
                      ? '0 8px 22px rgba(0,0,0,0.22)'
                      : '0 2px 8px rgba(0,0,0,0.12)',
                  }}
                >
                  {cardPeers.length > 0 && (
                    <div
                      style={{
                        position: 'absolute',
                        top: -22,
                        left: 6,
                        display: 'flex',
                        gap: 4,
                        pointerEvents: 'none',
                        zIndex: 5,
                      }}
                    >
                      {cardPeers.slice(0, 2).map((p) => (
                        <span
                          key={p.clientId}
                          style={{
                            fontSize: 10,
                            fontWeight: 600,
                            color: '#fff',
                            background: p.color,
                            padding: '1px 7px',
                            borderRadius: 999,
                            whiteSpace: 'nowrap',
                            boxShadow: '0 2px 6px rgba(0,0,0,0.25)',
                          }}
                        >
                          {p.displayName} {p.isTyping ? 'typing...' : p.mode === 'editing' ? 'editing' : 'viewing'}
                        </span>
                      ))}
                    </div>
                  )}
                  {/* Card Header */}
                  <div
                    style={{
                      padding: '6px 10px',
                      background: `${item.color}26`,
                      borderBottom: '1px solid var(--border)',
                      fontWeight: 600,
                      fontSize: 12.5,
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: 6,
                    }}
                  >
                    <span
                      dir="auto"
                      style={{
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 5,
                      }}
                    >
                      {item.pinned && <Pin size={11} style={{ color: item.color, flexShrink: 0 }} />}
                      {item.title || 'Untitled'}
                    </span>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
                      {canWrite && (
                        <button
                          type="button"
                          onMouseDown={(e) => e.stopPropagation()}
                          onClick={(e) => {
                            e.stopPropagation();
                            togglePin(item);
                          }}
                          title={item.pinned ? 'Unpin note' : 'Pin note'}
                          style={{
                            background: 'transparent',
                            border: 'none',
                            color: item.pinned ? item.color : 'var(--text-muted)',
                            cursor: 'pointer',
                            padding: 2,
                            display: 'inline-flex',
                          }}
                        >
                          {item.pinned ? <PinOff size={11} /> : <Pin size={11} />}
                        </button>
                      )}
                      <span style={{ fontSize: 10, opacity: 0.72, textTransform: 'uppercase' }}>{item.type}</span>
                    </div>
                  </div>

                  {/* Card Body */}
                  {item.type === 'image' && item.imagePath ? (
                    <img
                      src={`/api/projects/${projectId}/asset-file?path=${encodeURIComponent(item.imagePath)}`}
                      alt={item.title}
                      style={{ width: '100%', height: Math.max(80, item.h - 54), objectFit: 'cover', pointerEvents: 'none' }}
                    />
                  ) : item.type === 'sfx' && item.audioPath ? (
                    <div style={{ padding: 10, display: 'flex', alignItems: 'center', gap: 10, flex: 1 }}>
                      <button
                        className={`btn sm ${playingAudioId === item.id ? 'primary' : ''}`}
                        style={{ width: 32, height: 32, padding: 0, borderRadius: '50%', flexShrink: 0 }}
                        onMouseDown={(e) => e.stopPropagation()}
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleAudio(item.id, item.audioPath!);
                        }}
                        title={playingAudioId === item.id ? 'Stop' : 'Play SFX'}
                      >
                        {playingAudioId === item.id ? <Square size={12} /> : <Play size={13} />}
                      </button>
                      <span
                        style={{
                          fontSize: 11,
                          fontFamily: 'var(--font-mono)',
                          color: 'var(--text-secondary)',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {item.audioPath}
                      </span>
                    </div>
                  ) : (
                    <div
                      style={{
                        padding: '8px 10px',
                        fontSize: 12.5,
                        color: 'var(--text-secondary)',
                        whiteSpace: 'pre-wrap',
                        unicodeBidi: 'plaintext',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 6,
                        flex: 1,
                        overflow: 'hidden',
                      }}
                    >
                      <div dir="auto" style={{ wordBreak: 'break-word' }}>
                        {item.text || <span style={{ opacity: 0.55 }}>Click to edit details...</span>}
                      </div>

                      {(item.mechanics?.length || item.linkedSfx || item.linkedAsset || item.linkedDoc || item.linkedTaskId) ? (
                        <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginTop: 2 }}>
                          {item.linkedDoc && (
                            <button
                              type="button"
                              className="badge accent"
                              style={{ fontSize: 10, padding: '1px 6px', cursor: onOpenDoc ? 'pointer' : 'default', border: 'none' }}
                              onMouseDown={(e) => e.stopPropagation()}
                              onClick={(e) => {
                                e.stopPropagation();
                                onOpenDoc?.(item.linkedDoc!);
                              }}
                              title={`Open ${item.linkedDoc}`}
                            >
                              <FileText size={9} /> {item.linkedDoc.split('/').pop()}
                            </button>
                          )}
                          {item.linkedTaskId && (
                            <span className="badge" style={{ fontSize: 10, padding: '1px 5px' }} title={item.linkedTaskId}>
                              <Kanban size={9} /> {allTasks.find((t) => t.id === item.linkedTaskId)?.title || item.linkedTaskId}
                            </span>
                          )}
                          {(item.mechanics || []).slice(0, 4).map((m) => (
                            <span key={m} className="badge accent" style={{ fontSize: 10, padding: '1px 5px' }}>
                              #{m.replace(/^#/, '')}
                            </span>
                          ))}
                          {item.linkedSfx && (
                            <span className="badge" style={{ fontSize: 10, padding: '1px 5px' }} title={item.linkedSfx}>
                              <Volume2 size={9} /> {item.linkedSfx.split('/').pop()}
                            </span>
                          )}
                          {item.linkedAsset && (
                            <span className="badge" style={{ fontSize: 10, padding: '1px 5px' }} title={item.linkedAsset}>
                              <ImagePlus size={9} /> {item.linkedAsset.split('/').pop()}
                            </span>
                          )}
                        </div>
                      ) : null}
                    </div>
                  )}

                  {/* Card Footer: Author, Updated Time, Comment Count & Resize Handle */}
                  <div
                    style={{
                      padding: '4px 10px',
                      borderTop: '1px solid var(--border)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 6,
                      fontSize: 10.5,
                      color: 'var(--text-muted)',
                      background: 'rgba(0,0,0,0.06)',
                      position: 'relative',
                    }}
                  >
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {item.authorName || 'Local'}
                      {item.updatedAt ? ` · ${formatShortTime(item.updatedAt)}` : ''}
                    </span>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0, paddingRight: canWrite && !item.pinned ? 10 : 0 }}>
                      {item.pinned && (
                        <span title="Pinned (position locked)" style={{ display: 'inline-flex', alignItems: 'center', gap: 2, color: item.color }}>
                          <Lock size={9} />
                        </span>
                      )}
                      {commentCount > 0 && (
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                          <MessageSquare size={10} /> {commentCount}
                        </span>
                      )}
                    </div>
                    {canWrite && !item.pinned && (
                      <div
                        title="Drag to resize"
                        onMouseDown={(e) => {
                          e.stopPropagation();
                          resizeRef.current = {
                            id: item.id,
                            startClientX: e.clientX,
                            startClientY: e.clientY,
                            startW: item.w,
                            startH: item.h,
                            moved: false,
                          };
                        }}
                        style={{
                          position: 'absolute',
                          right: 0,
                          bottom: 0,
                          width: 14,
                          height: 14,
                          cursor: 'nwse-resize',
                          background: `linear-gradient(135deg, transparent 50%, ${item.color}99 50%)`,
                        }}
                      />
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Item Inspector + Comments */}
        {selected && (
          <div className="panel-box" style={{ overflowY: 'auto', gap: 12 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <strong style={{ fontSize: 14 }}>Edit {selected.type}</strong>
                {selected.pinned && <span className="badge accent">Pinned</span>}
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                {canWrite && (
                  <button
                    className={`btn ghost sm ${selected.pinned ? 'primary' : ''}`}
                    onClick={() => togglePin(selected)}
                    title={selected.pinned ? 'Unpin' : 'Pin to top'}
                  >
                    {selected.pinned ? <PinOff size={13} /> : <Pin size={13} />}
                  </button>
                )}
                <button className="btn ghost sm" onClick={() => setSelectedId('')}>
                  <X size={14} />
                </button>
              </div>
            </div>

            {/* Author & Edit Metadata */}
            <div
              style={{
                fontSize: 11.5,
                color: 'var(--text-muted)',
                padding: '6px 8px',
                borderRadius: 8,
                background: 'var(--bg-surface)',
                border: '1px solid var(--border)',
                display: 'flex',
                flexDirection: 'column',
                gap: 2,
              }}
            >
              <span>
                Author: <strong style={{ color: 'var(--text-secondary)' }}>{selected.authorName || 'Local User'}</strong>
              </span>
              {selected.updatedAt && (
                <span>
                  Updated {formatShortTime(selected.updatedAt)}
                  {selected.updatedBy ? ` by ${selected.updatedBy}` : ''}
                </span>
              )}
            </div>

            <div className="field">
              <label>Title</label>
              <input
                className="input"
                dir="auto"
                disabled={!canWrite}
                value={selected.title}
                onFocus={() => reportFieldActivity(selected, 'title', false)}
                onChange={(e) => {
                  scheduleItemPatch(selected.id, { title: e.target.value });
                  reportFieldActivity(selected, 'title', true);
                }}
              />
            </div>

            {selected.type !== 'image' && (
              <div className="field">
                <label>Notes / Details (Multi-line)</label>
                <textarea
                  className="textarea"
                  dir="auto"
                  rows={5}
                  disabled={!canWrite}
                  value={selected.text}
                  onFocus={() => reportFieldActivity(selected, 'text', false)}
                  onChange={(e) => {
                    scheduleItemPatch(selected.id, { text: e.target.value });
                    reportFieldActivity(selected, 'text', true);
                  }}
                />
              </div>
            )}

            {/* Link to Project Document or Task */}
            <div className="field">
              <label>Linked GDD Document</label>
              <div style={{ display: 'flex', gap: 6 }}>
                <select
                  className="select"
                  style={{ flex: 1 }}
                  disabled={!canWrite}
                  value={selected.linkedDoc || ''}
                  onChange={(e) => scheduleItemPatch(selected.id, { linkedDoc: e.target.value || '' }, true)}
                >
                  <option value="">None</option>
                  {docPaths.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>
                {selected.linkedDoc && onOpenDoc && (
                  <button
                    type="button"
                    className="btn sm"
                    onClick={() => onOpenDoc(selected.linkedDoc!)}
                    title="Open linked document"
                  >
                    <FileText size={12} />
                  </button>
                )}
              </div>
            </div>

            {allTasks.length > 0 && (
              <div className="field">
                <label>Linked Kanban Task</label>
                <select
                  className="select"
                  disabled={!canWrite}
                  value={selected.linkedTaskId || ''}
                  onChange={(e) => scheduleItemPatch(selected.id, { linkedTaskId: e.target.value || '' }, true)}
                >
                  <option value="">None</option>
                  {allTasks.map((t) => (
                    <option key={t.id} value={t.id}>
                      [{t.column}] {t.title}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {selected.type === 'room' && (
              <>
                <div className="field">
                  <label>Linked Mechanics (Traceability tags)</label>
                  <input
                    className="input"
                    dir="auto"
                    disabled={!canWrite}
                    placeholder="e.g. lantern, stealth, flood-gate"
                    value={(selected.mechanics || []).join(', ')}
                    onChange={(e) =>
                      scheduleItemPatch(selected.id, {
                        mechanics: e.target.value
                          .split(',')
                          .map((s) => s.trim().replace(/^#/, ''))
                          .filter(Boolean),
                      })
                    }
                  />
                </div>

                <div className="field">
                  <label>Linked SFX / Ambience</label>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <select
                      className="select"
                      style={{ flex: 1 }}
                      disabled={!canWrite}
                      value={selected.linkedSfx || ''}
                      onChange={(e) => scheduleItemPatch(selected.id, { linkedSfx: e.target.value || '' }, true)}
                    >
                      <option value="">None</option>
                      {sfxFiles.map((s) => (
                        <option key={s.path} value={s.path}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                    {selected.linkedSfx && (
                      <button
                        type="button"
                        className={`btn sm ${playingAudioId === selected.id ? 'primary' : ''}`}
                        onClick={() => toggleAudio(selected.id, selected.linkedSfx!)}
                        title="Preview linked SFX"
                      >
                        {playingAudioId === selected.id ? <Square size={12} /> : <Play size={12} />}
                      </button>
                    )}
                  </div>
                </div>

                <div className="field">
                  <label>Linked Concept Art / Asset</label>
                  <select
                    className="select"
                    disabled={!canWrite}
                    value={selected.linkedAsset || ''}
                    onChange={(e) => scheduleItemPatch(selected.id, { linkedAsset: e.target.value || '' }, true)}
                  >
                    <option value="">None</option>
                    {assets.map((a) => (
                      <option key={a.path} value={a.path}>
                        {a.name}
                      </option>
                    ))}
                  </select>
                </div>
              </>
            )}

            <div className="field">
              <label>Note Color</label>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {COLORS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    disabled={!canWrite}
                    className={`theme-dot ${selected.color === c ? 'active' : ''}`}
                    style={{ background: c }}
                    onClick={() => scheduleItemPatch(selected.id, { color: c }, true)}
                  />
                ))}
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
              <div className="field">
                <label>Width {selected.pinned ? '(Locked)' : ''}</label>
                <input
                  className="input"
                  type="number"
                  min={160}
                  max={720}
                  disabled={!canWrite || Boolean(selected.pinned)}
                  value={selected.w}
                  onChange={(e) => scheduleItemPatch(selected.id, { w: Number(e.target.value) || 240 })}
                />
              </div>
              <div className="field">
                <label>Height {selected.pinned ? '(Locked)' : ''}</label>
                <input
                  className="input"
                  type="number"
                  min={96}
                  max={640}
                  disabled={!canWrite || Boolean(selected.pinned)}
                  value={selected.h}
                  onChange={(e) => scheduleItemPatch(selected.id, { h: Number(e.target.value) || 155 })}
                />
              </div>
            </div>

            {localLinks.some((l) => l.from === selected.id || l.to === selected.id) && (
              <div className="field">
                <label>Connections</label>
                {localLinks
                  .filter((l) => l.from === selected.id || l.to === selected.id)
                  .map((l) => (
                    <div key={l.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12 }}>
                      <span>
                        {localItems.find((i) => i.id === l.from)?.title} → {localItems.find((i) => i.id === l.to)?.title}
                      </span>
                      {canWrite && (
                        <button className="btn ghost danger sm" onClick={() => handleDeleteLink(l.id)}>
                          <X size={12} />
                        </button>
                      )}
                    </div>
                  ))}
              </div>
            )}

            {/* Comments / Replies Section */}
            <div className="field" style={{ borderTop: '1px solid var(--border)', paddingTop: 10 }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                <MessageSquare size={12} /> Comments ({selected.comments?.length || 0})
              </label>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 190, overflowY: 'auto' }}>
                {(selected.comments || []).length === 0 ? (
                  <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>No comments yet.</span>
                ) : (
                  (selected.comments || []).map((c) => {
                    const canDel =
                      canWrite &&
                      (canManage || !currentUser || c.authorId === currentUser.id || c.authorId === 'local');
                    return (
                      <div
                        key={c.id}
                        style={{
                          padding: '6px 8px',
                          borderRadius: 8,
                          background: 'var(--bg-surface)',
                          border: '1px solid var(--border)',
                          fontSize: 12,
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 3,
                        }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 4 }}>
                          <strong style={{ fontSize: 11 }}>{c.authorName}</strong>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                            <span style={{ fontSize: 10, color: 'var(--text-muted)' }}>{formatShortTime(c.createdAt)}</span>
                            {canDel && (
                              <button
                                type="button"
                                className="btn ghost danger sm"
                                style={{ padding: 2 }}
                                onClick={() => handleDeleteComment(selected.id, c.id)}
                                title="Delete comment"
                              >
                                <X size={10} />
                              </button>
                            )}
                          </div>
                        </div>
                        <div dir="auto" style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word', color: 'var(--text-secondary)' }}>
                          {c.text}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              {canWrite && (
                <form onSubmit={handleAddComment} style={{ display: 'flex', gap: 6, marginTop: 6 }}>
                  <input
                    className="input"
                    dir="auto"
                    placeholder="Add a comment or reply..."
                    value={commentDraft}
                    onChange={(e) => setCommentDraft(e.target.value)}
                    style={{ fontSize: 12, padding: '5px 8px' }}
                  />
                  <button
                    type="submit"
                    className="btn sm primary"
                    disabled={!commentDraft.trim() || commentSubmitting}
                    title="Send comment"
                  >
                    <Send size={12} />
                  </button>
                </form>
              )}
            </div>

            {canWrite && (
              <button className="btn ghost danger sm" style={{ marginTop: 'auto' }} onClick={() => deleteItem(selected.id)}>
                <Trash2 size={13} /> Delete Card
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
