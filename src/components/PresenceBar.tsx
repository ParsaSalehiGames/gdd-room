import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Users, Wifi, WifiOff, RefreshCw, Pencil, Eye, Clock } from 'lucide-react';
import type { CollabConnectionStatus, PresenceMember } from '../types';

const VIEW_LABELS: Record<string, string> = {
  overview: 'Project Overview',
  docs: 'GDD',
  ideas: 'Ideas Vault',
  art: 'Concept Art',
  sfx: 'SFX Bank',
  dialogue: 'Dialogue Graph',
  board: 'Level Board',
  balance: 'Balance Sheet',
  simulator: 'Balance Simulator',
  kanban: 'Kanban Board',
  playtest: 'Playtest Tracker',
  devlog: 'Devlog',
  files: 'Project Files',
  git: 'GitHub Sync',
  ai: 'AI Chat',
};

export function formatMemberActivity(m: PresenceMember): string {
  const section = VIEW_LABELS[m.view] || m.view || 'Project';
  const verb = m.mode === 'editing' ? 'Editing' : 'Viewing';
  if (m.itemTitle) {
    if (m.view === 'docs') return `${verb} GDD: ${m.itemTitle}`;
    return `${verb} ${section}: ${m.itemTitle}`;
  }
  return `${verb}: ${section}`;
}

