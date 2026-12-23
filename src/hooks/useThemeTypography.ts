import { useEffect, useState } from 'react';
import type { CustomThemeConfig, ThemeId, TypographyConfig } from '../types';

const BG_HEX_MAP: Record<string, string> = {
  terracotta: '#151513',
  midnight: '#11131a',
  emerald: '#101815',
  amber: '#171510',
  nord: '#1d2431',
  rose: '#191216',
  ocean: '#0d1724',
  violet: '#151021',
  light: '#eceae3',
  snow: '#f1f5f9',
  mint: '#e7f2ec',
  lavender: '#edeaf7',
  peach: '#f7ece2',
  sky: '#e4f0fc',
  cream: '#efe6d2',
  sage: '#e6ece6',
};

const LIGHT_THEMES = new Set(['light', 'snow', 'mint', 'lavender', 'peach', 'sky', 'cream', 'sage']);

export function useThemeTypography() {
  const [theme, setTheme] = useState<ThemeId>(() => {
    const saved = localStorage.getItem('studiolite.theme') as ThemeId | null;
    return saved || 'terracotta';
  });

  const [customTheme, setCustomTheme] = useState<CustomThemeConfig>(() => {
    try {
      const raw = localStorage.getItem('studiolite.customTheme');
      if (raw) return JSON.parse(raw) as CustomThemeConfig;
    } catch {
      // ignore
    }
    return { base: 'light', accent: '#e86f3a' };
  });

  const [typography, setTypography] = useState<TypographyConfig>(() => {
    try {
      const raw = localStorage.getItem('studiolite.typography');
      if (raw) return JSON.parse(raw) as TypographyConfig;
    } catch {
      // ignore
    }
    return {
      fontFamily:
        "'Plus Jakarta Sans', 'Vazirmatn', -apple-system, BlinkMacSystemFont, 'Segoe UI', Tahoma, sans-serif",
      fontSize: 14,
    };
  });

  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty('--font-sans', typography.fontFamily);
    document.body.style.fontSize = `${typography.fontSize}px`;
    try {
      localStorage.setItem('studiolite.typography', JSON.stringify(typography));
    } catch {
      // ignore
    }
  }, [typography]);

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'custom') {
      root.dataset.theme = customTheme.base === 'light' ? 'snow' : 'terracotta';
      root.style.setProperty('--accent', customTheme.accent);
      root.style.setProperty('--accent-hover', customTheme.accent);
      root.style.setProperty('--accent-soft', `${customTheme.accent}24`);
    } else {
      root.dataset.theme = theme;
      root.style.removeProperty('--accent');
      root.style.removeProperty('--accent-hover');
      root.style.removeProperty('--accent-soft');
    }
    try {
      localStorage.setItem('studiolite.theme', theme);
      localStorage.setItem('studiolite.customTheme', JSON.stringify(customTheme));
    } catch {
      // ignore
    }

    const isLight =
      LIGHT_THEMES.has(theme) || (theme === 'custom' && customTheme.base === 'light');
    const captionHex =
      theme === 'custom'
        ? customTheme.base === 'light'
          ? '#f1f5f9'
          : '#151513'
        : BG_HEX_MAP[theme] || '#151513';
    const w = window as unknown as {
      chrome?: { webview?: { postMessage: (msg: unknown) => void } };
    };
    w.chrome?.webview?.postMessage({ action: 'setWindowTheme', dark: !isLight, bgHex: captionHex });
  }, [theme, customTheme]);

  return {
    theme,
    setTheme,
    customTheme,
    setCustomTheme,
    typography,
    setTypography,
  };
}
