import React, { useEffect, useMemo } from 'react';
import { diffLines } from 'diff';
import { AlertTriangle, Save, Trash2, X, RefreshCw, FileWarning } from 'lucide-react';

export interface UnsavedGuardPrompt {
  filePath: string;
  targetLabel: string;
  onSaveAndContinue: () => Promise<void>;
  onDiscardAndContinue: () => void;
  onCancel: () => void;
}

export interface DocumentConflictState {
  filePath: string;
  reason: 'save-conflict' | 'external-change';
  localContent: string;
  diskContent: string;
  diskRevision: string;
  onUseDisk: () => void;
  onOverwriteWithLocal: () => Promise<void>;
  onCancel: () => void;
}

export function UnsavedChangesModal({ prompt }: { prompt: UnsavedGuardPrompt | null }) {
  useEffect(() => {
    if (!prompt) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') prompt.onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [prompt]);

  if (!prompt) return null;

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="unsaved-modal-title"
      onClick={prompt.onCancel}
    >
      <div className="modal-card" style={{ maxWidth: 460 }} onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
          <h2 id="unsaved-modal-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <AlertTriangle size={18} style={{ color: 'var(--amber)' }} />
            Unsaved Changes
          </h2>
          <button
            type="button"
            className="btn ghost sm"
            aria-label="Cancel"
            onClick={prompt.onCancel}
          >
            <X size={15} />
          </button>
        </div>

        <p style={{ margin: 0, fontSize: 13.5, color: 'var(--text-secondary)' }}>
          <code>{prompt.filePath}</code> has unsaved edits. What would you like to do before switching to{' '}
          <strong>{prompt.targetLabel}</strong>?
        </p>

        <div className="modal-actions" style={{ flexWrap: 'wrap' }}>
          <button type="button" className="btn ghost" onClick={prompt.onCancel}>
            Cancel
          </button>
          <button
            type="button"
            className="btn danger"
            onClick={prompt.onDiscardAndContinue}
          >
            <Trash2 size={13} /> Discard
          </button>
          <button
            type="button"
            className="btn primary"
            onClick={() => void prompt.onSaveAndContinue()}
          >
            <Save size={13} /> Save &amp; Switch
          </button>
        </div>
      </div>
    </div>
  );
}

export function DocumentConflictModal({ conflict }: { conflict: DocumentConflictState | null }) {
  useEffect(() => {
    if (!conflict) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') conflict.onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [conflict]);

  const diffParts = useMemo(() => {
    if (!conflict) return [];
    return diffLines(conflict.diskContent || '', conflict.localContent || '');
  }, [conflict]);

  if (!conflict) return null;

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="conflict-modal-title"
      onClick={conflict.onCancel}
    >
      <div
        className="modal-card"
        style={{ maxWidth: 760, maxHeight: '88vh', display: 'flex', flexDirection: 'column' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
          <h2 id="conflict-modal-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <FileWarning size={18} style={{ color: 'var(--amber)' }} />
            Document Conflict: <code style={{ fontSize: 13 }}>{conflict.filePath}</code>
          </h2>
          <button
            type="button"
            className="btn ghost sm"
            aria-label="Close conflict dialog"
            onClick={conflict.onCancel}
          >
            <X size={15} />
          </button>
        </div>

        <p style={{ margin: 0, fontSize: 13, color: 'var(--text-secondary)' }}>
          {conflict.reason === 'save-conflict'
            ? 'This file was modified on disk (or by another collaborator) after you opened it. Review the diff below before choosing which version to keep.'
            : 'This file changed on disk while you have unsaved local edits. Review the diff below so neither version is silently lost.'}
        </p>

        <div style={{ display: 'flex', gap: 12, fontSize: 11.5, color: 'var(--text-muted)' }}>
          <span style={{ color: 'var(--red)' }}>- Disk version (external)</span>
          <span style={{ color: 'var(--green)' }}>+ Your local version</span>
        </div>

        <div
          className="diff-box"
          style={{ maxHeight: 360, overflowY: 'auto', flex: '1 1 auto' }}
          aria-label="Diff between disk version and local edits"
        >
          {diffParts.map((part, idx) => {
            const cls = part.added ? 'diff-add' : part.removed ? 'diff-del' : 'diff-same';
            const prefix = part.added ? '+ ' : part.removed ? '- ' : '  ';
            const lines = part.value.replace(/\r?\n$/, '').split(/\r?\n/);
            if (!part.added && !part.removed && lines.length > 6) {
              return (
                <div key={idx} className="diff-fold">
                  ... {lines.length} unchanged lines ...
                </div>
              );
            }
            return (
              <div key={idx} className={cls}>
                {lines.map((line, i) => (
                  <div key={i} className="diff-line">
                    {prefix}
                    {line}
                  </div>
                ))}
              </div>
            );
          })}
        </div>

        <div className="modal-actions" style={{ flexWrap: 'wrap' }}>
          <button type="button" className="btn ghost" onClick={conflict.onCancel}>
            Keep Editing Locally
          </button>
          <button type="button" className="btn" onClick={conflict.onUseDisk}>
            <RefreshCw size={13} /> Load Disk Version
          </button>
          <button
            type="button"
            className="btn primary"
            onClick={() => void conflict.onOverwriteWithLocal()}
          >
            <Save size={13} /> Overwrite Disk With My Edits
          </button>
        </div>
      </div>
    </div>
  );
}
