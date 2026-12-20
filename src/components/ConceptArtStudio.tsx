import React, { useEffect, useRef, useState } from 'react';
import {
  ImagePlus,
  Sparkles,
  Copy,
  Check,
  KeyRound,
  RefreshCw,
  Upload,
  Trash2,
  Star,
  ExternalLink,
  Download,
  ClipboardPaste,
  Layers,
  X,
  Tag,
  RotateCcw,
} from 'lucide-react';
import { api } from '../api';
import type { ConceptArtAsset, EnvStatus, TrashedAsset } from '../types';
import type { LightboxImage } from './LightboxModal';

interface Props {
  projectId: string;
  assets: ConceptArtAsset[];
  artCategories: string[];
  assetCategories: Record<string, string>;
  coverImage: string;
  envStatus: EnvStatus | null;
  onRefresh: () => Promise<void>;
  onSaveArtCategories: (next: string[]) => Promise<void>;
  onSetAssetCategory: (relPath: string, category: string) => Promise<void>;
  onSetCover: (relPath: string) => Promise<void>;
  onOpenSettings: () => void;
  onOpenLightbox: (images: LightboxImage[], index: number) => void;
  onRegisterUndo?: (entry: { label: string; undo: () => Promise<void>; redo: () => Promise<void> }) => void;
}

const IMAGE_MODELS = [
  { id: 'gemini-2.5-flash-image', label: 'Nano Banana (gemini-2.5-flash-image)' },
  { id: 'gemini-3.1-flash-image-preview', label: 'Nano Banana 2 / 3.1 Flash (gemini-3.1-flash-image-preview)' },
  { id: 'gemini-3-pro-image-preview', label: 'Nano Banana Pro / 3 (Paid API — gemini-3-pro-image-preview)' },
  { id: '__custom__', label: 'Custom Model ID...' },
];

const STYLE_PRESETS = [
  'None',
  'PS1 Retro Horror Low-Poly',
  'Pixel Art 16-bit Game Sprite',
  'Painterly Environment Concept Art',
  'Isometric Game Diorama',
  'Stylized Cel-Shaded Character Sheet',
  'Top-Down Level Blueprint',
];

