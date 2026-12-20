import React, { useEffect, useRef, useState } from 'react';
import {
  Volume2,
  Play,
  Square,
  Repeat,
  Upload,
  Copy,
  Check,
  Search,
  Tag,
  X,
  RefreshCw,
} from 'lucide-react';
import { api } from '../api';
import type { AudioAsset } from '../types';

interface Props {
  projectId: string;
  engine: string;
  files: AudioAsset[];
  categories: string[];
  tags: Record<string, string>;
  onRefresh: () => Promise<void>;
  onSaveCategories: (next: string[]) => Promise<void>;
  onSetTag: (relPath: string, category: string) => Promise<void>;
}

function WaveformBar({ src, isPlaying }: { src: string; isPlaying: boolean }) {
  const [peaks, setPeaks] = useState<number[]>([]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(src);
        const buf = await res.arrayBuffer();
        const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        const ctx = new Ctx();
        const decoded = await ctx.decodeAudioData(buf);
        const data = decoded.getChannelData(0);
        const bars = 36;
        const step = Math.max(1, Math.floor(data.length / bars));
        const out: number[] = [];
        for (let i = 0; i < bars; i++) {
          let max = 0;
          const start = i * step;
          const end = Math.min(data.length, start + step);
          for (let j = start; j < end; j += Math.max(1, Math.floor(step / 20))) {
            const v = Math.abs(data[j]);
            if (v > max) max = v;
          }
          out.push(Math.max(0.12, Math.min(1, max)));
        }
        ctx.close().catch(() => {});
        if (!cancelled) setPeaks(out);
      } catch {
        if (!cancelled) setPeaks(Array.from({ length: 28 }, (_, i) => 0.25 + ((i * 19) % 7) * 0.1));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [src]);

  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 2, height: 28, flex: 1, minWidth: 110 }}>
      {(peaks.length ? peaks : Array.from({ length: 28 }, () => 0.2)).map((p, idx) => (
        <div
          key={idx}
          style={{
            flex: 1,
            height: `${Math.round(p * 100)}%`,
            borderRadius: 2,
            background: isPlaying ? 'var(--accent)' : 'var(--border-strong)',
            transition: 'background 0.15s',
          }}
        />
      ))}
    </div>
  );
}

