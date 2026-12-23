import React, { useEffect, useMemo, useRef, useState } from 'react';
import { marked } from 'marked';
import {
  Save,
  Eye,
  Columns2,
  Code2,
  Check,
  Sparkles,
  Bold,
  Italic,
  Heading1,
  Heading2,
  List,
  Quote,
  Code,
  FileText,
  AlignRight,
  AlertTriangle,
  RefreshCw,
  FilePlus2,
  Lock,
  Radio,
  Pencil,
} from 'lucide-react';
import type { FileNode, PresenceCursor, PresenceMember } from '../types';
import type { DocSaveStatus } from '../hooks/useDocumentManager';
import { sanitizeHtml } from '../utils/sanitize';

const PERSIAN_RE = /[\u0600-\u06FF]/;

function isMostlyPersian(text: string): boolean {
  const persian = (text.match(/[\u0600-\u06FF]/g) || []).length;
  const latin = (text.match(/[A-Za-z]/g) || []).length;
  return persian > 10 && persian >= latin * 0.35;
}

function enhanceMarkdownRtl(html: string, forceDir: 'auto' | 'rtl' | 'ltr'): string {
  if (forceDir === 'ltr') return html;
  if (forceDir === 'rtl') return html;
  // In auto mode, tag each block (h1-h6, p, li, blockquote) with dir="rtl" if it contains Persian
  return html.replace(
    /<(h[1-6]|p|li|blockquote|ul|ol)([^>]*)>([\s\S]*?)<\/\1>/gi,
    (full, tag, attrs, inner) => {
      if (/\bdir=/.test(attrs)) return full;
      const plain = inner.replace(/<[^>]+>/g, '');
      if (PERSIAN_RE.test(plain)) {
        return `<${tag}${attrs} dir="rtl">${inner}</${tag}>`;
      }
      return `<${tag}${attrs} dir="auto">${inner}</${tag}>`;
    }
  );
}

interface Props {
  filePath: string;
  content: string;
  dirty: boolean;
  saveStatus: DocSaveStatus;
  saveError: string;
  readError: { path: string; message: string; isNotFound: boolean } | null;
  externalChangePending: boolean;
  savedAt: string;
  autosaveDelayMs: number;
  tree: FileNode[];
  onChange: (next: string) => void;
  onSave: () => void;
  onQuickOpen: (relPath: string) => void;
  onAutosaveDelayChange: (ms: number) => void;
  onReviewExternalConflict: () => void;
  onRetryRead: (relPath: string) => void;
  onCreateMissingFile: (relPath: string) => void;
  canWrite?: boolean;
  collaborators?: PresenceMember[];
  collabLive?: boolean;
  collabLastSyncedBy?: string;
  onCursorChange?: (cursor: PresenceCursor | null, isTyping: boolean) => void;
}

const DEFAULT_QUICK_DOCS = ['PROJECT_STATE.md', 'GDD.md', 'TASK_BOARD.md', 'IDEAS.md'];

const GDD_TEMPLATES: { id: string; label: string; body: string }[] = [
  {
    id: 'core-gdd',
    label: 'Core GDD',
    body: `# Game Design Document

## 1. High Concept
Write a 2-sentence pitch describing the core fantasy and hook.

## 2. Core Gameplay Loop
1. Explore / Prepare
2. Core Challenge / Interaction
3. Reward / Progression

## 3. Mechanics & Systems
- **Movement / Controls:** #movement
- **Primary Mechanic:** #core-loop
- **Win / Lose Condition:** 

## 4. Art & Audio Direction
- **Visual Style:** 
- **SFX & Atmosphere:** 
`,
  },
  {
    id: 'mechanic-spec',
    label: 'Mechanic Spec',
    body: `## Mechanic Spec: [[Mechanic Name]] (#mechanic-tag)

- **Player Goal:** What problem or fantasy does this mechanic serve?
- **Input & Feel:** Controls, latency, anticipation, feedback.
- **Rules & Edge Cases:** Cooldowns, resource cost, failure states.
- **Balance Parameters:** Link to rows in \`BALANCE.json\`.
- **Audio & VFX Cues:** Footsteps, impacts, warning cues.
- **Playtest Success Metric:** How do we know it feels right?
`,
  },
  {
    id: 'level-doc',
    label: 'Level Design Doc',
    body: `## Level Design: [[Level Name]] (#level-tag)

- **Theme & Mood:** Lighting, landmarks, sightlines.
- **Pacing Beat Chart:** Entry -> Escalation -> Climax -> Extraction/Exit.
- **Encounters & Hazards:** Enemies, traps, stealth routes.
- **Rewards & Secrets:** Key items, lore notes, shortcuts.
- **Required Assets & SFX:** Meshes, ambient loops, triggers.
`,
  },
  {
    id: 'enemy-sheet',
    label: 'Enemy / Boss Sheet',
    body: `## Enemy / Boss Sheet: [[Enemy Name]] (#enemy-tag)

- **Role in Combat / Stealth:** Patrol, stalker, ranged, boss.
- **Senses & Detection:** Sight cone, hearing radius, alert states.
- **Behavior States:** Idle -> Investigate -> Chase -> Attack -> Cooldown.
- **Counterplay & Weaknesses:** How the player outsmarts or defeats it.
- **Audio Tells:** Distinct vocalization & footstep cues.
`,
  },
];

