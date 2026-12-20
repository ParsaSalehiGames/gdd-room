import React from 'react';
import { Palette, Sun, Moon, Check, Type } from 'lucide-react';
import type { CustomThemeConfig, ThemeId, TypographyConfig } from '../types';

interface Props {
  theme: ThemeId;
  customTheme: CustomThemeConfig;
  typography: TypographyConfig;
  onSelectTheme: (t: ThemeId) => void;
  onChangeCustom: (cfg: CustomThemeConfig) => void;
  onChangeTypography: (cfg: TypographyConfig) => void;
  onClose: () => void;
}

const DARK_THEMES: Array<{ id: ThemeId; label: string; bg: string; accent: string }> = [
  { id: 'terracotta', label: 'Warm Terracotta', bg: '#151513', accent: '#e86f3a' },
  { id: 'midnight', label: 'Linear Midnight', bg: '#11131a', accent: '#6366f1' },
  { id: 'emerald', label: 'Emerald Forest', bg: '#101815', accent: '#10b981' },
  { id: 'amber', label: 'Cyber Amber', bg: '#171510', accent: '#f59e0b' },
];

const LIGHT_THEMES: Array<{ id: ThemeId; label: string; bg: string; accent: string }> = [
  { id: 'light', label: 'Paper Light', bg: '#f5f4ef', accent: '#d95b26' },
  { id: 'snow', label: 'Snow Studio', bg: '#f8fafc', accent: '#2563eb' },
  { id: 'mint', label: 'Mint Daylight', bg: '#f3f8f5', accent: '#059669' },
  { id: 'lavender', label: 'Lavender Mist', bg: '#f6f5fb', accent: '#7c3aed' },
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

export function ThemePicker({
  theme,
  customTheme,
  typography,
  onSelectTheme,
  onChangeCustom,
  onChangeTypography,
  onClose,
}: Props) {
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-card"
        style={{ maxWidth: 540, maxHeight: '88vh', overflowY: 'auto' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span className="icon-box accent">
            <Palette size={16} />
          </span>
          <h2>Themes, Fonts & Size</h2>
        </div>

        <div>
          <div style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--text-muted)', marginBottom: 8 }}>
            LIGHT THEMES
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
            {LIGHT_THEMES.map((t) => (
              <button
                key={t.id}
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

        {/* Custom Color Theme */}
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
                className={`btn sm ${customTheme.base === 'light' && theme === 'custom' ? 'primary' : ''}`}
                onClick={() => {
                  onChangeCustom({ ...customTheme, base: 'light' });
                  onSelectTheme('custom');
                }}
              >
                <Sun size={13} /> Light Base
              </button>
              <button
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

        {/* Typography: Font Family & Font Size */}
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

        <div className="modal-actions">
          <button className="btn primary" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
