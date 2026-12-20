import React, { useState } from 'react';
import { Lock, LogIn, UserPlus, Shield, X } from 'lucide-react';
import { api } from '../api';
import type { AuthState, AuthUser } from '../types';

interface Props {
  auth: AuthState;
  blocking: boolean;
  onAuthenticated: (user: AuthUser) => void;
  onClose?: () => void;
}

export function AuthModal({ auth, blocking, onAuthenticated, onClose }: Props) {
  const canRegister = auth.registrationOpen !== false || !auth.hasUsers;
  const [mode, setMode] = useState<'login' | 'register'>(!auth.hasUsers ? 'register' : 'login');
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      if (mode === 'register') {
        const res = await api.register({
          username: username.trim(),
          password,
          displayName: displayName.trim() || username.trim(),
        });
        onAuthenticated(res.user);
      } else {
        const res = await api.login({
          username: username.trim(),
          password,
        });
        onAuthenticated(res.user);
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="modal-backdrop"
      style={blocking ? { background: 'var(--bg-root)', backdropFilter: 'none' } : undefined}
      onClick={() => {
        if (!blocking && onClose) onClose();
      }}
    >
      <form
        className="modal-card"
        style={{ maxWidth: 420 }}
        onClick={(e) => e.stopPropagation()}
        onSubmit={handleSubmit}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span className="icon-box accent">
              <Lock size={16} />
            </span>
            <div>
              <h2>{mode === 'login' ? 'Sign In to GDD Room' : 'Create Studio Account'}</h2>
              <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                {auth.vpsMode ? 'VPS Team Server Mode' : 'Local Studio Mode'}
              </div>
            </div>
          </div>
          {!blocking && onClose && (
            <button type="button" className="btn ghost sm" onClick={onClose} title="Close">
              <X size={15} />
            </button>
          )}
        </div>

        {!auth.hasUsers && (
          <div
            className="badge accent"
            style={{ alignSelf: 'flex-start', borderRadius: 8, padding: '6px 10px' }}
          >
            <Shield size={13} /> First account created becomes the studio admin
          </div>
        )}

        {canRegister && (
          <div style={{ display: 'flex', gap: 6 }}>
            <button
              type="button"
              className={`btn sm ${mode === 'login' ? 'primary' : ''}`}
              style={{ flex: 1 }}
              onClick={() => {
                setMode('login');
                setError('');
              }}
            >
              <LogIn size={13} /> Sign In
            </button>
            <button
              type="button"
              className={`btn sm ${mode === 'register' ? 'primary' : ''}`}
              style={{ flex: 1 }}
              onClick={() => {
                setMode('register');
                setError('');
              }}
            >
              <UserPlus size={13} /> Register
            </button>
          </div>
        )}

        {error && <div className="error-banner">{error}</div>}

        {mode === 'register' && (
          <div className="field">
            <label>Display Name</label>
            <input
              className="input"
              dir="auto"
              placeholder="e.g. Alex Mercer"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              autoComplete="name"
            />
          </div>
        )}

        <div className="field">
          <label>Username</label>
          <input
            className="input"
            placeholder="e.g. alex"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            autoComplete="username"
            required
          />
        </div>

        <div className="field">
          <label>Password</label>
          <input
            className="input"
            type="password"
            placeholder={mode === 'register' ? 'At least 8 characters' : 'Enter password'}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
            minLength={mode === 'register' ? 8 : undefined}
            required
          />
        </div>

        <div className="modal-actions">
          {!blocking && onClose && (
            <button type="button" className="btn" onClick={onClose}>
              Cancel
            </button>
          )}
          <button
            type="submit"
            className="btn primary"
            style={blocking ? { width: '100%' } : undefined}
            disabled={busy || !username.trim() || !password}
          >
            {busy
              ? mode === 'login'
                ? 'Signing in...'
                : 'Creating account...'
              : mode === 'login'
                ? 'Sign In'
                : 'Create Account'}
          </button>
        </div>
      </form>
    </div>
  );
}