function formatLastActive(ts: number): string {
  if (!ts) return '';
  const diff = Date.now() - ts;
  if (diff < 30_000) return 'Active now';
  if (diff < 60_000) return `${Math.floor(diff / 1000)}s ago`;
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`;
  return `${Math.floor(diff / 3_600_000)}h ago`;
}

interface Props {
  status: CollabConnectionStatus;
  selfClientId: string;
  members: PresenceMember[];
  offlineMembers: PresenceMember[];
  currentView: string;
  activeItemTitle?: string;
}

export function PresenceBar({
  status,
  selfClientId,
  members,
  offlineMembers,
  currentView,
  activeItemTitle,
}: Props) {
  const [open, setOpen] = useState(false);
  const popoverRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [open]);

  // Deduplicate by userId for avatar stack while prioritizing editing sessions
  const uniqueOnline = useMemo(() => {
    const map = new Map<string, PresenceMember>();
    for (const m of members) {
      const existing = map.get(m.userId);
      if (!existing || (existing.mode !== 'editing' && m.mode === 'editing') || m.lastActiveAt > existing.lastActiveAt) {
        map.set(m.userId, m);
      }
    }
    return Array.from(map.values());
  }, [members]);

  const statusMeta =
    status === 'connected'
      ? { color: '#10b981', label: 'Live', icon: <Wifi size={12} /> }
      : status === 'reconnecting' || status === 'connecting'
      ? { color: '#f59e0b', label: status === 'connecting' ? 'Connecting...' : 'Reconnecting...', icon: <RefreshCw size={12} className="spin" /> }
      : { color: '#ef4444', label: 'Offline', icon: <WifiOff size={12} /> };

  const visibleAvatars = uniqueOnline.slice(0, 4);
  const overflowCount = Math.max(0, uniqueOnline.length - visibleAvatars.length);

  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 10,
        padding: '6px 18px',
        borderBottom: '1px solid var(--border)',
        background: 'var(--bg-elevated)',
        minHeight: 40,
        flexShrink: 0,
        position: 'relative',
        zIndex: 25,
      }}
    >
      {/* Left: Connection Status + Current Section */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
        <span
          title={`Collaboration status: ${statusMeta.label}`}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 5,
            fontSize: 11.5,
            fontWeight: 600,
            color: statusMeta.color,
            padding: '2px 8px',
            borderRadius: 999,
            background: `${statusMeta.color}18`,
            border: `1px solid ${statusMeta.color}40`,
            flexShrink: 0,
          }}
        >
          {statusMeta.icon}
          <span>{statusMeta.label}</span>
        </span>
        <span
          style={{
            fontSize: 12,
            color: 'var(--text-muted)',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
        >
          {VIEW_LABELS[currentView] || currentView}
          {activeItemTitle ? ` · ${activeItemTitle}` : ''}
        </span>
      </div>

      {/* Right: Online Avatars + Count + Active Members Panel Toggle */}
      <div ref={popoverRef} style={{ position: 'relative', display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center' }}>
          {visibleAvatars.map((m, idx) => (
            <div
              key={m.userId}
              title={`${m.displayName} — ${formatMemberActivity(m)}`}
              style={{
                width: 26,
                height: 26,
                borderRadius: '50%',
                background: m.color,
                color: '#fff',
                fontSize: 10.5,
                fontWeight: 700,
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                border: '2px solid var(--bg-elevated)',
                marginLeft: idx === 0 ? 0 : -7,
                position: 'relative',
                boxShadow: m.mode === 'editing' ? `0 0 0 2px ${m.color}66` : undefined,
                cursor: 'pointer',
              }}
              onClick={() => setOpen((v) => !v)}
            >
              {m.initials}
              {m.mode === 'editing' && (
                <span
                  style={{
                    position: 'absolute',
                    right: -2,
                    bottom: -2,
                    width: 9,
                    height: 9,
                    borderRadius: '50%',
                    background: '#10b981',
                    border: '1.5px solid var(--bg-elevated)',
                  }}
                />
              )}
            </div>
          ))}
          {overflowCount > 0 && (
            <div
              style={{
                width: 26,
                height: 26,
                borderRadius: '50%',
                background: 'var(--bg-surface)',
                color: 'var(--text-secondary)',
                fontSize: 10,
                fontWeight: 700,
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                border: '2px solid var(--bg-elevated)',
                marginLeft: -7,
                cursor: 'pointer',
              }}
              onClick={() => setOpen((v) => !v)}
            >
              +{overflowCount}
            </div>
          )}
        </div>

        <button
          type="button"
          className={`btn sm ${open ? 'primary' : 'ghost'}`}
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          style={{ gap: 5, fontSize: 12 }}
        >
          <Users size={13} />
          <span>{uniqueOnline.length} Online</span>
        </button>

        {/* Compact Active Members Popover Panel */}
        {open && (
          <div
            className="panel-box"
            role="dialog"
            aria-label="Active project members"
            style={{
              position: 'absolute',
              top: 'calc(100% + 8px)',
              right: 0,
              width: 'min(320px, calc(100vw - 24px))',
              maxHeight: 380,
              overflowY: 'auto',
              padding: 12,
              gap: 10,
              boxShadow: '0 14px 36px rgba(0,0,0,0.34)',
              zIndex: 60,
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <strong style={{ fontSize: 12.5 }}>Active Members ({uniqueOnline.length})</strong>
              <span style={{ fontSize: 11, color: statusMeta.color }}>{statusMeta.label}</span>
            </div>

            {uniqueOnline.length === 0 ? (
              <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>No active collaborators connected.</div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {uniqueOnline.map((m) => {
                  const isSelf = m.clientId === selfClientId || members.some((x) => x.clientId === selfClientId && x.userId === m.userId);
                  return (
                    <div
                      key={m.userId}
                      style={{
                        display: 'flex',
                        alignItems: 'flex-start',
                        gap: 9,
                        padding: '7px 8px',
                        borderRadius: 8,
                        background: 'var(--bg-surface)',
                        border: '1px solid var(--border)',
                      }}
                    >
                      <div
                        style={{
                          width: 28,
                          height: 28,
                          borderRadius: '50%',
                          background: m.color,
                          color: '#fff',
                          fontSize: 11,
                          fontWeight: 700,
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          flexShrink: 0,
                          position: 'relative',
                        }}
                      >
                        {m.initials}
                        <span
                          style={{
                            position: 'absolute',
                            right: -1,
                            bottom: -1,
                            width: 8,
                            height: 8,
                            borderRadius: '50%',
                            background: '#10b981',
                            border: '1.5px solid var(--bg-surface)',
                          }}
                        />
                      </div>

                      <div style={{ minWidth: 0, flex: 1, display: 'flex', flexDirection: 'column', gap: 2 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
                          <strong style={{ fontSize: 12.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {m.displayName}
                          </strong>
                          {isSelf && <span className="badge" style={{ fontSize: 9.5, padding: '0px 5px' }}>You</span>}
                          {m.mode === 'editing' && (
                            <span
                              className="badge accent"
                              style={{ fontSize: 9.5, padding: '0px 5px', display: 'inline-flex', alignItems: 'center', gap: 3 }}
                            >
                              <Pencil size={9} /> Editing
                            </span>
                          )}
                        </div>
                        <div
                          style={{
                            fontSize: 11.5,
                            color: 'var(--text-secondary)',
                            display: 'flex',
                            alignItems: 'center',
                            gap: 4,
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                          title={formatMemberActivity(m)}
                        >
                          {m.mode === 'editing' ? <Pencil size={10} style={{ color: m.color, flexShrink: 0 }} /> : <Eye size={10} style={{ flexShrink: 0 }} />}
                          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{formatMemberActivity(m)}</span>
                        </div>
                        <div style={{ fontSize: 10.5, color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: 6 }}>
                          <span style={{ textTransform: 'capitalize' }}>{m.role}</span>
                          <span>·</span>
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                            <Clock size={9} /> {formatLastActive(m.lastActiveAt)}
                          </span>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {offlineMembers.length > 0 && (
              <div style={{ borderTop: '1px solid var(--border)', paddingTop: 8, display: 'flex', flexDirection: 'column', gap: 6 }}>
                <span style={{ fontSize: 11, color: 'var(--text-muted)', fontWeight: 600 }}>
                  Recently Offline ({offlineMembers.length})
                </span>
                {offlineMembers.slice(0, 5).map((m) => (
                  <div
                    key={m.userId}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                      fontSize: 11.5,
                      color: 'var(--text-muted)',
                      opacity: 0.8,
                    }}
                  >
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                      <span
                        style={{
                          width: 20,
                          height: 20,
                          borderRadius: '50%',
                          background: 'var(--border-strong)',
                          color: 'var(--text-secondary)',
                          fontSize: 9.5,
                          fontWeight: 700,
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          flexShrink: 0,
                        }}
                      >
                        {m.initials}
                      </span>
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {m.displayName}
                      </span>
                    </span>
                    <span style={{ fontSize: 10.5, flexShrink: 0 }}>{formatLastActive(m.lastActiveAt)}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
