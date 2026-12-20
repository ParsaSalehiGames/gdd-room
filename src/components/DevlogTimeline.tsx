import React, { useEffect, useState } from 'react';
import { BookOpen, Plus, Trash2, ImagePlus, ClipboardPaste, X } from 'lucide-react';
import { api } from '../api';
import type { DevlogEntry } from '../types';
import type { LightboxImage } from './LightboxModal';

interface Props {
  projectId: string;
  entries: DevlogEntry[];
  onSave: (next: DevlogEntry[]) => Promise<void>;
  onOpenLightbox: (images: LightboxImage[], index: number) => void;
}

const TAGS = ['Milestone', 'Feature', 'Art', 'Bugfix', 'Playtest', 'Audio'];

export function DevlogTimeline({ projectId, entries, onSave, onOpenLightbox }: Props) {
  const [title, setTitle] = useState('');
  const [tag, setTag] = useState('Milestone');
  const [body, setBody] = useState('');
  const [image, setImage] = useState('');
  const [uploading, setUploading] = useState(false);

  const uploadScreenshot = async (file: File) => {
    setUploading(true);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error('Failed to read screenshot'));
        reader.readAsDataURL(file);
      });
      const res = await api.uploadAsset(projectId, file.name || `devlog-${Date.now()}.png`, dataUrl);
      setImage(res.path);
    } finally {
      setUploading(false);
    }
  };

  // Allow instant Ctrl+V screenshot paste right into the new devlog entry!
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of Array.from(items)) {
        if (item.type.startsWith('image/')) {
          const f = item.getAsFile();
          if (f) {
            e.preventDefault();
            uploadScreenshot(f);
            return;
          }
        }
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [projectId]);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    const item: DevlogEntry = {
      id: Math.random().toString(36).slice(2, 9),
      date: new Date().toISOString().slice(0, 10),
      tag,
      title: title.trim(),
      image,
      body: body.trim(),
    };
    setTitle('');
    setBody('');
    setImage('');
    await onSave([item, ...entries]);
  };

  const handleDelete = async (id: string) => {
    await onSave(entries.filter((e) => e.id !== id));
  };

  return (
    <div className="page-wrap" style={{ maxWidth: 920, margin: '0 auto', width: '100%' }}>
      <div className="page-header">
        <h2>
          <span className="icon-box accent">
            <BookOpen size={16} />
          </span>
          Devlog Timeline
          <span className="badge">DEVLOG.md</span>
        </h2>
        <span className="badge green">
          <ClipboardPaste size={12} /> Ctrl+V pastes screenshot
        </span>
      </div>

      <form className="panel-box" onSubmit={handleAdd}>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 150px auto', gap: 10 }}>
          <input
            className="input"
            dir="auto"
            placeholder="What did you build or test today?"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            required
          />
          <select className="select" value={tag} onChange={(e) => setTag(e.target.value)}>
            {TAGS.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
          <button className="btn primary" type="submit">
            <Plus size={14} /> Log Entry
          </button>
        </div>

        <textarea
          className="textarea"
          dir="auto"
          rows={3}
          placeholder="Notes, wins, blockers, or paste a screenshot with Ctrl+V..."
          value={body}
          onChange={(e) => setBody(e.target.value)}
        />

        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <label className="btn sm" style={{ cursor: 'pointer' }}>
            <ImagePlus size={13} /> {uploading ? 'Uploading...' : 'Attach Screenshot'}
            <input
              type="file"
              accept="image/*"
              style={{ display: 'none' }}
              onChange={(e) => e.target.files?.[0] && uploadScreenshot(e.target.files[0])}
            />
          </label>
          {image && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <img
                src={`/api/projects/${projectId}/asset-file?path=${encodeURIComponent(image)}`}
                alt="preview"
                style={{ width: 48, height: 32, objectFit: 'cover', borderRadius: 6, border: '1px solid var(--border)' }}
              />
              <button type="button" className="btn ghost danger sm" onClick={() => setImage('')}>
                <X size={12} />
              </button>
            </div>
          )}
        </div>
      </form>

      {entries.length === 0 ? (
        <div className="empty-state" style={{ padding: '32px 20px' }}>
          No devlog entries yet. Log your daily progress and paste screenshots with <strong>Ctrl+V</strong>.
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {entries.map((entry) => (
            <div key={entry.id} className="panel-box" style={{ gap: 10 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span className="badge accent">{entry.tag}</span>
                  <strong style={{ fontSize: 15 }}>{entry.title}</strong>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span style={{ fontSize: 12, color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>
                    {entry.date}
                  </span>
                  <button
                    className="btn ghost danger sm"
                    title="Delete entry"
                    onClick={() => handleDelete(entry.id)}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>

              {entry.image && (
                <div style={{ maxWidth: 540, borderRadius: 10, overflow: 'hidden', border: '1px solid var(--border)' }}>
                  <img
                    src={`/api/projects/${projectId}/asset-file?path=${encodeURIComponent(entry.image)}`}
                    alt={entry.title}
                    style={{ width: '100%', display: 'block', cursor: 'zoom-in' }}
                    onClick={() =>
                      onOpenLightbox(
                        [
                          {
                            src: `/api/projects/${projectId}/asset-file?path=${encodeURIComponent(entry.image)}`,
                            title: entry.title,
                            relPath: entry.image,
                          },
                        ],
                        0
                      )
                    }
                  />
                </div>
              )}

              {entry.body && (
                <div style={{ fontSize: 13.5, color: 'var(--text-secondary)', whiteSpace: 'pre-wrap', unicodeBidi: 'plaintext' }}>
                  {entry.body}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
