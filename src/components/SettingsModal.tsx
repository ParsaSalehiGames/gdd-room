import React, { useEffect, useState } from 'react';
import { KeyRound, Check, PlugZap, ExternalLink } from 'lucide-react';
import { api } from '../api';
import type { AiProvider, EnvStatus } from '../types';

interface Props {
  onClose: () => void;
  onUpdated?: (status: EnvStatus) => void;
}

export function SettingsModal({ onClose, onUpdated }: Props) {
  const [status, setStatus] = useState<EnvStatus | null>(null);
  const [gemini, setGemini] = useState('');
  const [openai, setOpenai] = useState('');
  const [github, setGithub] = useState('');
  const [savedMsg, setSavedMsg] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [testResults, setTestResults] = useState<
    Partial<Record<AiProvider, { ok: boolean; message: string }>>
  >({});
  const [testing, setTesting] = useState<AiProvider | null>(null);

  useEffect(() => {
    api.getEnv().then(setStatus).catch((err) => setError(err.message));
  }, []);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSavedMsg('');
    setBusy(true);
    try {
      const updates: Partial<Record<keyof EnvStatus, string>> = {};
      if (gemini.trim()) updates.GEMINI_API_KEY = gemini.trim();
      if (openai.trim()) updates.OPENAI_API_KEY = openai.trim();
      if (github.trim()) updates.GITHUB_TOKEN = github.trim();
      const next = await api.saveEnv(updates);
      setStatus(next);
      onUpdated?.(next);
      setGemini('');
      setOpenai('');
      setGithub('');
      setSavedMsg('Saved to local .env');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleTest = async (provider: AiProvider) => {
    setTesting(provider);
    setError('');
    try {
      // Save any typed key first so testing works in 1 click without saving separately
      const pendingKey = provider === 'gemini' ? gemini.trim() : openai.trim();
      if (pendingKey) {
        const keyName = provider === 'gemini' ? 'GEMINI_API_KEY' : 'OPENAI_API_KEY';
        const next = await api.saveEnv({ [keyName]: pendingKey });
        setStatus(next);
        onUpdated?.(next);
        if (provider === 'gemini') setGemini('');
        else setOpenai('');
      }
      const res = await api.testEnv(provider);
      setTestResults((prev) => ({ ...prev, [provider]: res }));
    } catch (err) {
      setTestResults((prev) => ({
        ...prev,
        [provider]: { ok: false, message: (err as Error).message },
      }));
    } finally {
      setTesting(null);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <form className="modal-card" style={{ maxWidth: 540 }} onClick={(e) => e.stopPropagation()} onSubmit={handleSave}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <KeyRound size={18} />
          <h2>API Keys & Connections (.env)</h2>
        </div>
        <p style={{ margin: 0, fontSize: 12, color: 'var(--text-secondary)' }}>
          Paste your key and click <strong>Test</strong> (auto-saves to local <code>.env</code>). Leave blank to keep existing key.
        </p>

        {error && <div className="error-banner">{error}</div>}
        {savedMsg && (
          <div className="badge green" style={{ alignSelf: 'flex-start' }}>
            <Check size={13} /> {savedMsg}
          </div>
        )}

        <div className="field">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <label>
              GEMINI_API_KEY{' '}
              {status?.GEMINI_API_KEY.isSet ? (
                <span style={{ color: 'var(--green)' }}>({status.GEMINI_API_KEY.preview})</span>
              ) : (
                <span style={{ color: 'var(--text-muted)' }}>(not set)</span>
              )}
            </label>
            <a
              href="https://aistudio.google.com/apikey"
              target="_blank"
              rel="noreferrer"
              style={{ fontSize: 11, color: '#93c5fd', display: 'inline-flex', alignItems: 'center', gap: 3 }}
            >
              Get Key <ExternalLink size={11} />
            </a>
          </div>
          <div style={{ display: 'flex', gap: 6 }}>
            <input
              className="input"
              type="password"
              placeholder="AIza..."
              value={gemini}
              onChange={(e) => setGemini(e.target.value)}
            />
            <button
              type="button"
              className="btn sm"
              disabled={testing === 'gemini'}
              onClick={() => handleTest('gemini')}
            >
              <PlugZap size={13} /> {testing === 'gemini' ? 'Testing...' : 'Test'}
            </button>
          </div>
          {testResults.gemini && (
            <span style={{ fontSize: 12, color: testResults.gemini.ok ? 'var(--green)' : 'var(--red)' }}>
              {testResults.gemini.message}
            </span>
          )}
        </div>

        <div className="field">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <label>
              OPENAI_API_KEY{' '}
              {status?.OPENAI_API_KEY.isSet ? (
                <span style={{ color: 'var(--green)' }}>({status.OPENAI_API_KEY.preview})</span>
              ) : (
                <span style={{ color: 'var(--text-muted)' }}>(not set)</span>
              )}
            </label>
            <a
              href="https://platform.openai.com/api-keys"
              target="_blank"
              rel="noreferrer"
              style={{ fontSize: 11, color: '#93c5fd', display: 'inline-flex', alignItems: 'center', gap: 3 }}
            >
              Get Key <ExternalLink size={11} />
            </a>
          </div>
          <div style={{ display: 'flex', gap: 6 }}>
            <input
              className="input"
              type="password"
              placeholder="sk-..."
              value={openai}
              onChange={(e) => setOpenai(e.target.value)}
            />
            <button
              type="button"
              className="btn sm"
              disabled={testing === 'openai'}
              onClick={() => handleTest('openai')}
            >
              <PlugZap size={13} /> {testing === 'openai' ? 'Testing...' : 'Test'}
            </button>
          </div>
          {testResults.openai && (
            <span style={{ fontSize: 12, color: testResults.openai.ok ? 'var(--green)' : 'var(--red)' }}>
              {testResults.openai.message}
            </span>
          )}
        </div>

        <div className="field">
          <label>
            GITHUB_TOKEN (optional){' '}
            {status?.GITHUB_TOKEN.isSet ? (
              <span style={{ color: 'var(--green)' }}>({status.GITHUB_TOKEN.preview})</span>
            ) : (
              <span style={{ color: 'var(--text-muted)' }}>(uses system Git auth)</span>
            )}
          </label>
          <input
            className="input"
            type="password"
            placeholder="ghp_... (optional)"
            value={github}
            onChange={(e) => setGithub(e.target.value)}
          />
        </div>

        <div className="modal-actions">
          <button type="button" className="btn" onClick={onClose}>
            Close
          </button>
          <button type="submit" className="btn primary" disabled={busy}>
            {busy ? 'Saving...' : 'Save Keys'}
          </button>
        </div>
      </form>
    </div>
  );
}
