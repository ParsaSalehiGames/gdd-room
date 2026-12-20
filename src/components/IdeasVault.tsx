import React, { useState } from 'react';
import { Lightbulb, Plus, Trash2, ArrowUpRight, Tag, X, GripVertical, Pencil, Check, ImagePlus } from 'lucide-react';
import { api } from '../api';
import type { IdeaItem } from '../types';
import type { LightboxImage } from './LightboxModal';

interface Props {
  projectId: string;
  ideas: IdeaItem[];
  ideaImages: Record<string, string>;
  categories: string[];
  onSave: (next: IdeaItem[]) => Promise<void>;
  onSaveCategories: (next: string[]) => Promise<void>;
  onSetIdeaImage: (ideaTitle: string, relPath: string) => Promise<void>;
  onPromoteToTask: (idea: IdeaItem) => Promise<void>;
  onOpenLightbox: (images: LightboxImage[], index: number) => void;
}

export function IdeasVault({
  projectId,
  ideas,
  ideaImages,
  categories,
  onSave,
  onSaveCategories,
  onSetIdeaImage,
  onPromoteToTask,
  onOpenLightbox,
}: Props) {
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState(categories[0] || 'Mechanic');
  const [notes, setNotes] = useState('');
  const [draftImage, setDraftImage] = useState('');
  const [formDragOver, setFormDragOver] = useState(false);
  const [overCardId, setOverCardId] = useState<string | null>(null);
  const [filter, setFilter] = useState('All');

  const [addingCat, setAddingCat] = useState(false);
  const [newCat, setNewCat] = useState('');
  const [dragIdeaId, setDragIdeaId] = useState<string | null>(null);
  const [overCat, setOverCat] = useState<string | null>(null);

  const [editing, setEditing] = useState<IdeaItem | null>(null);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    const cleanTitle = title.trim();
    const item: IdeaItem = {
      id: Math.random().toString(36).slice(2, 9),
      title: cleanTitle,
      category: category || categories[0] || 'General',
      notes: notes.trim(),
      createdAt: new Date().toISOString().slice(0, 10),
    };
    const imgToAttach = draftImage;
    setTitle('');
    setNotes('');
    setDraftImage('');
    await onSave([item, ...ideas]);
    if (imgToAttach) {
      await onSetIdeaImage(cleanTitle, imgToAttach);
    }
  };

  const uploadDraftImage = (file?: File) => {
    if (!file) return;
    const isImg = file.type.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp)$/i.test(file.name);
    if (!isImg) return;
    const reader = new FileReader();
    reader.onload = async () => {
      if (typeof reader.result === 'string') {
        const res = await api.uploadAsset(projectId, file.name || `idea-${Date.now()}.png`, reader.result);
        setDraftImage(res.path);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleCommitEdit = async () => {
    if (!editing || !editing.title.trim()) return;
    const updated = { ...editing, title: editing.title.trim(), notes: editing.notes.trim() };
    setEditing(null);
    await onSave(ideas.map((i) => (i.id === updated.id ? updated : i)));
  };

  const handleDelete = async (id: string) => {
    await onSave(ideas.filter((i) => i.id !== id));
  };

  const handleAddCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newCat.trim();
    if (!clean || categories.includes(clean)) return;
    const next = [...categories, clean];
    setNewCat('');
    setAddingCat(false);
    setCategory(clean);
    await onSaveCategories(next);
  };

  const handleRemoveCategory = async (cat: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (categories.length <= 1) return;
    const next = categories.filter((c) => c !== cat);
    if (filter === cat) setFilter('All');
    if (category === cat) setCategory(next[0]);
    await onSaveCategories(next);
  };

  const handleDropOnCategory = async (targetCat: string) => {
    setOverCat(null);
    if (!dragIdeaId || targetCat === 'All') {
      setDragIdeaId(null);
      return;
    }
    const next = ideas.map((idea) =>
      idea.id === dragIdeaId ? { ...idea, category: targetCat } : idea
    );
    setDragIdeaId(null);
    await onSave(next);
  };

  const handleUploadIdeaImage = (ideaTitle: string, file?: File) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      if (typeof reader.result === 'string') {
        const res = await api.uploadAsset(projectId, file.name, reader.result);
        await onSetIdeaImage(ideaTitle, res.path);
      }
    };
    reader.readAsDataURL(file);
  };

  const visible = filter === 'All' ? ideas : ideas.filter((i) => i.category === filter);

  return (
    <div className="page-wrap" style={{ maxWidth: 1060, margin: '0 auto', width: '100%' }}>
      <div className="page-header">
        <h2>
          <span className="icon-box amber">
            <Lightbulb size={16} />
          </span>
          Ideas Vault
          <span className="badge">IDEAS.md</span>
        </h2>

        {addingCat ? (
          <form onSubmit={handleAddCategory} style={{ display: 'flex', gap: 6 }}>
            <input
              className="input"
              dir="auto"
              style={{ width: 170, padding: '6px 10px' }}
              placeholder="New category..."
              value={newCat}
              onChange={(e) => setNewCat(e.target.value)}
              autoFocus
            />
            <button className="btn primary sm" type="submit">
              Add
            </button>
            <button className="btn ghost sm" type="button" onClick={() => setAddingCat(false)}>
              Cancel
            </button>
          </form>
        ) : (
          <button className="btn sm" onClick={() => setAddingCat(true)}>
            <Tag size={13} /> + Add Category
          </button>
        )}
      </div>

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <button
          className={`pill-filter ${filter === 'All' ? 'active' : ''}`}
          onClick={() => setFilter('All')}
        >
          All ({ideas.length})
        </button>
        {categories.map((cat) => (
          <button
            key={cat}
            className={`pill-filter ${filter === cat ? 'active' : ''} ${overCat === cat ? 'drag-over' : ''}`}
            onClick={() => setFilter(cat)}
            onDragOver={(e) => {
              e.preventDefault();
              setOverCat(cat);
            }}
            onDragLeave={() => setOverCat((cur) => (cur === cat ? null : cur))}
            onDrop={(e) => {
              e.preventDefault();
              handleDropOnCategory(cat);
            }}
            title="Click to filter or drop an idea card here to move it"
          >
            <span>{cat}</span>
            {categories.length > 1 && (
              <span
                onClick={(e) => handleRemoveCategory(cat, e)}
                style={{ opacity: 0.55, display: 'inline-flex', marginLeft: 2 }}
                title="Remove category"
              >
                <X size={11} />
              </span>
            )}
          </button>
        ))}
      </div>

      <form
        className="panel-box"
        style={{
          borderColor: formDragOver ? 'var(--accent)' : undefined,
          background: formDragOver ? 'var(--accent-soft)' : undefined,
        }}
        onSubmit={handleAdd}
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes('Files')) {
            e.preventDefault();
            setFormDragOver(true);
          }
        }}
        onDragLeave={() => setFormDragOver(false)}
        onDrop={(e) => {
          if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
            e.preventDefault();
            setFormDragOver(false);
            uploadDraftImage(e.dataTransfer.files[0]);
          }
        }}
      >
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 170px auto', gap: 10 }}>
          <input
            className="input"
            dir="auto"
            placeholder="Capture a mechanic, enemy, lore, or audio idea..."
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            required
          />
          <select className="select" value={category} onChange={(e) => setCategory(e.target.value)}>
            {categories.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
          <button className="btn primary" type="submit">
            <Plus size={14} /> Add Idea
          </button>
        </div>
        <textarea
          className="textarea"
          dir="auto"
          rows={2}
          placeholder="Extra notes, references, or drag & drop an image onto this box..."
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
        />
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <label className="btn sm" style={{ cursor: 'pointer' }}>
            <ImagePlus size={13} /> Drop or Attach Image
            <input
              type="file"
              accept="image/*"
              style={{ display: 'none' }}
              onChange={(e) => uploadDraftImage(e.target.files?.[0])}
            />
          </label>
          {draftImage && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <img
                src={`/api/projects/${projectId}/asset-file?path=${encodeURIComponent(draftImage)}`}
                alt="draft"
                style={{ width: 44, height: 30, objectFit: 'cover', borderRadius: 6, border: '1px solid var(--border)' }}
              />
              <button type="button" className="btn ghost danger sm" onClick={() => setDraftImage('')}>
                <X size={12} />
              </button>
            </div>
          )}
        </div>
      </form>

      {visible.length === 0 ? (
        <div className="empty-state" style={{ padding: '32px 20px' }}>
          No ideas in this category yet. Tip: drag any idea card onto a category pill above to move it.
        </div>
      ) : (
        <div className="ideas-grid">
          {visible.map((idea) => {
            const isEditing = editing?.id === idea.id;
            return (
              <div
                key={idea.id}
                className="idea-card"
                style={{
                  borderColor: overCardId === idea.id ? 'var(--accent)' : undefined,
                  background: overCardId === idea.id ? 'var(--accent-soft)' : undefined,
                }}
                draggable={!isEditing}
                onDragStart={() => !isEditing && setDragIdeaId(idea.id)}
                onDragEnd={() => {
                  setDragIdeaId(null);
                  setOverCat(null);
                }}
                onDragOver={(e) => {
                  if (e.dataTransfer.types.includes('Files')) {
                    e.preventDefault();
                    e.stopPropagation();
                    setOverCardId(idea.id);
                  }
                }}
                onDragLeave={() => setOverCardId((cur) => (cur === idea.id ? null : cur))}
                onDrop={(e) => {
                  if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
                    e.preventDefault();
                    e.stopPropagation();
                    setOverCardId(null);
                    handleUploadIdeaImage(idea.title, e.dataTransfer.files[0]);
                  }
                }}
                onDoubleClick={() => !isEditing && setEditing({ ...idea })}
              >
                {isEditing ? (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    <input
                      className="input"
                      dir="auto"
                      value={editing.title}
                      onChange={(e) => setEditing({ ...editing, title: e.target.value })}
                      autoFocus
                    />
                    <select
                      className="select"
                      value={editing.category}
                      onChange={(e) => setEditing({ ...editing, category: e.target.value })}
                    >
                      {categories.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                    <textarea
                      className="textarea"
                      dir="auto"
                      rows={3}
                      value={editing.notes}
                      onChange={(e) => setEditing({ ...editing, notes: e.target.value })}
                    />
                    <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6 }}>
                      <button className="btn ghost sm" onClick={() => setEditing(null)}>
                        Cancel
                      </button>
                      <button className="btn primary sm" onClick={handleCommitEdit}>
                        <Check size={12} /> Save
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <GripVertical size={13} style={{ color: 'var(--text-muted)' }} />
                        <span className="badge accent">{idea.category}</span>
                      </div>
                      <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>{idea.createdAt}</span>
                    </div>
                    {ideaImages[idea.title] && (
                      <div className="card-media-wrap">
                        <img
                          src={`/api/projects/${projectId}/asset-file?path=${encodeURIComponent(ideaImages[idea.title])}`}
                          alt={idea.title}
                          style={{ cursor: 'zoom-in' }}
                          onClick={(e) => {
                            e.stopPropagation();
                            onOpenLightbox(
                              [
                                {
                                  src: `/api/projects/${projectId}/asset-file?path=${encodeURIComponent(ideaImages[idea.title])}`,
                                  title: idea.title,
                                  relPath: ideaImages[idea.title],
                                },
                              ],
                              0
                            );
                          }}
                        />
                        <button
                          className="card-media-remove"
                          title="Remove image"
                          onClick={() => onSetIdeaImage(idea.title, '')}
                        >
                          <X size={11} />
                        </button>
                      </div>
                    )}
                    <div style={{ fontWeight: 600, fontSize: 14.5, overflowWrap: 'anywhere' }}>
                      {idea.title}
                    </div>
                    {idea.notes && <p className="idea-card-notes">{idea.notes}</p>}
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        marginTop: 'auto',
                        paddingTop: 10,
                        borderTop: '1px solid var(--border)',
                      }}
                    >
                      <div style={{ display: 'flex', gap: 4 }}>
                        <label
                          className="btn ghost sm"
                          style={{ cursor: 'pointer', padding: '4px 6px' }}
                          title="Attach reference image"
                        >
                          <ImagePlus size={13} />
                          <input
                            type="file"
                            accept="image/*"
                            style={{ display: 'none' }}
                            onChange={(e) => handleUploadIdeaImage(idea.title, e.target.files?.[0])}
                          />
                        </label>
                        <button
                          className="btn ghost sm"
                          title="Edit idea"
                          onClick={() => setEditing({ ...idea })}
                        >
                          <Pencil size={13} />
                        </button>
                        <button
                          className="btn ghost danger sm"
                          title="Delete idea"
                          onClick={() => handleDelete(idea.id)}
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                      <button
                        className="btn sm"
                        title="Add to Kanban first column"
                        onClick={() => onPromoteToTask(idea)}
                      >
                        Send to Kanban <ArrowUpRight size={13} />
                      </button>
                    </div>
                  </>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
