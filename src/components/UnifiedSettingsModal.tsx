import React, { useEffect, useState } from 'react';
import {
  Palette,
  Sun,
  Moon,
  Check,
  Type,
  KeyRound,
  PlugZap,
  ExternalLink,
  User,
  LogOut,
  LogIn,
  Server,
  Shield,
  Settings,
  X,
} from 'lucide-react';
import { api } from '../api';
import type {
  AiProvider,
  AuthState,
  CustomThemeConfig,
  EnvStatus,
  ThemeId,
  TypographyConfig,
} from '../types';

export type SettingsTab = 'appearance' | 'ai' | 'account';

interface Props {
  initialTab?: SettingsTab;
  theme: ThemeId;
  customTheme: CustomThemeConfig;
  typography: TypographyConfig;
  auth: AuthState | null;
  onSelectTheme: (t: ThemeId) => void;
  onChangeCustom: (cfg: CustomThemeConfig) => void;
  onChangeTypography: (cfg: TypographyConfig) => void;
  onEnvUpdated?: (status: EnvStatus) => void;
  onOpenAuth: () => void;
  onLogout: () => Promise<void>;
  onClose: () => void;
}

const DARK_THEMES: Array<{ id: ThemeId; label: string; bg: string; accent: string }> = [
  { id: 'terracotta', label: 'Warm Terracotta', bg: '#151513', accent: '#e86f3a' },
  { id: 'midnight', label: 'Linear Midnight', bg: '#11131a', accent: '#6366f1' },
  { id: 'emerald', label: 'Emerald Forest', bg: '#101815', accent: '#10b981' },
  { id: 'amber', label: 'Cyber Amber', bg: '#171510', accent: '#f59e0b' },
  { id: 'nord', label: 'Nord Arctic', bg: '#19202b', accent: '#88c0d0' },
  { id: 'rose', label: 'Obsidian Rose', bg: '#1a1216', accent: '#f43f5e' },
  { id: 'ocean', label: 'Deep Ocean', bg: '#0c1622', accent: '#0ea5e9' },
  { id: 'violet', label: 'Neon Violet', bg: '#151021', accent: '#a855f7' },
];

const LIGHT_THEMES: Array<{ id: ThemeId; label: string; bg: string; accent: string }> = [
  { id: 'light', label: 'Paper Light', bg: '#f5f4ef', accent: '#d95b26' },
  { id: 'snow', label: 'Snow Studio', bg: '#f8fafc', accent: '#2563eb' },
  { id: 'mint', label: 'Mint Daylight', bg: '#f3f8f5', accent: '#059669' },
  { id: 'lavender', label: 'Lavender Mist', bg: '#f6f5fb', accent: '#7c3aed' },
  { id: 'peach', label: 'Warm Peach', bg: '#fdf6f0', accent: '#ea580c' },
  { id: 'sky', label: 'Clean Sky', bg: '#f0f7ff', accent: '#0284c7' },
  { id: 'cream', label: 'Sepia Cream', bg: '#f7f1e3', accent: '#b45309' },
  { id: 'sage', label: 'Quiet Sage', bg: '#f2f5f2', accent: '#16a34a' },
];

const FONT_PRESETS = [
  {
    label: 'Studio Default (Plus Jakarta + Vazirmatn)',
    value: "'Plus Jakarta Sans', 'Vazirmatn', -apple-system, BlinkMacSystemFont, 'Segoe UI', Tahoma, sans-serif",
  },
  {
    label: 'Vazirmatn (Clean Persian & Latin)',
    value: "'Vazirmatn', 'Plus Jakarta Sans', Tahoma, sans-serif",
  },
  {
    label: 'Editorial Serif (Georgia + Vazirmatn)',
    value: "Georgia, 'Vazirmatn', serif",
  },
  {
    label: 'System UI (Segoe UI + Tahoma)',
    value: "'Segoe UI', Tahoma, sans-serif",
  },
  {
    label: 'Studio Mono (IBM Plex Mono + Vazirmatn)',
    value: "'IBM Plex Mono', 'Vazirmatn', Consolas, monospace",
  },
];

