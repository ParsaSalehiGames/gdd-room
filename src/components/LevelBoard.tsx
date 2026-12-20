import React, { useRef, useState } from 'react';
import {
  Map,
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
} from 'lucide-react';
import type { AudioAsset, BoardData, BoardItem, ConceptArtAsset } from '../types';

interface Props {
  projectId: string;
  data: BoardData;
  assets: ConceptArtAsset[];
  sfxFiles: AudioAsset[];
  onSave: (next: BoardData) => Promise<void>;
}

const COLORS = ['#e86f3a', '#10b981', '#6366f1', '#f59e0b', '#ec4899', '#64748b'];

export function LevelBoard({ projectId, data, assets, sfxFiles, onSave }: Props) {
  const [selectedId, setSelectedId] = useState<string>('');
  const [linkSourceId, setLinkSourceId] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [showArtPicker, setShowArtPicker] = useState(false);
  const [showSfxPicker, setShowSfxPicker] = useState(false);
  const [playingAudioId, setPlayingAudioId] = useState<string>('');
  const audioRef = useRef<HTMLAudioElement | null>(null);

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

  const dragRef = useRef<{ id: string; offsetX: number; offsetY: number } | null>(null);
  const canvasRef = useRef<HTMLDivElement | null>(null);

  const selected = data.items.find((i) => i.id === selectedId) || null;

  const addItem = async (type: BoardItem['type'], mediaPath?: string) => {
    const id = `b-${Math.random().toString(36).slice(2, 8)}`;
    const idx = data.items.length;
    const item: BoardItem = {
      id,
      type,
      x: 70 + (idx % 4) * 260,
      y: 70 + Math.floor(idx / 4) * 190,
      w: type === 'image' ? 240 : type === 'sfx' ? 210 : 220,
      h: type === 'image' ? 180 : type === 'sfx' ? 96 : 135,
      title:
        type === 'room'
          ? `Room ${idx + 1}`
          : type === 'note'
          ? 'Design Note'
          : mediaPath?.split('/').pop() || (type === 'sfx' ? 'SFX Cue' : 'Image'),
      text: type === 'room' ? 'Objectives, enemies, exits...' : type === 'sfx' ? mediaPath || '' : '',
      color: type === 'room' ? '#10b981' : type === 'sfx' ? '#6366f1' : '#f59e0b',
      imagePath: type === 'image' ? mediaPath : undefined,
      audioPath: type === 'sfx' ? mediaPath : undefined,
    };
    setSelectedId(id);
    await onSave({ ...data, items: [...data.items, item] });
  };

  const updateItem = (id: string, patch: Partial<BoardItem>) => {
    onSave({
      ...data,
      items: data.items.map((i) => (i.id === id ? { ...i, ...patch } : i)),
    });
  };

  const deleteItem = async (id: string) => {
    await onSave({
      items: data.items.filter((i) => i.id !== id),
      links: data.links.filter((l) => l.from !== id && l.to !== id),
    });
    if (selectedId === id) setSelectedId('');
  };

  const handleCardClick = async (id: string) => {
    if (linkSourceId) {
      if (linkSourceId !== id) {
        const exists = data.links.some((l) => l.from === linkSourceId && l.to === id);
        if (!exists) {
          await onSave({
            ...data,
            links: [...data.links, { id: `l-${Date.now()}`, from: linkSourceId, to: id, label: '' }],
          });
        }
      }
      setLinkSourceId(null);
      return;
    }
    setSelectedId(id);
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    const drag = dragRef.current;
    if (!drag || !canvasRef.current) return;
    const rect = canvasRef.current.getBoundingClientRect();
    const x = Math.max(8, Math.round((e.clientX - rect.left + canvasRef.current.scrollLeft) / zoom - drag.offsetX));
    const y = Math.max(8, Math.round((e.clientY - rect.top + canvasRef.current.scrollTop) / zoom - drag.offsetY));
    updateItem(drag.id, { x, y });
  };

  return (
    <div className="page-wrap" style={{ padding: '20px 24px', gap: 14, overflow: 'hidden', height: '100%' }}>
      <div className="page-header">
        <h2>
          <span className="icon-box green">
            <Map size={16} />
          </span>
          Level Sketchpad & Free Moodboard
          <span className="badge">BOARD.json</span>
        </h2>

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <button className="btn sm" onClick={() => addItem('room')}>
            <Square size={13} /> + Room
          </button>
          <button className="btn sm" onClick={() => addItem('note')}>
            <StickyNote size={13} /> + Note
          </button>
          <button className="btn sm" onClick={() => { setShowArtPicker((v) => !v); setShowSfxPicker(false); }}>
            <ImagePlus size={13} /> + Pin Art
          </button>
          <button className="btn sm" onClick={() => { setShowSfxPicker((v) => !v); setShowArtPicker(false); }}>
            <Volume2 size={13} /> + Pin SFX
          </button>
          <button
            className={`btn sm ${linkSourceId ? 'primary' : ''}`}
            disabled={!selectedId && !linkSourceId}
            onClick={() => setLinkSourceId((cur) => (cur ? null : selectedId))}
            title="Select a card, click Connect, then click target card"
          >
            <Link2 size={13} /> {linkSourceId ? 'Click target card...' : 'Connect'}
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

      <div style={{ flex: 1, display: 'grid', gridTemplateColumns: selected ? '1fr 290px' : '1fr', gap: 14, overflow: 'hidden', minHeight: 0 }}>
        <div
          ref={canvasRef}
          onMouseMove={handleMouseMove}
          onMouseUp={() => (dragRef.current = null)}
          onMouseLeave={() => (dragRef.current = null)}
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
              width: 2000,
              height: 1300,
              transform: `scale(${zoom})`,
              transformOrigin: 'top left',
            }}
          >
            {/* Arrow Links */}
            <svg width={2000} height={1300} style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}>
              <defs>
                <marker id="board-arrow" markerWidth="8" markerHeight="8" refX="7" refY="3" orient="auto">
                  <path d="M0,0 L0,6 L7,3 z" fill="var(--accent)" />
                </marker>
              </defs>
              {data.links.map((lnk) => {
                const a = data.items.find((i) => i.id === lnk.from);
                const b = data.items.find((i) => i.id === lnk.to);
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

            {/* Draggable Board Cards */}
            {data.items.map((item) => {
              const isSel = selectedId === item.id;
              return (
                <div
                  key={item.id}
                  onClick={() => handleCardClick(item.id)}
                  onMouseDown={(e) => {
                    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
                    dragRef.current = {
                      id: item.id,
                      offsetX: (e.clientX - rect.left) / zoom,
                      offsetY: (e.clientY - rect.top) / zoom,
                    };
                  }}
                  style={{
                    position: 'absolute',
                    left: item.x,
                    top: item.y,
                    width: item.w,
                    minHeight: item.h,
                    background: 'var(--bg-elevated)',
                    border: `2px solid ${isSel ? 'var(--accent)' : item.color || 'var(--border-strong)'}`,
                    borderRadius: 12,
                    overflow: 'hidden',
                    cursor: linkSourceId ? 'crosshair' : 'grab',
                    userSelect: 'none',
                    display: 'flex',
                    flexDirection: 'column',
                  }}
                >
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
                    }}
                  >
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {item.title}
                    </span>
                    <span style={{ fontSize: 10, opacity: 0.7, textTransform: 'uppercase' }}>{item.type}</span>
                  </div>

                  {item.type === 'image' && item.imagePath ? (
                    <img
                      src={`/api/projects/${projectId}/asset-file?path=${encodeURIComponent(item.imagePath)}`}
                      alt={item.title}
                      style={{ width: '100%', height: item.h - 32, objectFit: 'cover', pointerEvents: 'none' }}
                    />
                  ) : item.type === 'sfx' && item.audioPath ? (
                    <div style={{ padding: 10, display: 'flex', alignItems: 'center', gap: 10 }}>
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
                        padding: 10,
                        fontSize: 12.5,
                        color: 'var(--text-secondary)',
                        whiteSpace: 'pre-wrap',
                        unicodeBidi: 'plaintext',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 6,
                      }}
                    >
                      <div>{item.text || 'Click to edit details...'}</div>
                      {(item.mechanics?.length || item.linkedSfx || item.linkedAsset) ? (
                        <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginTop: 2 }}>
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
                </div>
              );
            })}
          </div>
        </div>

        {/* Item Inspector */}
        {selected && (
          <div className="panel-box" style={{ overflowY: 'auto', gap: 12 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <strong style={{ fontSize: 14 }}>Edit {selected.type}</strong>
              <button className="btn ghost sm" onClick={() => setSelectedId('')}>
                <X size={14} />
              </button>
            </div>

            <div className="field">
              <label>Title</label>
              <input
                className="input"
                dir="auto"
                value={selected.title}
                onChange={(e) => updateItem(selected.id, { title: e.target.value })}
              />
            </div>

            {selected.type !== 'image' && (
              <div className="field">
                <label>Notes / Room Details</label>
                <textarea
                  className="textarea"
                  dir="auto"
                  rows={4}
                  value={selected.text}
                  onChange={(e) => updateItem(selected.id, { text: e.target.value })}
                />
              </div>
            )}

            {selected.type === 'room' && (
              <>
                <div className="field">
                  <label>Linked Mechanics (Traceability tags)</label>
                  <input
                    className="input"
                    dir="auto"
                    placeholder="e.g. lantern, stealth, flood-gate"
                    value={(selected.mechanics || []).join(', ')}
                    onChange={(e) =>
                      updateItem(selected.id, {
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
                      value={selected.linkedSfx || ''}
                      onChange={(e) => updateItem(selected.id, { linkedSfx: e.target.value || undefined })}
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
                    value={selected.linkedAsset || ''}
                    onChange={(e) => updateItem(selected.id, { linkedAsset: e.target.value || undefined })}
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
              <label>Accent Color</label>
              <div style={{ display: 'flex', gap: 6 }}>
                {COLORS.map((c) => (
                  <button
                    key={c}
                    className={`theme-dot ${selected.color === c ? 'active' : ''}`}
                    style={{ background: c }}
                    onClick={() => updateItem(selected.id, { color: c })}
                  />
                ))}
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
              <div className="field">
                <label>Width</label>
                <input
                  className="input"
                  type="number"
                  min={140}
                  max={600}
                  value={selected.w}
                  onChange={(e) => updateItem(selected.id, { w: Number(e.target.value) || 220 })}
                />
              </div>
              <div className="field">
                <label>Height</label>
                <input
                  className="input"
                  type="number"
                  min={90}
                  max={500}
                  value={selected.h}
                  onChange={(e) => updateItem(selected.id, { h: Number(e.target.value) || 135 })}
                />
              </div>
            </div>

            {data.links.some((l) => l.from === selected.id || l.to === selected.id) && (
              <div className="field">
                <label>Connections</label>
                {data.links
                  .filter((l) => l.from === selected.id || l.to === selected.id)
                  .map((l) => (
                    <div key={l.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12 }}>
                      <span>
                        {data.items.find((i) => i.id === l.from)?.title} → {data.items.find((i) => i.id === l.to)?.title}
                      </span>
                      <button
                        className="btn ghost danger sm"
                        onClick={() => onSave({ ...data, links: data.links.filter((x) => x.id !== l.id) })}
                      >
                        <X size={12} />
                      </button>
                    </div>
                  ))}
              </div>
            )}

            <button className="btn ghost danger sm" style={{ marginTop: 'auto' }} onClick={() => deleteItem(selected.id)}>
              <Trash2 size={13} /> Delete Card
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
