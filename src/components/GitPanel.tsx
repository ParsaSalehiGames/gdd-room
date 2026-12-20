import React, { useState } from 'react';
import {
  GitBranch,
  ArrowDownToLine,
  ArrowUpFromLine,
  GitCommitHorizontal,
  Link2,
  RefreshCw,
  Sparkles,
  AlertTriangle,
} from 'lucide-react';
import { api } from '../api';
import type { GitSummary } from '../types';

interface Props {
  projectId: string;
  git: GitSummary;
  onGitUpdated: (next: GitSummary) => void;
}

export function GitPanel({ projectId, git, onGitUpdated }: Props) {
  const [commitMsg, setCommitMsg] = useState('');
  const [remoteUrl, setRemoteUrl] = useState(git.remote || '');
  const [newBranch, setNewBranch] = useState('');
  const [output, setOutput] = useState('');
  const [busy, setBusy] = useState(false);
  const [suggesting, setSuggesting] = useState(false);
  const [confirmCommit, setConfirmCommit] = useState(false);
  const [pendingAction, setPendingAction] = useState<{ label: string; branch?: string } | null>(null);

  const deletedChanges = git.changes.filter((c) => /D/.test(c.status));
  const isRiskyCommit = deletedChanges.length > 0 || git.changes.length > 10;

  const handleSuggestCommit = async () => {
    setSuggesting(true);
    try {
      const res = await api.gitSuggestCommit(projectId);
      setCommitMsg(res.message);
    } catch (err) {
      setOutput(`[ERR] suggest\n${(err as Error).message}`);
    } finally {
      setSuggesting(false);
    }
  };

  const runAction = async (label: string, fn: () => Promise<{ ok: boolean; stdout: string; stderr: string; git: GitSummary }>) => {
    setBusy(true);
    try {
      const res = await fn();
      onGitUpdated(res.git);
      const log = [res.stdout, res.stderr].filter(Boolean).join('\n') || `${label}: done`;
      setOutput(`[${res.ok ? 'OK' : 'ERR'}] ${label}\n${log}`);
    } catch (err) {
      setOutput(`[ERR] ${label}\n${(err as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  const refresh = async () => {
    setBusy(true);
    try {
      const next = await api.getGit(projectId);
      onGitUpdated(next);
      setRemoteUrl(next.remote || '');
    } finally {
      setBusy(false);
    }
  };

  if (!git.isRepo) {
    return (
      <div className="git-wrap">
        <div className="panel-box">
          <h3 style={{ margin: 0 }}>Git & GitHub Sync</h3>
          <p style={{ margin: 0, color: 'var(--text-secondary)', fontSize: 13 }}>
            This project folder is not a Git repository yet. Initialize Git to commit changes and connect to GitHub.
          </p>
          <div>
            <button
              className="btn primary"
              disabled={busy}
              onClick={() => runAction('git init', () => api.gitInit(projectId))}
            >
              <GitBranch size={15} /> Initialize Git Repository
            </button>
          </div>
          {output && <pre className="git-output">{output}</pre>}
        </div>
      </div>
    );
  }

  return (
    <div className="git-wrap">
      <div className="panel-box">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <GitBranch size={16} />
            <strong>{git.branch || 'HEAD'}</strong>
            <span className={`badge ${git.dirtyCount > 0 ? 'amber' : 'green'}`}>
              {git.dirtyCount > 0 ? `${git.dirtyCount} changed` : 'Working tree clean'}
            </span>
            {git.ahead > 0 && <span className="badge accent">↑ {git.ahead}</span>}
            {git.behind > 0 && <span className="badge amber">↓ {git.behind}</span>}
          </div>

          <div style={{ display: 'flex', gap: 8 }}>
            <button className="btn sm" disabled={busy} onClick={refresh}>
              <RefreshCw size={13} /> Refresh
            </button>
            <button
              className="btn sm"
              disabled={busy || !git.remote}
              onClick={() => {
                if (git.dirtyCount > 0) {
                  setPendingAction({ label: 'pull' });
                } else {
                  runAction('git pull', () => api.gitPull(projectId));
                }
              }}
            >
              <ArrowDownToLine size={13} /> Pull
            </button>
            <button
              className="btn primary sm"
              disabled={busy || !git.remote}
              onClick={() => runAction('git push', () => api.gitPush(projectId))}
            >
              <ArrowUpFromLine size={13} /> Push
            </button>
          </div>
        </div>

        <form
          style={{ display: 'flex', gap: 8 }}
          onSubmit={(e) => {
            e.preventDefault();
            if (!commitMsg.trim()) return;
            if (isRiskyCommit && !confirmCommit) {
              setConfirmCommit(true);
              return;
            }
            setConfirmCommit(false);
            runAction('git commit', () => api.gitCommit(projectId, commitMsg.trim())).then(() =>
              setCommitMsg('')
            );
          }}
        >
          <input
            className="input"
            dir="auto"
            placeholder="Commit message (click Suggest for auto-summary)..."
            value={commitMsg}
            onChange={(e) => setCommitMsg(e.target.value)}
          />
          <button
            type="button"
            className="btn"
            disabled={suggesting || git.dirtyCount === 0}
            onClick={handleSuggestCommit}
            title="Auto-generate commit summary from changed files"
          >
            <Sparkles size={14} /> {suggesting ? '...' : 'Suggest'}
          </button>
          <button className="btn primary" type="submit" disabled={busy || !commitMsg.trim()}>
            <GitCommitHorizontal size={15} /> {confirmCommit ? 'Confirm Commit' : 'Commit'}
          </button>
        </form>

        {confirmCommit && (
          <div
            style={{
              display: 'flex',
              alignItems: 'flex-start',
              justifyContent: 'space-between',
              gap: 10,
              padding: '8px 12px',
              borderRadius: 8,
              background: 'var(--bg-subtle)',
              border: '1px solid var(--red)',
              fontSize: 12.5,
            }}
          >
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <strong style={{ display: 'flex', alignItems: 'center', gap: 6, color: 'var(--red)' }}>
                <AlertTriangle size={14} /> Safety check before committing {git.changes.length} files
              </strong>
              {deletedChanges.length > 0 && (
                <span>
                  Includes <strong>{deletedChanges.length} deleted file(s)</strong>:{' '}
                  {deletedChanges.slice(0, 4).map((c) => c.file).join(', ')}
                  {deletedChanges.length > 4 ? ` (+${deletedChanges.length - 4} more)` : ''}
                </span>
              )}
              {deletedChanges.length === 0 && git.changes.length > 10 && (
                <span>Large commit ({git.changes.length} files). Click Confirm Commit if intended.</span>
              )}
            </div>
            <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
              <button
                type="button"
                className="btn ghost sm"
                onClick={() => setConfirmCommit(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn primary sm"
                style={{ background: 'var(--red)', borderColor: 'var(--red)' }}
                disabled={busy || !commitMsg.trim()}
                onClick={() => {
                  setConfirmCommit(false);
                  runAction('git commit', () => api.gitCommit(projectId, commitMsg.trim())).then(() =>
                    setCommitMsg('')
                  );
                }}
              >
                Commit Anyway
              </button>
            </div>
          </div>
        )}

        {pendingAction && (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              padding: '8px 12px',
              borderRadius: 8,
              background: 'var(--bg-subtle)',
              border: '1px solid var(--amber)',
              fontSize: 12.5,
            }}
          >
            <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <AlertTriangle size={14} style={{ color: 'var(--amber)' }} />
              You have <strong>{git.dirtyCount} uncommitted changes</strong>.{' '}
              {pendingAction.label === 'pull'
                ? 'Pulling now may cause merge conflicts.'
                : `Switching to "${pendingAction.branch}" may overwrite or block changes.`}
            </span>
            <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
              <button
                type="button"
                className="btn ghost sm"
                onClick={() => setPendingAction(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn primary sm"
                onClick={() => {
                  const act = pendingAction;
                  setPendingAction(null);
                  if (act.label === 'pull') {
                    runAction('git pull', () => api.gitPull(projectId));
                  } else if (act.branch) {
                    runAction('git checkout', () => api.gitBranch(projectId, act.branch!, false));
                  }
                }}
              >
                Continue
              </button>
            </div>
          </div>
        )}

        {git.changes.length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <div style={{ fontSize: 12, color: 'var(--text-secondary)', fontWeight: 600 }}>
              Changed Files ({git.changes.length})
            </div>
            <div className="git-output" style={{ maxHeight: 150 }}>
              {git.changes.map((c, idx) => (
                <div key={`${c.file}-${idx}`}>
                  <span style={{ color: 'var(--amber)', marginRight: 8 }}>{c.status}</span>
                  {c.file}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      <div className="panel-box">
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600, fontSize: 13 }}>
          <Link2 size={15} /> GitHub Remote (origin)
        </div>
        <form
          style={{ display: 'flex', gap: 8 }}
          onSubmit={(e) => {
            e.preventDefault();
            if (!remoteUrl.trim()) return;
            runAction('git remote', () => api.gitSetRemote(projectId, remoteUrl.trim()));
          }}
        >
          <input
            className="input"
            placeholder="https://github.com/username/game-repo.git"
            value={remoteUrl}
            onChange={(e) => setRemoteUrl(e.target.value)}
          />
          <button className="btn" type="submit" disabled={busy || !remoteUrl.trim()}>
            Save Remote
          </button>
        </form>

        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <select
            className="select"
            style={{ width: 200 }}
            value={git.branch}
            onChange={(e) => {
              const target = e.target.value;
              if (target === git.branch) return;
              if (git.dirtyCount > 0) {
                setPendingAction({ label: 'checkout', branch: target });
              } else {
                runAction('git checkout', () => api.gitBranch(projectId, target, false));
              }
            }}
          >
            {git.branches.map((b) => (
              <option key={b} value={b}>
                {b}
              </option>
            ))}
          </select>
          <input
            className="input"
            style={{ width: 200 }}
            placeholder="New branch name..."
            value={newBranch}
            onChange={(e) => setNewBranch(e.target.value)}
          />
          <button
            className="btn sm"
            disabled={busy || !newBranch.trim()}
            onClick={() => {
              runAction('git checkout -b', () => api.gitBranch(projectId, newBranch.trim(), true)).then(() =>
                setNewBranch('')
              );
            }}
          >
            Create Branch
          </button>
        </div>
      </div>

      {output && (
        <div className="panel-box">
          <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-secondary)' }}>Git Output</div>
          <pre className="git-output" style={{ margin: 0 }}>{output}</pre>
        </div>
      )}
    </div>
  );
}