export function UnifiedSettingsModal({
  initialTab = 'appearance',
  theme,
  customTheme,
  typography,
  auth,
  onSelectTheme,
  onChangeCustom,
  onChangeTypography,
  onEnvUpdated,
  onOpenAuth,
  onLogout,
  onClose,
}: Props) {
  const [tab, setTab] = useState<SettingsTab>(initialTab);
  const [status, setStatus] = useState<EnvStatus | null>(null);

  const [gemini, setGemini] = useState('');
  const [openai, setOpenai] = useState('');
  const [anthropic, setAnthropic] = useState('');
  const [openrouter, setOpenrouter] = useState('');
  const [ollamaUrl, setOllamaUrl] = useState('');
  const [customBaseUrl, setCustomBaseUrl] = useState('');
  const [customApiKey, setCustomApiKey] = useState('');
  const [customModel, setCustomModel] = useState('');
  const [github, setGithub] = useState('');

  const [savedMsg, setSavedMsg] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [testResults, setTestResults] = useState<
    Partial<Record<AiProvider, { ok: boolean; message: string }>>
  >({});
  const [testing, setTesting] = useState<AiProvider | null>(null);

  useEffect(() => {
    api
      .getEnv()
      .then((res) => {
        setStatus(res);
        if (res.OLLAMA_BASE_URL?.value) setOllamaUrl(res.OLLAMA_BASE_URL.value);
        if (res.CUSTOM_AI_BASE_URL?.value) setCustomBaseUrl(res.CUSTOM_AI_BASE_URL.value);
        if (res.CUSTOM_AI_MODEL?.value) setCustomModel(res.CUSTOM_AI_MODEL.value);
      })
      .catch((err) => setError((err as Error).message));
  }, []);

  const handleSaveEnv = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSavedMsg('');
    setBusy(true);
    try {
      const updates: Partial<Record<keyof EnvStatus, string>> = {};
      if (gemini.trim()) updates.GEMINI_API_KEY = gemini.trim();
      if (openai.trim()) updates.OPENAI_API_KEY = openai.trim();
      if (anthropic.trim()) updates.ANTHROPIC_API_KEY = anthropic.trim();
      if (openrouter.trim()) updates.OPENROUTER_API_KEY = openrouter.trim();
      if (ollamaUrl.trim()) updates.OLLAMA_BASE_URL = ollamaUrl.trim();
      if (customBaseUrl.trim()) updates.CUSTOM_AI_BASE_URL = customBaseUrl.trim();
      if (customApiKey.trim()) updates.CUSTOM_AI_API_KEY = customApiKey.trim();
      if (customModel.trim()) updates.CUSTOM_AI_MODEL = customModel.trim();
      if (github.trim()) updates.GITHUB_TOKEN = github.trim();

      const next = await api.saveEnv(updates);
      setStatus(next);
      onEnvUpdated?.(next);
      setGemini('');
      setOpenai('');
      setAnthropic('');
      setOpenrouter('');
      setCustomApiKey('');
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
      const updates: Partial<Record<keyof EnvStatus, string>> = {};
      if (provider === 'gemini' && gemini.trim()) updates.GEMINI_API_KEY = gemini.trim();
      if (provider === 'openai' && openai.trim()) updates.OPENAI_API_KEY = openai.trim();
      if (provider === 'anthropic' && anthropic.trim()) updates.ANTHROPIC_API_KEY = anthropic.trim();
      if (provider === 'openrouter' && openrouter.trim()) updates.OPENROUTER_API_KEY = openrouter.trim();
      if (provider === 'ollama' && ollamaUrl.trim()) updates.OLLAMA_BASE_URL = ollamaUrl.trim();
      if (provider === 'custom') {
        if (customBaseUrl.trim()) updates.CUSTOM_AI_BASE_URL = customBaseUrl.trim();
        if (customApiKey.trim()) updates.CUSTOM_AI_API_KEY = customApiKey.trim();
        if (customModel.trim()) updates.CUSTOM_AI_MODEL = customModel.trim();
      }

      if (Object.keys(updates).length > 0) {
        const next = await api.saveEnv(updates);
        setStatus(next);
        onEnvUpdated?.(next);
        if (provider === 'gemini') setGemini('');
        if (provider === 'openai') setOpenai('');
        if (provider === 'anthropic') setAnthropic('');
        if (provider === 'openrouter') setOpenrouter('');
        if (provider === 'custom') setCustomApiKey('');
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

  const handleLogoutClick = async () => {
    setLoggingOut(true);
    try {
      await onLogout();
    } finally {
      setLoggingOut(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-card"
        style={{ maxWidth: 620, maxHeight: '88vh', display: 'flex', flexDirection: 'column' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span className="icon-box accent">
              <Settings size={16} />
            </span>
            <h2>Studio Settings</h2>
          </div>
          <button type="button" className="btn ghost sm" onClick={onClose} title="Close">
            <X size={15} />
          </button>
        </div>

        <div className="settings-tabs">
          <button
            type="button"
            className={`pill-filter ${tab === 'appearance' ? 'active' : ''}`}
            onClick={() => setTab('appearance')}
          >
            <Palette size={13} /> Appearance
          </button>
          <button
            type="button"
            className={`pill-filter ${tab === 'ai' ? 'active' : ''}`}
            onClick={() => setTab('ai')}
          >
            <KeyRound size={13} /> AI & APIs
          </button>
          <button
            type="button"
            className={`pill-filter ${tab === 'account' ? 'active' : ''}`}
            onClick={() => setTab('account')}
          >
            <User size={13} /> Account
          </button>
        </div>

        <div style={{ overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 14, paddingRight: 4 }}>
          {tab === 'appearance' && (
            <>
              <div>
                <div style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--text-muted)', marginBottom: 8 }}>
                  LIGHT THEMES
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                  {LIGHT_THEMES.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      className="btn"
                      style={{
                        justifyContent: 'space-between',
                        padding: '9px 12px',
                        borderColor: theme === t.id ? 'var(--accent)' : undefined,
                      }}
                      onClick={() => onSelectTheme(t.id)}
                    >
                      <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <span
                          style={{
                            width: 16,
                            height: 16,
                            borderRadius: '50%',
                            background: `linear-gradient(135deg, ${t.bg} 45%, ${t.accent} 55%)`,
                            border: '1px solid rgba(0,0,0,0.2)',
                          }}
                        />
                        {t.label}
                      </span>
                      {theme === t.id && <Check size={14} style={{ color: 'var(--accent)' }} />}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--text-muted)', marginBottom: 8 }}>
                  DARK THEMES
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                  {DARK_THEMES.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      className="btn"
                      style={{
                        justifyContent: 'space-between',
                        padding: '9px 12px',
                        borderColor: theme === t.id ? 'var(--accent)' : undefined,
                      }}
                      onClick={() => onSelectTheme(t.id)}
                    >
                      <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <span
                          style={{
                            width: 16,
                            height: 16,
                            borderRadius: '50%',
                            background: `linear-gradient(135deg, ${t.bg} 45%, ${t.accent} 55%)`,
                            border: '1px solid rgba(255,255,255,0.2)',
                          }}
                        />
                        {t.label}
                      </span>
                      {theme === t.id && <Check size={14} style={{ color: 'var(--accent)' }} />}
                    </button>
                  ))}
                </div>
              </div>

              <div className="panel-box" style={{ padding: 14, gap: 10 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <strong style={{ fontSize: 13 }}>Custom Theme</strong>
                  {theme === 'custom' && <span className="badge accent">Active</span>}
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, cursor: 'pointer' }}>
                    Accent Color:
                    <input
                      type="color"
                      value={customTheme.accent}
                      onChange={(e) => {
                        onChangeCustom({ ...customTheme, accent: e.target.value });
                        onSelectTheme('custom');
                      }}
                      style={{ width: 34, height: 28, border: 'none', background: 'none', cursor: 'pointer' }}
                    />
                  </label>
                  <div style={{ display: 'flex', gap: 6, marginLeft: 'auto' }}>
                    <button
                      type="button"
                      className={`btn sm ${customTheme.base === 'light' && theme === 'custom' ? 'primary' : ''}`}
                      onClick={() => {
                        onChangeCustom({ ...customTheme, base: 'light' });
                        onSelectTheme('custom');
                      }}
                    >
                      <Sun size={13} /> Light Base
                    </button>
                    <button
                      type="button"
                      className={`btn sm ${customTheme.base === 'dark' && theme === 'custom' ? 'primary' : ''}`}
                      onClick={() => {
                        onChangeCustom({ ...customTheme, base: 'dark' });
                        onSelectTheme('custom');
                      }}
                    >
                      <Moon size={13} /> Dark Base
                    </button>
                  </div>
                </div>
              </div>

              <div className="panel-box" style={{ padding: 14, gap: 12 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontWeight: 600, fontSize: 13 }}>
                  <Type size={15} style={{ color: 'var(--accent)' }} /> Font & Text Size
                </div>
                <div className="field">
                  <label>Font Family</label>
                  <select
                    className="select"
                    value={typography.fontFamily}
                    onChange={(e) => onChangeTypography({ ...typography, fontFamily: e.target.value })}
                  >
                    {FONT_PRESETS.map((f) => (
                      <option key={f.label} value={f.value}>
                        {f.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <label>Font Size</label>
                    <span className="badge">{typography.fontSize}px</span>
                  </div>
                  <input
                    type="range"
                    min={12}
                    max={20}
                    step={1}
                    value={typography.fontSize}
                    onChange={(e) => onChangeTypography({ ...typography, fontSize: Number(e.target.value) })}
                    style={{ width: '100%', accentColor: 'var(--accent)' }}
                  />
                </div>
              </div>
            </>
          )}

          {tab === 'ai' && (
            <form onSubmit={handleSaveEnv} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <p style={{ margin: 0, fontSize: 12, color: 'var(--text-secondary)' }}>
                Paste keys and click <strong>Test</strong> (auto-saves to <code>.env</code>). Leave secret fields blank to keep existing keys.
              </p>

              {error && <div className="error-banner">{error}</div>}
              {savedMsg && (
                <div className="badge green" style={{ alignSelf: 'flex-start' }}>
                  <Check size={13} /> {savedMsg}
                </div>
              )}

              {/* Gemini */}
              <div className="field">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <label>
                    Google Gemini (<code>GEMINI_API_KEY</code>){' '}
                    {status?.GEMINI_API_KEY?.isSet ? (
                      <span style={{ color: 'var(--green)' }}>({status.GEMINI_API_KEY.preview})</span>
                    ) : (
                      <span style={{ color: 'var(--text-muted)' }}>(not set)</span>
                    )}
                  </label>
                  <a
                    href="https://aistudio.google.com/apikey"
                    target="_blank"
                    rel="noreferrer"
                    style={{ fontSize: 11, color: 'var(--blue)', display: 'inline-flex', alignItems: 'center', gap: 3 }}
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

              {/* OpenAI */}
              <div className="field">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <label>
                    OpenAI ChatGPT (<code>OPENAI_API_KEY</code>){' '}
                    {status?.OPENAI_API_KEY?.isSet ? (
                      <span style={{ color: 'var(--green)' }}>({status.OPENAI_API_KEY.preview})</span>
                    ) : (
                      <span style={{ color: 'var(--text-muted)' }}>(not set)</span>
                    )}
                  </label>
                  <a
                    href="https://platform.openai.com/api-keys"
                    target="_blank"
                    rel="noreferrer"
                    style={{ fontSize: 11, color: 'var(--blue)', display: 'inline-flex', alignItems: 'center', gap: 3 }}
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

              {/* Anthropic Claude */}
              <div className="field">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <label>
                    Anthropic Claude (<code>ANTHROPIC_API_KEY</code>){' '}
                    {status?.ANTHROPIC_API_KEY?.isSet ? (
                      <span style={{ color: 'var(--green)' }}>({status.ANTHROPIC_API_KEY.preview})</span>
                    ) : (
                      <span style={{ color: 'var(--text-muted)' }}>(not set)</span>
                    )}
                  </label>
                  <a
                    href="https://console.anthropic.com/settings/keys"
                    target="_blank"
                    rel="noreferrer"
                    style={{ fontSize: 11, color: 'var(--blue)', display: 'inline-flex', alignItems: 'center', gap: 3 }}
                  >
                    Get Key <ExternalLink size={11} />
                  </a>
                </div>
                <div style={{ display: 'flex', gap: 6 }}>
                  <input
                    className="input"
                    type="password"
                    placeholder="sk-ant-..."
                    value={anthropic}
                    onChange={(e) => setAnthropic(e.target.value)}
                  />
                  <button
                    type="button"
                    className="btn sm"
                    disabled={testing === 'anthropic'}
                    onClick={() => handleTest('anthropic')}
                  >
                    <PlugZap size={13} /> {testing === 'anthropic' ? 'Testing...' : 'Test'}
                  </button>
                </div>
                {testResults.anthropic && (
                  <span style={{ fontSize: 12, color: testResults.anthropic.ok ? 'var(--green)' : 'var(--red)' }}>
                    {testResults.anthropic.message}
                  </span>
                )}
              </div>

              {/* OpenRouter */}
              <div className="field">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <label>
                    OpenRouter (<code>OPENROUTER_API_KEY</code>){' '}
                    {status?.OPENROUTER_API_KEY?.isSet ? (
                      <span style={{ color: 'var(--green)' }}>({status.OPENROUTER_API_KEY.preview})</span>
                    ) : (
                      <span style={{ color: 'var(--text-muted)' }}>(not set)</span>
                    )}
                  </label>
                  <a
                    href="https://openrouter.ai/keys"
                    target="_blank"
                    rel="noreferrer"
                    style={{ fontSize: 11, color: 'var(--blue)', display: 'inline-flex', alignItems: 'center', gap: 3 }}
                  >
                    Get Key <ExternalLink size={11} />
                  </a>
                </div>
                <div style={{ display: 'flex', gap: 6 }}>
                  <input
                    className="input"
                    type="password"
                    placeholder="sk-or-..."
                    value={openrouter}
                    onChange={(e) => setOpenrouter(e.target.value)}
                  />
                  <button
                    type="button"
                    className="btn sm"
                    disabled={testing === 'openrouter'}
                    onClick={() => handleTest('openrouter')}
                  >
                    <PlugZap size={13} /> {testing === 'openrouter' ? 'Testing...' : 'Test'}
                  </button>
                </div>
                {testResults.openrouter && (
                  <span style={{ fontSize: 12, color: testResults.openrouter.ok ? 'var(--green)' : 'var(--red)' }}>
                    {testResults.openrouter.message}
                  </span>
                )}
              </div>

              {/* Ollama Local */}
              <div className="field">
                <label>
                  Ollama Local (<code>OLLAMA_BASE_URL</code>){' '}
                  {status?.OLLAMA_BASE_URL?.isSet ? (
                    <span style={{ color: 'var(--green)' }}>({status.OLLAMA_BASE_URL.preview})</span>
                  ) : (
                    <span style={{ color: 'var(--text-muted)' }}>(default: http://localhost:11434)</span>
                  )}
                </label>
                <div style={{ display: 'flex', gap: 6 }}>
                  <input
                    className="input"
                    placeholder="http://localhost:11434"
                    value={ollamaUrl}
                    onChange={(e) => setOllamaUrl(e.target.value)}
                  />
                  <button
                    type="button"
                    className="btn sm"
                    disabled={testing === 'ollama'}
                    onClick={() => handleTest('ollama')}
                  >
                    <PlugZap size={13} /> {testing === 'ollama' ? 'Testing...' : 'Test'}
                  </button>
                </div>
                {testResults.ollama && (
                  <span style={{ fontSize: 12, color: testResults.ollama.ok ? 'var(--green)' : 'var(--red)' }}>
                    {testResults.ollama.message}
                  </span>
                )}
              </div>

              {/* Custom OpenAI-compatible API */}
              <div className="panel-box" style={{ padding: 12, gap: 10 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <strong style={{ fontSize: 12.5 }}>Custom OpenAI-Compatible API</strong>
                  <button
                    type="button"
                    className="btn sm"
                    disabled={testing === 'custom'}
                    onClick={() => handleTest('custom')}
                  >
                    <PlugZap size={13} /> {testing === 'custom' ? 'Testing...' : 'Test Custom'}
                  </button>
                </div>
                <div className="field">
                  <label>
                    Base URL (<code>CUSTOM_AI_BASE_URL</code>)
                  </label>
                  <input
                    className="input"
                    placeholder="https://api.example.com/v1"
                    value={customBaseUrl}
                    onChange={(e) => setCustomBaseUrl(e.target.value)}
                  />
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                  <div className="field">
                    <label>
                      API Key{' '}
                      {status?.CUSTOM_AI_API_KEY?.isSet ? (
                        <span style={{ color: 'var(--green)' }}>({status.CUSTOM_AI_API_KEY.preview})</span>
                      ) : (
                        <span style={{ color: 'var(--text-muted)' }}>(optional)</span>
                      )}
                    </label>
                    <input
                      className="input"
                      type="password"
                      placeholder="sk-..."
                      value={customApiKey}
                      onChange={(e) => setCustomApiKey(e.target.value)}
                    />
                  </div>
                  <div className="field">
                    <label>
                      Default Model (<code>CUSTOM_AI_MODEL</code>)
                    </label>
                    <input
                      className="input"
                      placeholder="e.g. deepseek-chat"
                      value={customModel}
                      onChange={(e) => setCustomModel(e.target.value)}
                    />
                  </div>
                </div>
                {testResults.custom && (
                  <span style={{ fontSize: 12, color: testResults.custom.ok ? 'var(--green)' : 'var(--red)' }}>
                    {testResults.custom.message}
                  </span>
                )}
              </div>

              {/* GitHub Token */}
              <div className="field">
                <label>
                  GitHub Token (<code>GITHUB_TOKEN</code>, optional){' '}
                  {status?.GITHUB_TOKEN?.isSet ? (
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
          )}

          {tab === 'account' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div className="panel-box" style={{ padding: 14, gap: 10 }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 600, fontSize: 13 }}>
                    <Server size={15} style={{ color: 'var(--accent)' }} /> Server & Sync Mode
                  </div>
                  <span className={`badge ${auth?.vpsMode ? 'blue' : 'green'}`}>
                    {auth?.vpsMode ? 'VPS Team Server' : 'Local Studio'}
                  </span>
                </div>
                <p style={{ margin: 0, fontSize: 12.5, color: 'var(--text-secondary)' }}>
                  {auth?.vpsMode
                    ? auth.required
                      ? 'Authentication is enforced on this VPS instance. Team projects sync live across connected members.'
                      : 'Running in VPS mode with optional sign-in.'
                    : 'Running locally on your machine. You can still sign in or create accounts to manage Personal vs Team workspaces.'}
                </p>
              </div>

              {auth?.user ? (
                <div className="panel-box" style={{ padding: 16, gap: 12 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                    <div
                      style={{
                        width: 40,
                        height: 40,
                        borderRadius: '50%',
                        background: 'var(--accent-soft)',
                        color: 'var(--accent)',
                        display: 'grid',
                        placeItems: 'center',
                        fontWeight: 700,
                        fontSize: 16,
                      }}
                    >
                      {(auth.user.displayName || auth.user.username).slice(0, 1).toUpperCase()}
                    </div>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontWeight: 700, fontSize: 14.5 }}>
                        {auth.user.displayName || auth.user.username}
                      </div>
                      <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>@{auth.user.username}</div>
                    </div>
                    <span className="badge accent">
                      <Shield size={11} /> {auth.user.role}
                    </span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                    <button
                      type="button"
                      className="btn danger sm"
                      disabled={loggingOut}
                      onClick={handleLogoutClick}
                    >
                      <LogOut size={13} /> {loggingOut ? 'Signing out...' : 'Sign Out'}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="panel-box" style={{ padding: 16, gap: 10, alignItems: 'flex-start' }}>
                  <div style={{ fontWeight: 600, fontSize: 13.5 }}>Not signed in</div>
                  <p style={{ margin: 0, fontSize: 12.5, color: 'var(--text-secondary)' }}>
                    Sign in or register an account to tag project ownership, share Team projects, and collaborate in real time.
                  </p>
                  <button
                    type="button"
                    className="btn primary sm"
                    onClick={() => {
                      onClose();
                      onOpenAuth();
                    }}
                  >
                    <LogIn size={13} /> Sign In / Register
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        {tab !== 'ai' && (
          <div className="modal-actions">
            <button type="button" className="btn primary" onClick={onClose}>
              Done
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