function collectMarkdownFiles(nodes: FileNode[], prefix = ''): string[] {
  const out: string[] = [];
  for (const n of nodes) {
    if (n.name.startsWith('.')) continue;
    const full = prefix ? `${prefix}/${n.name}` : n.name;
    if (n.type === 'dir' && n.children) {
      out.push(...collectMarkdownFiles(n.children, full));
    } else if (n.type === 'file' && n.name.toLowerCase().endsWith('.md')) {
      out.push(full);
    }
  }
  return out;
}

export function GddWorkspace({
  filePath,
  content,
  dirty,
  saveStatus,
  saveError,
  readError,
  externalChangePending,
  savedAt,
  autosaveDelayMs,
  tree,
  onChange,
  onSave,
  onQuickOpen,
  onAutosaveDelayChange,
  onReviewExternalConflict,
  onRetryRead,
  onCreateMissingFile,
  canWrite = true,
  collaborators = [],
  collabLive = false,
  collabLastSyncedBy = '',
  onCursorChange,
}: Props) {
  const saving = saveStatus === 'saving';
  const [mode, setMode] = useState<'split' | 'edit' | 'preview'>('split');
  const [dirMode, setDirMode] = useState<'auto' | 'rtl' | 'ltr'>('auto');
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const typingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (typingTimerRef.current) clearTimeout(typingTimerRef.current);
    };
  }, []);

  const reportCursor = (el: HTMLTextAreaElement | null, isTyping: boolean) => {
    if (!el || !onCursorChange) return;
    const start = el.selectionStart || 0;
    const end = el.selectionEnd || 0;
    const before = el.value.slice(0, start);
    const lines = before.split('\n');
    const line = lines.length;
    const col = (lines[lines.length - 1]?.length || 0) + 1;
    onCursorChange({ start, end, line, col }, isTyping);
    if (typingTimerRef.current) clearTimeout(typingTimerRef.current);
    if (isTyping) {
      typingTimerRef.current = setTimeout(() => {
        onCursorChange({ start, end, line, col }, false);
      }, 1800);
    }
  };

  const isMarkdown = filePath.toLowerCase().endsWith('.md');
  const effectiveDocDir: 'rtl' | 'ltr' =
    dirMode === 'rtl' ? 'rtl' : dirMode === 'ltr' ? 'ltr' : isMostlyPersian(content) ? 'rtl' : 'ltr';

  const allDocs = useMemo(() => {
    const found = collectMarkdownFiles(tree);
    const set = new Set<string>(found.length > 0 ? found : DEFAULT_QUICK_DOCS);
    if (filePath) set.add(filePath);
    return Array.from(set).sort((a, b) => {
      const ai = DEFAULT_QUICK_DOCS.indexOf(a);
      const bi = DEFAULT_QUICK_DOCS.indexOf(b);
      if (ai !== -1 && bi !== -1) return ai - bi;
      if (ai !== -1) return -1;
      if (bi !== -1) return 1;
      return a.localeCompare(b);
    });
  }, [tree, filePath]);

  const renderedHtml = useMemo(() => {
    if (!isMarkdown) return '';
    const raw = marked.parse(content || '', { async: false }) as string;
    return sanitizeHtml(enhanceMarkdownRtl(raw, dirMode));
  }, [content, isMarkdown, dirMode]);

  const wrapSelection = (before: string, after = before, placeholder = 'text') => {
    const el = textareaRef.current;
    if (!el) return;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const selected = content.slice(start, end) || placeholder;
    const next = content.slice(0, start) + before + selected + after + content.slice(end);
    onChange(next);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + before.length, start + before.length + selected.length);
    });
  };

  const prefixLine = (prefix: string) => {
    const el = textareaRef.current;
    if (!el) return;
    const start = el.selectionStart;
    const lineStart = content.lastIndexOf('\n', start - 1) + 1;
    const next = content.slice(0, lineStart) + prefix + content.slice(lineStart);
    onChange(next);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + prefix.length, start + prefix.length);
    });
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      const key = e.key.toLowerCase();
      if (key === 's') {
        e.preventDefault();
        onSave();
      } else if (key === 'b' && document.activeElement === textareaRef.current) {
        e.preventDefault();
        wrapSelection('**', '**', 'bold');
      } else if (key === 'i' && document.activeElement === textareaRef.current) {
        e.preventDefault();
        wrapSelection('*', '*', 'italic');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onSave, content]);

  const isNearlyEmpty = isMarkdown && content.trim().split(/\r?\n/).length <= 2;

  const docHealth = useMemo(() => {
    if (!isMarkdown || !content.trim()) return { warnings: [] as string[] };
    const warnings: string[] = [];
    const lines = content.split(/\r?\n/);
    let tbdCount = 0;
    for (let i = 0; i < lines.length; i += 1) {
      const cur = lines[i].trim();
      if (/\b(TBD|TODO|FIXME)\b/i.test(cur)) tbdCount += 1;
      if (/^#{1,4}\s+/.test(cur)) {
        // Check if next non-empty line is another heading or EOF
        let j = i + 1;
        while (j < lines.length && lines[j].trim() === '') j += 1;
        if (j >= lines.length || /^#{1,4}\s+/.test(lines[j].trim())) {
          warnings.push(`Empty section: ${cur.replace(/^#+\s+/, '')}`);
        }
      }
    }
    if (tbdCount > 0) warnings.unshift(`${tbdCount} TBD/TODO placeholder${tbdCount > 1 ? 's' : ''}`);
    return { warnings };
  }, [isMarkdown, content]);

  const applyTemplate = (templateId: string) => {
    const tpl = GDD_TEMPLATES.find((t) => t.id === templateId);
    if (!tpl) return;
    if (isNearlyEmpty) {
      onChange(tpl.body);
    } else {
      const sep = content.endsWith('\n') ? '\n' : '\n\n';
      onChange(`${content}${sep}${tpl.body}`);
    }
  };

  return (
    <div className="editor-shell">
      <div className="editor-toolbar">
        {/* Clean single-row Doc Dropdown (no multi-row clutter!) */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
          <FileText size={15} style={{ color: 'var(--accent)', flexShrink: 0 }} />
          <select
            className="select"
            aria-label="Select document"
            style={{ width: 280, maxWidth: '45vw', padding: '5px 10px', fontSize: 13 }}
            value={filePath}
            onChange={(e) => onQuickOpen(e.target.value)}
          >
            {allDocs.map((doc) => (
              <option key={doc} value={doc}>
                {doc}
              </option>
            ))}
          </select>

          {isMarkdown && mode !== 'preview' && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 2, paddingLeft: 6, borderLeft: '1px solid var(--border)' }}>
              <button type="button" className="btn ghost sm" aria-label="Bold" title="Bold (Ctrl+B)" onClick={() => wrapSelection('**', '**', 'bold')}>
                <Bold size={14} />
              </button>
              <button type="button" className="btn ghost sm" aria-label="Italic" title="Italic (Ctrl+I)" onClick={() => wrapSelection('*', '*', 'italic')}>
                <Italic size={14} />
              </button>
              <button type="button" className="btn ghost sm" aria-label="Heading 1" title="Heading 1" onClick={() => prefixLine('# ')}>
                <Heading1 size={14} />
              </button>
              <button type="button" className="btn ghost sm" aria-label="Heading 2" title="Heading 2" onClick={() => prefixLine('## ')}>
                <Heading2 size={14} />
              </button>
              <button type="button" className="btn ghost sm" aria-label="Bullet list" title="Bullet List" onClick={() => prefixLine('- ')}>
                <List size={14} />
              </button>
              <button type="button" className="btn ghost sm" aria-label="Quote" title="Quote" onClick={() => prefixLine('> ')}>
                <Quote size={14} />
              </button>
              <button type="button" className="btn ghost sm" aria-label="Inline code" title="Inline Code" onClick={() => wrapSelection('`', '`', 'code')}>
                <Code size={14} />
              </button>
            </div>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          {isMarkdown && content.trim().length > 0 && (
            <span
              className={`badge ${docHealth.warnings.length === 0 ? 'green' : 'amber'}`}
              title={
                docHealth.warnings.length === 0
                  ? 'No empty headings or TBD placeholders'
                  : docHealth.warnings.join('\n')
              }
              style={{ fontSize: 11 }}
            >
              {docHealth.warnings.length === 0
                ? 'Doc Complete'
                : `${docHealth.warnings.length} incomplete`}
            </span>
          )}

          {isMarkdown && (
            <select
              className="select"
              style={{ width: 138, padding: '4px 8px', fontSize: 12 }}
              value=""
              title="Insert a specialized Game Design Document template"
              onChange={(e) => {
                if (e.target.value) applyTemplate(e.target.value);
              }}
            >
              <option value="">+ Template...</option>
              {GDD_TEMPLATES.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.label}
                </option>
              ))}
            </select>
          )}

          {isMarkdown && (
            <button
              className={`btn sm ${dirMode !== 'auto' ? 'primary' : 'ghost'}`}
              title="Text direction: Auto / RTL (Persian) / LTR (English)"
              onClick={() =>
                setDirMode((d) => (d === 'auto' ? 'rtl' : d === 'rtl' ? 'ltr' : 'auto'))
              }
            >
              <AlignRight size={13} /> {dirMode.toUpperCase()}
            </button>
          )}

          {isMarkdown && (
            <div style={{ display: 'flex', gap: 2 }}>
              <button
                type="button"
                className={`btn sm ${mode === 'edit' ? '' : 'ghost'}`}
                aria-label="Edit only"
                title="Edit only"
                onClick={() => setMode('edit')}
              >
                <Code2 size={14} />
              </button>
              <button
                type="button"
                className={`btn sm ${mode === 'split' ? '' : 'ghost'}`}
                aria-label="Split editor and preview"
                title="Split editor & preview"
                onClick={() => setMode('split')}
              >
                <Columns2 size={14} />
              </button>
              <button
                type="button"
                className={`btn sm ${mode === 'preview' ? '' : 'ghost'}`}
                aria-label="Preview only"
                title="Preview only"
                onClick={() => setMode('preview')}
              >
                <Eye size={14} />
              </button>
            </div>
          )}

          <select
            className="select"
            aria-label="Autosave delay"
            title="Autosave delay"
            style={{ width: 112, padding: '4px 8px', fontSize: 11.5 }}
            value={String(autosaveDelayMs)}
            onChange={(e) => onAutosaveDelayChange(Number(e.target.value))}
          >
            <option value="0">Autosave: Off</option>
            <option value="1500">Auto: 1.5s</option>
            <option value="2000">Auto: 2s</option>
            <option value="5000">Auto: 5s</option>
          </select>

          {saveStatus === 'error' && (
            <span className="badge red" title={saveError || 'Save failed'}>
              <AlertTriangle size={11} /> Save Error
            </span>
          )}
          {saveStatus === 'unsaved' && (
            <span className="badge amber">Unsaved</span>
          )}

          {!canWrite && (
            <span className="badge amber" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              <Lock size={11} /> Read-only
            </span>
          )}
          {collabLive && (
            <span
              className="badge green"
              title={collabLastSyncedBy ? `CRDT real-time sync active (last edit: ${collabLastSyncedBy})` : 'CRDT real-time sync active'}
              style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11 }}
            >
              <Radio size={11} /> Live Sync
            </span>
          )}
          <button
            type="button"
            className={`btn sm ${dirty || saveStatus === 'error' ? 'primary' : ''}`}
            disabled={!canWrite || !filePath || saving || (!dirty && saveStatus !== 'error')}
            onClick={onSave}
          >
            {saving ? (
              'Saving...'
            ) : saveStatus === 'error' ? (
              <>
                <RefreshCw size={13} /> Retry Save
              </>
            ) : dirty ? (
              <>
                <Save size={13} /> Save
              </>
            ) : (
              <>
                <Check size={13} /> {savedAt ? `Saved ${savedAt}` : 'Saved'}
              </>
            )}
          </button>
        </div>
      </div>

      {collaborators.length > 0 && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            padding: '5px 18px',
            background: 'var(--bg-surface)',
            borderBottom: '1px solid var(--border)',
            fontSize: 11.5,
            flexWrap: 'wrap',
          }}
        >
          <span style={{ color: 'var(--text-muted)', fontWeight: 600 }}>In this document:</span>
          {collaborators.map((c) => {
            const selLen = c.cursor ? Math.abs(c.cursor.end - c.cursor.start) : 0;
            return (
              <span
                key={c.clientId}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 5,
                  padding: '2px 8px 2px 4px',
                  borderRadius: 999,
                  background: `${c.color}1c`,
                  border: `1px solid ${c.color}55`,
                  color: 'var(--text-primary)',
                }}
              >
                <span
                  style={{
                    width: 18,
                    height: 18,
                    borderRadius: '50%',
                    background: c.color,
                    color: '#fff',
                    fontSize: 9.5,
                    fontWeight: 700,
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  {c.initials}
                </span>
                <strong style={{ fontSize: 11.5 }}>{c.displayName}</strong>
                {c.isTyping ? (
                  <span style={{ color: c.color, display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                    <Pencil size={10} /> typing...
                  </span>
                ) : c.mode === 'editing' ? (
                  <span style={{ color: 'var(--text-secondary)' }}>editing</span>
                ) : (
                  <span style={{ color: 'var(--text-muted)' }}>viewing</span>
                )}
                {c.cursor && (
                  <span style={{ color: 'var(--text-muted)', fontFamily: 'var(--font-mono)', fontSize: 10.5 }}>
                    Ln {c.cursor.line}, Col {c.cursor.col}
                    {selLen > 0 ? ` (${selLen} sel)` : ''}
                  </span>
                )}
              </span>
            );
          })}
        </div>
      )}

      {externalChangePending && (
        <div
          role="alert"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            padding: '8px 24px',
            background: 'var(--amber-soft)',
            borderBottom: '1px solid rgba(234, 179, 8, 0.35)',
            fontSize: 12.5,
            flexWrap: 'wrap',
          }}
        >
          <span style={{ display: 'flex', alignItems: 'center', gap: 8, color: 'var(--text-primary)' }}>
            <AlertTriangle size={14} style={{ color: 'var(--amber)', flexShrink: 0 }} />
            <strong>{filePath}</strong> was modified on disk while you have unsaved edits. Autosave is paused to prevent data loss.
          </span>
          <button type="button" className="btn primary sm" onClick={onReviewExternalConflict}>
            Review Diff &amp; Resolve
          </button>
        </div>
      )}

      {saveStatus === 'error' && saveError && !externalChangePending && (
        <div
          role="alert"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            padding: '8px 24px',
            background: 'var(--red-soft)',
            borderBottom: '1px solid rgba(248, 113, 113, 0.35)',
            fontSize: 12.5,
            flexWrap: 'wrap',
          }}
        >
          <span style={{ color: 'var(--red)' }}>{saveError}</span>
          <button type="button" className="btn sm" onClick={onSave}>
            <RefreshCw size={12} /> Retry
          </button>
        </div>
      )}

      {readError && (
        <div
          role="alert"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            padding: '10px 24px',
            background: 'var(--red-soft)',
            borderBottom: '1px solid rgba(248, 113, 113, 0.35)',
            fontSize: 12.5,
            flexWrap: 'wrap',
          }}
        >
          <span style={{ color: 'var(--text-primary)' }}>
            Could not open <code>{readError.path}</code>: {readError.message}. Your previous document was preserved.
          </span>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="btn sm" onClick={() => onRetryRead(readError.path)}>
              <RefreshCw size={12} /> Retry
            </button>
            {readError.isNotFound && (
              <button
                type="button"
                className="btn primary sm"
                onClick={() => onCreateMissingFile(readError.path)}
              >
                <FilePlus2 size={12} /> Create {readError.path}
              </button>
            )}
          </div>
        </div>
      )}

      {!filePath ? (
        <div style={{ padding: 32, color: 'var(--text-secondary)' }}>
          Select a Markdown file from the dropdown above or create a new one in Project Files.
        </div>
      ) : (
        <div className={`editor-split ${!isMarkdown || mode !== 'split' ? 'single' : ''}`}>
          {(mode !== 'preview' || !isMarkdown) && (
            <textarea
              ref={textareaRef}
              className="code-editor"
              dir={dirMode === 'auto' ? effectiveDocDir : dirMode}
              style={{ textAlign: effectiveDocDir === 'rtl' ? 'right' : 'left' }}
              value={content}
              readOnly={!canWrite}
              onChange={(e) => {
                if (!canWrite) return;
                onChange(e.target.value);
                reportCursor(e.currentTarget, true);
              }}
              onSelect={(e) => reportCursor(e.currentTarget, false)}
              onKeyUp={(e) => reportCursor(e.currentTarget, false)}
              onClick={(e) => reportCursor(e.currentTarget, false)}
              spellCheck={false}
            />
          )}
          {isMarkdown && mode !== 'edit' && (
            <div
              className="md-preview"
              dir={effectiveDocDir}
              dangerouslySetInnerHTML={{ __html: renderedHtml }}
            />
          )}
        </div>
      )}
    </div>
  );
}