export function ConceptArtStudio({
  projectId,
  assets,
  artCategories,
  assetCategories,
  coverImage,
  envStatus,
  onRefresh,
  onSaveArtCategories,
  onSetAssetCategory,
  onSetCover,
  onOpenSettings,
  onOpenLightbox,
  onRegisterUndo,
}: Props) {
  const [prompt, setPrompt] = useState('');
  const [filterCat, setFilterCat] = useState('All');
  const [addingCat, setAddingCat] = useState(false);
  const [newCat, setNewCat] = useState('');
  const [dragAssetPath, setDragAssetPath] = useState<string | null>(null);
  const [overCat, setOverCat] = useState<string | null>(null);
  const [model, setModel] = useState(IMAGE_MODELS[0].id);
  const [customModel, setCustomModel] = useState('gemini-3-pro-image-preview');
  const [style, setStyle] = useState(STYLE_PRESETS[3]);
  const [refPaths, setRefPaths] = useState<string[]>([]);
  const [generating, setGenerating] = useState(false);
  const [showApiBox, setShowApiBox] = useState(false);
  const [uploading, setUploading] = useState(false);

  const openEmbeddedGemini = () => {
    const w = window as unknown as {
      chrome?: { webview?: { postMessage: (msg: unknown) => void } };
    };
    if (w.chrome?.webview) {
      w.chrome.webview.postMessage({ action: 'openWebPanel', url: 'https://gemini.google.com/app' });
    } else {
      api.openWebApp('gemini');
    }
  };
  const [importing, setImporting] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [error, setError] = useState('');
  const [lastSaved, setLastSaved] = useState('');
  const [copiedPath, setCopiedPath] = useState('');
  const [confirmDeletePath, setConfirmDeletePath] = useState<string | null>(null);
  const [showTrash, setShowTrash] = useState(false);
  const [trashItems, setTrashItems] = useState<TrashedAsset[]>([]);
  const [lastTrashed, setLastTrashed] = useState<{ item: TrashedAsset; wasCover: boolean } | null>(null);
  const [confirmPermDeleteId, setConfirmPermDeleteId] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const refInputRef = useRef<HTMLInputElement | null>(null);

  const refreshTrash = async () => {
    try {
      setTrashItems(await api.listTrashedAssets(projectId));
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    void refreshTrash();
  }, [projectId]);

  const hasGeminiKey = Boolean(envStatus?.GEMINI_API_KEY?.isSet);

  const uploadFileObjects = async (files: File[], addToRefs = false, targetCategory?: string) => {
    if (!files.length) return;
    setUploading(true);
    setError('');
    setLastSaved('');
    try {
      let uploadedCount = 0;
      const newPaths: string[] = [];
      const activeCat = targetCategory ?? (filterCat !== 'All' ? filterCat : '');
      for (const file of files) {
        const isImg =
          file.type.startsWith('image/') ||
          /\.(png|jpe?g|webp|gif|bmp|svg)$/i.test(file.name);
        if (!isImg) continue;
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result));
          reader.onerror = () => reject(new Error('Failed to read image'));
          reader.readAsDataURL(file);
        });
        const name = file.name || `pasted-${Date.now()}.png`;
        const res = await api.uploadAsset(projectId, name, dataUrl);
        newPaths.push(res.path);
        if (activeCat) {
          await onSetAssetCategory(res.path, activeCat);
        }
        setLastSaved(res.path);
        uploadedCount++;
      }
      if (uploadedCount === 0) {
        setError('No valid image files found (PNG, JPG, WEBP, GIF).');
      } else {
        if (addToRefs) {
          setRefPaths((prev) => Array.from(new Set([...prev, ...newPaths])).slice(0, 4));
        }
        await onRefresh();
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
      if (refInputRef.current) refInputRef.current.value = '';
    }
  };

  // Global Ctrl+V clipboard image paste right into assets/concept-art/
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      const imgFiles: File[] = [];
      for (const item of Array.from(items)) {
        if (item.type.startsWith('image/')) {
          const file = item.getAsFile();
          if (file) imgFiles.push(file);
        }
      }
      if (imgFiles.length > 0) {
        e.preventDefault();
        uploadFileObjects(imgFiles, false);
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [projectId, filterCat]);

  const handleImportDownload = async () => {
    setImporting(true);
    setError('');
    setLastSaved('');
    try {
      const res = await api.importLatestDownload(projectId);
      if (filterCat !== 'All') {
        await onSetAssetCategory(res.path, filterCat);
      }
      setLastSaved(`Imported "${res.originalName}" -> ${res.path}`);
      await onRefresh();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setImporting(false);
    }
  };

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!prompt.trim() || generating) return;
    setError('');
    setLastSaved('');
    setGenerating(true);
    try {
      const chosenModel = model === '__custom__' ? customModel.trim() : model;
      const res = await api.generateImage(projectId, {
        prompt: prompt.trim(),
        model: chosenModel || 'gemini-2.5-flash-image',
        style,
        referencePaths: refPaths,
      });
      setLastSaved(res.path);
      setPrompt('');
      await onRefresh();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setGenerating(false);
    }
  };

  const toggleRefPath = (relPath: string) => {
    setRefPaths((prev) => {
      if (prev.includes(relPath)) return prev.filter((p) => p !== relPath);
      if (prev.length >= 4) return [...prev.slice(1), relPath];
      return [...prev, relPath];
    });
  };

  const handleRestoreTrash = async (item: TrashedAsset, restoreCover = false) => {
    setError('');
    try {
      const res = await api.restoreTrashedAsset(projectId, item.id);
      if (res.category) {
        await onSetAssetCategory(res.path, res.category);
      }
      if (restoreCover) {
        await onSetCover(res.path);
      }
      if (lastTrashed?.item.id === item.id) setLastTrashed(null);
      setLastSaved(`Restored "${item.name}"`);
      await Promise.all([onRefresh(), refreshTrash()]);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const handleConfirmDelete = async () => {
    if (!confirmDeletePath) return;
    const relPath = confirmDeletePath;
    setConfirmDeletePath(null);
    setError('');
    try {
      const prevCategory = assetCategories[relPath] || '';
      const wasCover = coverImage === relPath;
      const res = await api.deleteAsset(projectId, relPath, prevCategory);
      setRefPaths((prev) => prev.filter((p) => p !== relPath));
      if (wasCover) await onSetCover('');
      setLastTrashed({ item: res.trashItem, wasCover });
      setLastSaved('');
      await Promise.all([onRefresh(), refreshTrash()]);

      onRegisterUndo?.({
        label: `Delete ${res.trashItem.name}`,
        undo: async () => {
          const restored = await api.restoreTrashedAsset(projectId, res.trashItem.id);
          if (restored.category) await onSetAssetCategory(restored.path, restored.category);
          if (wasCover) await onSetCover(restored.path);
          setLastTrashed(null);
          await Promise.all([onRefresh(), refreshTrash()]);
        },
        redo: async () => {
          const re = await api.deleteAsset(projectId, relPath, prevCategory);
          if (wasCover) await onSetCover('');
          setLastTrashed({ item: re.trashItem, wasCover });
          await Promise.all([onRefresh(), refreshTrash()]);
        },
      });
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const handlePermanentDelete = async (trashId: string) => {
    try {
      await api.permanentlyDeleteTrashItem(projectId, trashId);
      setConfirmPermDeleteId(null);
      await refreshTrash();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const handleAddCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newCat.trim();
    if (!clean || artCategories.includes(clean)) return;
    setNewCat('');
    setAddingCat(false);
    await onSaveArtCategories([...artCategories, clean]);
  };

  const handleRemoveCategory = async (cat: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (filterCat === cat) setFilterCat('All');
    await onSaveArtCategories(artCategories.filter((c) => c !== cat));
  };

  const handleDropOnCategory = async (targetCat: string) => {
    setOverCat(null);
    if (!dragAssetPath || targetCat === 'All') {
      setDragAssetPath(null);
      return;
    }
    const p = dragAssetPath;
    setDragAssetPath(null);
    await onSetAssetCategory(p, targetCat);
  };

  const visibleAssets =
    filterCat === 'All'
      ? assets
      : assets.filter((a) => assetCategories[a.path] === filterCat);

  const copyPath = (p: string) => {
    navigator.clipboard?.writeText(p);
    setCopiedPath(p);
    setTimeout(() => setCopiedPath(''), 1800);
  };

  return (
    <div className="page-wrap" style={{ maxWidth: 1080, margin: '0 auto', width: '100%' }}>
      <div className="page-header">
        <h2>
          <span className="icon-box violet">
            <ImagePlus size={16} />
          </span>
          Concept Art & Moodboard
        </h2>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn primary sm"
            onClick={openEmbeddedGemini}
            title="Opens Gemini Web directly inside the GDD Room right panel"
          >
            <ExternalLink size={13} /> Open Gemini Panel
          </button>
          <button
            type="button"
            className="btn sm"
            disabled={importing}
            onClick={handleImportDownload}
            title="Imports the newest image from your Windows Downloads folder"
          >
            <Download size={13} /> {importing ? 'Importing...' : 'Import Latest Download'}
          </button>
          <button
            type="button"
            className="btn sm"
            disabled={uploading}
            onClick={() => fileInputRef.current?.click()}
          >
            <Upload size={13} /> {uploading ? 'Uploading...' : 'Add Image'}
          </button>
          <button
            type="button"
            className={`btn sm ${showApiBox ? 'primary' : 'ghost'}`}
            onClick={() => setShowApiBox((v) => !v)}
            title="Toggle Nano Banana API Generator (requires paid API billing)"
          >
            <Sparkles size={13} /> API Mode
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            multiple
            style={{ display: 'none' }}
            onChange={(e) => e.target.files && uploadFileObjects(Array.from(e.target.files), false)}
          />
          <button
            type="button"
            className={`btn sm ${showTrash ? 'primary' : 'ghost'}`}
            onClick={() => {
              setShowTrash((v) => !v);
              void refreshTrash();
            }}
            title="Trash Bin — restore deleted concept art"
          >
            <Trash2 size={13} /> Trash{trashItems.length > 0 ? ` (${trashItems.length})` : ''}
          </button>
          <button className="btn ghost sm" onClick={onRefresh}>
            <RefreshCw size={13} />
          </button>
        </div>
      </div>

      {/* Clickable + Drag & Drop + Ctrl+V Paste Zone */}
      <div
        className={`dropzone ${dragOver ? 'drag-over' : ''}`}
        onClick={() => fileInputRef.current?.click()}
        onDragEnter={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setDragOver(true);
        }}
        onDragOver={(e) => {
          e.preventDefault();
          e.stopPropagation();
          e.dataTransfer.dropEffect = 'copy';
          setDragOver(true);
        }}
        onDragLeave={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setDragOver(false);
        }}
        onDrop={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setDragOver(false);
          if (e.dataTransfer.files) uploadFileObjects(Array.from(e.dataTransfer.files), false);
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'center', gap: 10, marginBottom: 6 }}>
          <Upload size={18} style={{ color: 'var(--accent)' }} />
          <ClipboardPaste size={18} style={{ color: 'var(--green)' }} />
        </div>
        <div style={{ fontSize: 13.5, fontWeight: 600 }}>
          {uploading
            ? 'Saving image to project...'
            : 'Click to upload, Drag & Drop, or press Ctrl+V to paste directly from Gemini Web'}
        </div>
        <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>
          Copy any image in Gemini Web → press <strong>Ctrl+V</strong> here → auto-saved into{' '}
          <code>assets/concept-art/</code>
        </div>
      </div>

      {error && <div className="error-banner">{error}</div>}
      {lastTrashed && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
            padding: '8px 12px',
            borderRadius: 10,
            background: 'var(--bg-subtle)',
            border: '1px solid var(--amber)',
            fontSize: 12.5,
          }}
        >
          <span>
            Moved <strong>{lastTrashed.item.name}</strong> to Trash (safe even after Git push).
          </span>
          <div style={{ display: 'flex', gap: 6 }}>
            <button
              type="button"
              className="btn primary sm"
              onClick={() => handleRestoreTrash(lastTrashed.item, lastTrashed.wasCover)}
            >
              <RotateCcw size={12} /> Undo
            </button>
            <button type="button" className="btn ghost sm" onClick={() => setLastTrashed(null)}>
              <X size={12} />
            </button>
          </div>
        </div>
      )}
      {lastSaved && (
        <div className="badge green" style={{ alignSelf: 'flex-start' }}>
          <Check size={13} /> Saved: {lastSaved}
        </div>
      )}

      {/* Trash Bin Drawer */}
      {showTrash && (
        <div className="panel-box" style={{ gap: 10 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <strong style={{ fontSize: 13, display: 'flex', alignItems: 'center', gap: 6 }}>
              <Trash2 size={14} /> Trash Bin ({trashItems.length})
            </strong>
            <button type="button" className="btn ghost sm" onClick={() => setShowTrash(false)}>
              <X size={13} />
            </button>
          </div>
          {trashItems.length === 0 ? (
            <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
              Trash is empty. Deleted images stay here safely so you can restore them anytime.
            </div>
          ) : (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 10 }}>
              {trashItems.map((item) => (
                <div
                  key={item.id}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                    padding: 8,
                    borderRadius: 8,
                    background: 'var(--bg-subtle)',
                    border: '1px solid var(--border)',
                  }}
                >
                  <img
                    src={`/api/projects/${projectId}/assets/trash/${encodeURIComponent(item.id)}/file`}
                    alt={item.name}
                    style={{ width: 44, height: 44, borderRadius: 6, objectFit: 'cover', flexShrink: 0 }}
                  />
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div
                      style={{
                        fontSize: 12,
                        fontWeight: 600,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                      title={item.originalPath}
                    >
                      {item.name}
                    </div>
                    <div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                      {new Date(item.deletedAt).toLocaleString()}
                      {item.category ? ` · ${item.category}` : ''}
                    </div>
                    <div style={{ display: 'flex', gap: 4, marginTop: 4 }}>
                      <button
                        type="button"
                        className="btn primary sm"
                        style={{ padding: '2px 7px', fontSize: 11 }}
                        onClick={() => handleRestoreTrash(item)}
                      >
                        <RotateCcw size={11} /> Restore
                      </button>
                      {confirmPermDeleteId === item.id ? (
                        <button
                          type="button"
                          className="btn sm"
                          style={{ padding: '2px 7px', fontSize: 11, color: 'var(--red)' }}
                          onClick={() => handlePermanentDelete(item.id)}
                        >
                          Confirm?
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="btn ghost danger sm"
                          style={{ padding: '2px 6px', fontSize: 11 }}
                          title="Delete permanently"
                          onClick={() => setConfirmPermDeleteId(item.id)}
                        >
                          <Trash2 size={11} />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Collapsible Nano Banana API Generator + Reference Images */}
      {showApiBox && (
      <form className="panel-box" onSubmit={handleGenerate}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 600, fontSize: 13.5 }}>
            <Sparkles size={15} style={{ color: 'var(--accent)' }} /> Generate with Nano Banana API
          </div>
          <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            <button
              type="button"
              className="btn sm"
              onClick={() => refInputRef.current?.click()}
              title="Upload a reference image for style/character consistency"
            >
              <Layers size={13} /> + Reference Image ({refPaths.length}/4)
            </button>
            <input
              ref={refInputRef}
              type="file"
              accept="image/*"
              multiple
              style={{ display: 'none' }}
              onChange={(e) => e.target.files && uploadFileObjects(Array.from(e.target.files), true)}
            />
            {!hasGeminiKey && (
              <button type="button" className="btn sm" style={{ color: 'var(--amber)' }} onClick={onOpenSettings}>
                <KeyRound size={12} /> Connect Key
              </button>
            )}
          </div>
        </div>

        {/* Attached Reference Images Strip */}
        {refPaths.length > 0 && (
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
            {refPaths.map((rp) => (
              <div
                key={rp}
                style={{
                  position: 'relative',
                  width: 68,
                  height: 68,
                  borderRadius: 8,
                  overflow: 'hidden',
                  border: '1.5px solid var(--accent)',
                }}
              >
                <img
                  src={`/api/projects/${projectId}/asset-file?path=${encodeURIComponent(rp)}`}
                  alt="ref"
                  style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                />
                <button
                  type="button"
                  className="card-media-remove"
                  style={{ top: 2, right: 2, padding: 2 }}
                  onClick={() => toggleRefPath(rp)}
                  title="Remove reference"
                >
                  <X size={10} />
                </button>
              </div>
            ))}
            <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
              Sent as visual reference to Nano Banana
            </span>
          </div>
        )}

        <textarea
          className="textarea"
          dir="auto"
          rows={2}
          placeholder="Describe a character, creature, prop, or environment mood (tip: click 'Ref' on any gallery image below to use it as reference)..."
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          required
        />

        <div className="art-controls-row">
          <select className="select" value={model} onChange={(e) => setModel(e.target.value)}>
            {IMAGE_MODELS.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
          </select>

          <select className="select" value={style} onChange={(e) => setStyle(e.target.value)}>
            {STYLE_PRESETS.map((s) => (
              <option key={s} value={s}>
                Style: {s}
              </option>
            ))}
          </select>

          <button className="btn primary" type="submit" disabled={generating || !prompt.trim()}>
            <Sparkles size={14} /> {generating ? 'Generating...' : 'Generate'}
          </button>
        </div>

        {model === '__custom__' && (
          <input
            className="input"
            placeholder="Enter exact Gemini image model ID (e.g. gemini-3-pro-image)"
            value={customModel}
            onChange={(e) => setCustomModel(e.target.value)}
          />
        )}
      </form>
      )}

      {/* Custom Art Categories Bar (click to filter or drag any image card onto a category!) */}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <button
          className={`pill-filter ${filterCat === 'All' ? 'active' : ''}`}
          onClick={() => setFilterCat('All')}
        >
          All ({assets.length})
        </button>
        {artCategories.map((cat) => (
          <button
            key={cat}
            className={`pill-filter ${filterCat === cat ? 'active' : ''} ${overCat === cat ? 'drag-over' : ''}`}
            onClick={() => setFilterCat(cat)}
            onDragOver={(e) => {
              if (dragAssetPath || e.dataTransfer.types.includes('Files')) {
                e.preventDefault();
                setOverCat(cat);
              }
            }}
            onDragLeave={() => setOverCat((cur) => (cur === cat ? null : cur))}
            onDrop={(e) => {
              e.preventDefault();
              setOverCat(null);
              if (dragAssetPath) {
                handleDropOnCategory(cat);
              } else if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
                uploadFileObjects(Array.from(e.dataTransfer.files), false, cat);
              }
            }}
            title="Click to filter or drag an image card here"
          >
            <span>{cat}</span>
            <span
              onClick={(e) => handleRemoveCategory(cat, e)}
              style={{ opacity: 0.55, display: 'inline-flex', marginLeft: 3 }}
              title="Remove category"
            >
              <X size={11} />
            </span>
          </button>
        ))}

        {addingCat ? (
          <form onSubmit={handleAddCategory} style={{ display: 'flex', gap: 6 }}>
            <input
              className="input"
              dir="auto"
              style={{ width: 150, padding: '5px 8px', fontSize: 12.5 }}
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
          <button className="btn ghost sm" onClick={() => setAddingCat(true)}>
            <Tag size={12} /> + Add Category
          </button>
        )}
      </div>

      {/* Gallery Grid */}
      {visibleAssets.length === 0 ? (
        <div className="empty-state" style={{ padding: '32px 20px' }}>
          {assets.length === 0
            ? 'No images yet. Open Gemini Panel, Copy Image, and press Ctrl+V here!'
            : 'No images in this category yet. Drag any image card onto a category pill above.'}
        </div>
      ) : (
        <div className="art-grid">
          {visibleAssets.map((asset, assetIdx) => {
            const isCover = coverImage === asset.path;
            const isRef = refPaths.includes(asset.path);
            const cat = assetCategories[asset.path] || '';
            return (
              <div
                key={asset.path}
                className="art-card"
                draggable
                onDragStart={() => setDragAssetPath(asset.path)}
                onDragEnd={() => {
                  setDragAssetPath(null);
                  setOverCat(null);
                }}
                style={{ cursor: 'grab' }}
              >
                <div
                  className="art-thumb-wrap"
                  style={{ cursor: 'zoom-in' }}
                  onClick={() =>
                    onOpenLightbox(
                      visibleAssets.map((a) => ({
                        src: `/api/projects/${projectId}/asset-file?path=${encodeURIComponent(a.path)}`,
                        title: a.name,
                        relPath: a.path,
                      })),
                      assetIdx
                    )
                  }
                >
                  <img
                    src={`/api/projects/${projectId}/asset-file?path=${encodeURIComponent(asset.path)}`}
                    alt={asset.name}
                    className="art-thumb"
                    loading="lazy"
                  />
                  {isCover && (
                    <span
                      className="badge accent"
                      style={{ position: 'absolute', top: 8, left: 8, background: 'rgba(16,16,15,0.85)' }}
                    >
                      <Star size={11} /> Cover
                    </span>
                  )}
                  {cat && (
                    <span
                      className="badge"
                      style={{ position: 'absolute', bottom: 8, left: 8, background: 'rgba(16,16,15,0.82)', color: '#fff' }}
                    >
                      {cat}
                    </span>
                  )}
                  {isRef && (
                    <span
                      className="badge green"
                      style={{ position: 'absolute', top: 8, right: 8, background: 'rgba(16,16,15,0.85)' }}
                    >
                      Ref
                    </span>
                  )}
                </div>
                <div className="art-card-meta">
                  <span className="art-filename" title={asset.path}>
                    {asset.name}
                  </span>
                  <div style={{ display: 'flex', gap: 2 }}>
                    <button
                      className={`btn ghost sm ${isRef ? 'primary' : ''}`}
                      style={{ padding: '3px 6px', fontSize: 11 }}
                      title="Use as Reference Image"
                      onClick={() => toggleRefPath(asset.path)}
                    >
                      Ref
                    </button>
                    <button
                      className="btn ghost sm"
                      style={{ padding: 4 }}
                      title="Set as Game Cover"
                      onClick={() => onSetCover(asset.path)}
                    >
                      <Star size={13} />
                    </button>
                    <button
                      className="btn ghost sm"
                      style={{ padding: 4 }}
                      title="Copy relative path"
                      onClick={() => copyPath(asset.path)}
                    >
                      {copiedPath === asset.path ? <Check size={13} /> : <Copy size={13} />}
                    </button>
                    <button
                      className="btn ghost danger sm"
                      style={{ padding: 4 }}
                      title="Move image to Trash (recoverable)"
                      onClick={() => setConfirmDeletePath(asset.path)}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {confirmDeletePath && (
        <div className="modal-backdrop" onClick={() => setConfirmDeletePath(null)}>
          <div
            className="modal-card"
            style={{ maxWidth: 420 }}
            onClick={(e) => e.stopPropagation()}
          >
            <h3 style={{ margin: 0, fontSize: 16 }}>Move image to Trash?</h3>
            <p style={{ margin: 0, fontSize: 13, color: 'var(--text-secondary)' }}>
              This moves the file to <code>.studiolite/trash/</code> so you can restore it anytime with{' '}
              <strong>Undo / Ctrl+Z</strong> or from the <strong>Trash</strong> drawer, even after pushing to GitHub.
            </p>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 10,
                padding: 8,
                borderRadius: 8,
                background: 'var(--bg-subtle)',
              }}
            >
              <img
                src={`/api/projects/${projectId}/asset-file?path=${encodeURIComponent(confirmDeletePath)}`}
                alt="delete preview"
                style={{ width: 52, height: 52, borderRadius: 6, objectFit: 'cover', flexShrink: 0 }}
              />
              <span
                style={{
                  fontSize: 12,
                  fontFamily: 'var(--font-mono)',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {confirmDeletePath}
              </span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button type="button" className="btn ghost" onClick={() => setConfirmDeletePath(null)}>
                Cancel
              </button>
              <button
                type="button"
                className="btn primary"
                style={{ background: 'var(--red)', borderColor: 'var(--red)' }}
                onClick={handleConfirmDelete}
              >
                <Trash2 size={13} /> Move to Trash
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