export function SfxBrowser({
  projectId,
  engine,
  files,
  categories,
  tags,
  onRefresh,
  onSaveCategories,
  onSetTag,
}: Props) {
  const [filterCat, setFilterCat] = useState('All');
  const [query, setQuery] = useState('');
  const [playingPath, setPlayingPath] = useState('');
  const [looping, setLooping] = useState(false);
  const [copiedPath, setCopiedPath] = useState('');
  const [uploading, setUploading] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [dragFilePath, setDragFilePath] = useState<string | null>(null);
  const [overCat, setOverCat] = useState<string | null>(null);
  const [addingCat, setAddingCat] = useState(false);
  const [newCat, setNewCat] = useState('');
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    return () => {
      audioRef.current?.pause();
    };
  }, []);

  const togglePlay = (relPath: string) => {
    if (playingPath === relPath && audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
      setPlayingPath('');
      return;
    }
    if (audioRef.current) {
      audioRef.current.pause();
    }
    const url = `/api/projects/${projectId}/asset-file?path=${encodeURIComponent(relPath)}`;
    const audio = new Audio(url);
    audio.loop = looping;
    audio.onended = () => setPlayingPath((cur) => (cur === relPath ? '' : cur));
    audio.play().catch(() => {});
    audioRef.current = audio;
    setPlayingPath(relPath);
  };

  useEffect(() => {
    if (audioRef.current) audioRef.current.loop = looping;
  }, [looping]);

  const uploadAudioFiles = async (fileList: File[], targetCat?: string) => {
    if (!fileList.length) return;
    setUploading(true);
    try {
      const activeCat = targetCat ?? (filterCat !== 'All' ? filterCat : '');
      for (const file of fileList) {
        if (!/\.(wav|ogg|mp3|flac|m4a)$/i.test(file.name)) continue;
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result));
          reader.onerror = () => reject(new Error('Failed to read audio'));
          reader.readAsDataURL(file);
        });
        const res = await api.uploadSfx(projectId, file.name, dataUrl);
        if (activeCat) await onSetTag(res.path, activeCat);
      }
      await onRefresh();
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleAddCat = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newCat.trim();
    if (!clean || categories.includes(clean)) return;
    setNewCat('');
    setAddingCat(false);
    await onSaveCategories([...categories, clean]);
  };

  const copyEnginePath = (relPath: string) => {
    const formatted = engine === 'Godot' ? `res://${relPath}` : relPath;
    navigator.clipboard?.writeText(formatted);
    setCopiedPath(relPath);
    setTimeout(() => setCopiedPath(''), 1600);
  };

  const formatSize = (bytes: number) =>
    bytes < 1024 ? `${bytes} B` : bytes < 1024 * 1024 ? `${(bytes / 1024).toFixed(1)} KB` : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;

  const visible = files.filter((f) => {
    if (filterCat !== 'All' && tags[f.path] !== filterCat) return false;
    const q = query.trim().toLowerCase();
    if (q && !f.name.toLowerCase().includes(q) && !f.path.toLowerCase().includes(q)) return false;
    return true;
  });

  return (
    <div className="page-wrap" style={{ maxWidth: 1120, margin: '0 auto', width: '100%' }}>
      <div className="page-header">
        <h2>
          <span className="icon-box accent">
            <Volume2 size={16} />
          </span>
          SFX & Foley Bank
          <span className="badge">{files.length} audio files</span>
        </h2>

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <button
            className={`btn sm ${looping ? 'primary' : ''}`}
            onClick={() => setLooping((v) => !v)}
            title="Toggle loop playback"
          >
            <Repeat size={13} /> Loop
          </button>
          <button
            className="btn primary sm"
            disabled={uploading}
            onClick={() => fileInputRef.current?.click()}
          >
            <Upload size={13} /> {uploading ? 'Uploading...' : 'Add SFX'}
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".wav,.ogg,.mp3,.flac,.m4a,audio/*"
            multiple
            style={{ display: 'none' }}
            onChange={(e) => e.target.files && uploadAudioFiles(Array.from(e.target.files))}
          />
          <button className="btn ghost sm" onClick={onRefresh}>
            <RefreshCw size={13} />
          </button>
        </div>
      </div>

      {/* Category Pills + Search */}
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
        <div style={{ display: 'flex', gap: 7, flexWrap: 'wrap', alignItems: 'center' }}>
          <button
            className={`pill-filter ${filterCat === 'All' ? 'active' : ''}`}
            onClick={() => setFilterCat('All')}
          >
            All ({files.length})
          </button>
          {categories.map((cat) => (
            <button
              key={cat}
              className={`pill-filter ${filterCat === cat ? 'active' : ''} ${overCat === cat ? 'drag-over' : ''}`}
              onClick={() => setFilterCat(cat)}
              onDragOver={(e) => {
                if (dragFilePath || e.dataTransfer.types.includes('Files')) {
                  e.preventDefault();
                  setOverCat(cat);
                }
              }}
              onDragLeave={() => setOverCat((cur) => (cur === cat ? null : cur))}
              onDrop={(e) => {
                e.preventDefault();
                setOverCat(null);
                if (dragFilePath) {
                  const p = dragFilePath;
                  setDragFilePath(null);
                  onSetTag(p, cat);
                } else if (e.dataTransfer.files?.length) {
                  uploadAudioFiles(Array.from(e.dataTransfer.files), cat);
                }
              }}
              title="Click to filter or drag an SFX item here"
            >
              <span>{cat}</span>
              <span
                onClick={(e) => {
                  e.stopPropagation();
                  if (filterCat === cat) setFilterCat('All');
                  onSaveCategories(categories.filter((c) => c !== cat));
                }}
                style={{ opacity: 0.55, marginLeft: 3, display: 'inline-flex' }}
              >
                <X size={11} />
              </span>
            </button>
          ))}
          {addingCat ? (
            <form onSubmit={handleAddCat} style={{ display: 'flex', gap: 6 }}>
              <input
                className="input"
                dir="auto"
                style={{ width: 135, padding: '4px 8px', fontSize: 12 }}
                placeholder="Category..."
                value={newCat}
                onChange={(e) => setNewCat(e.target.value)}
                autoFocus
              />
              <button className="btn primary sm" type="submit">Add</button>
              <button className="btn ghost sm" type="button" onClick={() => setAddingCat(false)}>Cancel</button>
            </form>
          ) : (
            <button className="btn ghost sm" onClick={() => setAddingCat(true)}>
              <Tag size={12} /> + Category
            </button>
          )}
        </div>

        <div style={{ position: 'relative', width: 220 }}>
          <Search size={13} style={{ position: 'absolute', left: 9, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
          <input
            className="input"
            dir="auto"
            style={{ padding: '5px 10px 5px 28px', fontSize: 12.5 }}
            placeholder="Search SFX..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
      </div>

      {/* Dropzone */}
      <div
        className={`dropzone ${dragOver ? 'drag-over' : ''}`}
        style={{ padding: 14 }}
        onClick={() => fileInputRef.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          if (e.dataTransfer.files?.length) uploadAudioFiles(Array.from(e.dataTransfer.files));
        }}
      >
        <span style={{ fontSize: 12.5 }}>
          Click or Drag & Drop <code>.wav</code>, <code>.ogg</code>, <code>.mp3</code> SFX files here — saved to{' '}
          <code>assets/audio/sfx/</code>
        </span>
      </div>

      {visible.length === 0 ? (
        <div className="empty-state" style={{ padding: '32px 20px' }}>
          No SFX files found in this filter. Drop audio files above or scan your project folder.
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {visible.map((file) => {
            const isPlaying = playingPath === file.path;
            const url = `/api/projects/${projectId}/asset-file?path=${encodeURIComponent(file.path)}`;
            return (
              <div
                key={file.path}
                className="panel-box"
                draggable
                onDragStart={() => setDragFilePath(file.path)}
                onDragEnd={() => setDragFilePath(null)}
                style={{
                  padding: '10px 14px',
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 12,
                  borderColor: isPlaying ? 'var(--accent)' : undefined,
                  cursor: 'grab',
                }}
              >
                <button
                  className={`btn sm ${isPlaying ? 'primary' : ''}`}
                  style={{ width: 34, height: 34, padding: 0, borderRadius: '50%', flexShrink: 0 }}
                  onClick={() => togglePlay(file.path)}
                  title={isPlaying ? 'Stop' : 'Play'}
                >
                  {isPlaying ? <Square size={13} /> : <Play size={14} />}
                </button>

                <div style={{ minWidth: 0, width: 230, flexShrink: 0 }}>
                  <div style={{ fontWeight: 600, fontSize: 13, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {file.name}
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--text-muted)', fontFamily: 'var(--font-mono)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {file.path}
                  </div>
                </div>

                <WaveformBar src={url} isPlaying={isPlaying} />

                <span className="badge">{file.ext}</span>
                <span style={{ fontSize: 11.5, color: 'var(--text-muted)', fontFamily: 'var(--font-mono)', width: 58, textAlign: 'right' }}>
                  {formatSize(file.size)}
                </span>

                <select
                  className="select"
                  style={{ width: 120, padding: '4px 7px', fontSize: 12 }}
                  value={tags[file.path] || ''}
                  onChange={(e) => onSetTag(file.path, e.target.value)}
                >
                  <option value="">Untagged</option>
                  {categories.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>

                <button
                  className="btn ghost sm"
                  onClick={() => copyEnginePath(file.path)}
                  title={engine === 'Godot' ? `Copy res://${file.path}` : `Copy ${file.path}`}
                >
                  {copiedPath === file.path ? <Check size={13} style={{ color: 'var(--green)' }} /> : <Copy size={13} />}
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
