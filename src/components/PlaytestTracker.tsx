import React, { useEffect, useState } from 'react';
import {
  Bug,
  CheckSquare,
  Clock,
  Play,
  Pause,
  Plus,
  Trash2,
  ArrowUpRight,
  ImagePlus,
  ClipboardPaste,
  X,
  Package,
} from 'lucide-react';
import { api } from '../api';
import type { PlaytestBug, PlaytestData } from '../types';
import type { LightboxImage } from './LightboxModal';

interface Props {
  projectId: string;
  data: PlaytestData;
  onSave: (next: PlaytestData) => Promise<void>;
  onSendBugToKanban: (bug: PlaytestBug) => Promise<void>;
  onOpenLightbox: (images: LightboxImage[], index: number) => void;
}

function formatDuration(totalSec: number): string {
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function PlaytestTracker({ projectId, data, onSave, onSendBugToKanban, onOpenLightbox }: Props) {
  const [running, setRunning] = useState(false);
  const [sessionSec, setSessionSec] = useState(0);

  const [bugTitle, setBugTitle] = useState('');
  const [bugSeverity, setBugSeverity] = useState<PlaytestBug['severity']>('High');
  const [bugNotes, setBugNotes] = useState('');
  const [bugImage, setBugImage] = useState('');

  const [buildVer, setBuildVer] = useState('');
  const [buildNotes, setBuildNotes] = useState('');
  const [checkText, setCheckText] = useState('');

  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => setSessionSec((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, [running]);

  const stopAndLogTimer = async () => {
    setRunning(false);
    if (sessionSec > 0) {
      const added = sessionSec;
      setSessionSec(0);
      await onSave({ ...data, totalSeconds: (data.totalSeconds || 0) + added });
    }
  };

  const uploadBugImg = async (file: File) => {
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error('Failed to read screenshot'));
      reader.readAsDataURL(file);
    });
    const res = await api.uploadAsset(projectId, file.name || `bug-${Date.now()}.png`, dataUrl);
    setBugImage(res.path);
  };

  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of Array.from(items)) {
        if (item.type.startsWith('image/')) {
          const f = item.getAsFile();
          if (f) {
            e.preventDefault();
            uploadBugImg(f);
            return;
          }
        }
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [projectId]);

  const addBug = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bugTitle.trim()) return;
    const bug: PlaytestBug = {
      id: `bug-${Math.random().toString(36).slice(2, 7)}`,
      title: bugTitle.trim(),
      severity: bugSeverity,
      status: 'Open',
      build: data.builds[0]?.version || 'v0.1.0',
      notes: bugNotes.trim(),
      image: bugImage,
      date: new Date().toISOString().slice(0, 10),
    };
    setBugTitle('');
    setBugNotes('');
    setBugImage('');
    await onSave({ ...data, bugs: [bug, ...data.bugs] });
  };

  const addBuild = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!buildVer.trim()) return;
    const b = {
      id: `bld-${Date.now()}`,
      version: buildVer.trim(),
      date: new Date().toISOString().slice(0, 10),
      notes: buildNotes.trim(),
    };
    setBuildVer('');
    setBuildNotes('');
    await onSave({ ...data, builds: [b, ...data.builds] });
  };

  const addCheck = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!checkText.trim()) return;
    const item = { id: `chk-${Date.now()}`, text: checkText.trim(), done: false };
    setCheckText('');
    await onSave({ ...data, checklist: [...data.checklist, item] });
  };

  const doneChecks = data.checklist.filter((c) => c.done).length;
  const checkPct = data.checklist.length ? Math.round((doneChecks / data.checklist.length) * 100) : 0;

  return (
    <div className="page-wrap" style={{ maxWidth: 1120, margin: '0 auto', width: '100%' }}>
      <div className="page-header">
        <h2>
          <span className="icon-box red" style={{ background: 'var(--red-soft)', color: 'var(--red)' }}>
            <Bug size={16} />
          </span>
          Playtest, Builds & Timer
          <span className="badge">PLAYTEST.json</span>
        </h2>

        {/* Live Project Dev Timer */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span className="badge" style={{ fontFamily: 'var(--font-mono)', fontSize: 13 }}>
            <Clock size={13} /> {formatDuration((data.totalSeconds || 0) + sessionSec)}
          </span>
          {running ? (
            <button className="btn primary sm" onClick={stopAndLogTimer}>
              <Pause size={13} /> Save Session
            </button>
          ) : (
            <button className="btn sm" onClick={() => setRunning(true)}>
              <Play size={13} /> Start Timer
            </button>
          )}
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1.35fr 1fr', gap: 16, alignItems: 'start' }}>
        {/* Left: Bug Tracker */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <form className="panel-box" onSubmit={addBug}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <strong style={{ fontSize: 13.5 }}>Report Playtest Bug</strong>
              <span className="badge green" style={{ fontSize: 11 }}>
                <ClipboardPaste size={11} /> Ctrl+V screenshot
              </span>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 125px auto', gap: 8 }}>
              <input
                className="input"
                dir="auto"
                placeholder="Bug title (e.g. Player clips through sewer grate)..."
                value={bugTitle}
                onChange={(e) => setBugTitle(e.target.value)}
                required
              />
              <select
                className="select"
                value={bugSeverity}
                onChange={(e) => setBugSeverity(e.target.value as PlaytestBug['severity'])}
              >
                <option value="Critical">Critical</option>
                <option value="High">High</option>
                <option value="Medium">Medium</option>
                <option value="Low">Low</option>
              </select>
              <button className="btn primary sm" type="submit">
                <Plus size={13} /> Add
              </button>
            </div>
            <textarea
              className="textarea"
              dir="auto"
              rows={2}
              placeholder="Steps to reproduce..."
              value={bugNotes}
              onChange={(e) => setBugNotes(e.target.value)}
            />
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <label className="btn sm" style={{ cursor: 'pointer' }}>
                <ImagePlus size={13} /> Attach Screenshot
                <input
                  type="file"
                  accept="image/*"
                  style={{ display: 'none' }}
                  onChange={(e) => e.target.files?.[0] && uploadBugImg(e.target.files[0])}
                />
              </label>
              {bugImage && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <img
                    src={`/api/projects/${projectId}/asset-file?path=${encodeURIComponent(bugImage)}`}
                    alt="bug"
                    style={{ width: 44, height: 30, objectFit: 'cover', borderRadius: 6 }}
                  />
                  <button type="button" className="btn ghost danger sm" onClick={() => setBugImage('')}>
                    <X size={12} />
                  </button>
                </div>
              )}
            </div>
          </form>

          {data.bugs.length === 0 ? (
            <div className="empty-state" style={{ padding: 24 }}>
              No playtest bugs logged yet.
            </div>
          ) : (
            data.bugs.map((bug) => (
              <div key={bug.id} className="panel-box" style={{ gap: 8 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                    <span className={`badge ${bug.severity === 'Critical' || bug.severity === 'High' ? 'red' : 'amber'}`}>
                      {bug.severity}
                    </span>
                    <span className="badge">{bug.build}</span>
                    <strong style={{ textDecoration: bug.status === 'Fixed' ? 'line-through' : 'none', opacity: bug.status === 'Fixed' ? 0.6 : 1 }}>
                      {bug.title}
                    </strong>
                  </div>
                  <div style={{ display: 'flex', gap: 4 }}>
                    <button
                      className={`btn sm ${bug.status === 'Fixed' ? 'primary' : ''}`}
                      onClick={() =>
                        onSave({
                          ...data,
                          bugs: data.bugs.map((b) =>
                            b.id === bug.id ? { ...b, status: b.status === 'Fixed' ? 'Open' : 'Fixed' } : b
                          ),
                        })
                      }
                    >
                      {bug.status === 'Fixed' ? 'Fixed ✓' : 'Mark Fixed'}
                    </button>
                    <button className="btn ghost sm" title="Send to Kanban" onClick={() => onSendBugToKanban(bug)}>
                      <ArrowUpRight size={13} />
                    </button>
                    <button
                      className="btn ghost danger sm"
                      onClick={() => onSave({ ...data, bugs: data.bugs.filter((b) => b.id !== bug.id) })}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
                {bug.notes && <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', unicodeBidi: 'plaintext' }}>{bug.notes}</div>}
                {bug.image && (
                  <img
                    src={`/api/projects/${projectId}/asset-file?path=${encodeURIComponent(bug.image)}`}
                    alt={bug.title}
                    style={{ maxWidth: 280, borderRadius: 8, border: '1px solid var(--border)', cursor: 'zoom-in' }}
                    onClick={() =>
                      onOpenLightbox(
                        [{ src: `/api/projects/${projectId}/asset-file?path=${encodeURIComponent(bug.image)}`, title: bug.title, relPath: bug.image }],
                        0
                      )
                    }
                  />
                )}
              </div>
            ))
          )}
        </div>

        {/* Right: Ship Checklist + Build Log */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div className="panel-box" style={{ gap: 10 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <strong style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13.5 }}>
                <CheckSquare size={15} style={{ color: 'var(--green)' }} /> Ship & Playtest Checklist
              </strong>
              <span className="badge green">{checkPct}%</span>
            </div>
            <div className="progress-track">
              <div className="progress-fill" style={{ width: `${checkPct}%` }} />
            </div>
            {data.checklist.map((item) => (
              <div key={item.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, fontSize: 13 }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', flex: 1 }}>
                  <input
                    type="checkbox"
                    checked={item.done}
                    onChange={() =>
                      onSave({
                        ...data,
                        checklist: data.checklist.map((c) => (c.id === item.id ? { ...c, done: !c.done } : c)),
                      })
                    }
                  />
                  <span style={{ textDecoration: item.done ? 'line-through' : 'none', opacity: item.done ? 0.55 : 1 }}>
                    {item.text}
                  </span>
                </label>
                <button
                  className="btn ghost danger sm"
                  style={{ padding: 3 }}
                  onClick={() => onSave({ ...data, checklist: data.checklist.filter((c) => c.id !== item.id) })}
                >
                  <X size={12} />
                </button>
              </div>
            ))}
            <form onSubmit={addCheck} style={{ display: 'flex', gap: 6 }}>
              <input
                className="input"
                dir="auto"
                style={{ padding: '5px 8px', fontSize: 12.5 }}
                placeholder="Add checklist item..."
                value={checkText}
                onChange={(e) => setCheckText(e.target.value)}
              />
              <button className="btn sm" type="submit">
                <Plus size={13} />
              </button>
            </form>
          </div>

          <div className="panel-box" style={{ gap: 10 }}>
            <strong style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13.5 }}>
              <Package size={15} style={{ color: 'var(--blue)' }} /> Build History
            </strong>
            <form onSubmit={addBuild} style={{ display: 'flex', gap: 6 }}>
              <input
                className="input"
                style={{ width: 95, padding: '5px 8px', fontSize: 12 }}
                placeholder="v0.2.0"
                value={buildVer}
                onChange={(e) => setBuildVer(e.target.value)}
                required
              />
              <input
                className="input"
                dir="auto"
                style={{ padding: '5px 8px', fontSize: 12 }}
                placeholder="Build notes..."
                value={buildNotes}
                onChange={(e) => setBuildNotes(e.target.value)}
              />
              <button className="btn primary sm" type="submit">
                <Plus size={13} />
              </button>
            </form>
            {data.builds.map((b) => (
              <div key={b.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12.5, paddingBottom: 6, borderBottom: '1px solid var(--border)' }}>
                <div>
                  <span className="badge accent" style={{ marginRight: 6 }}>{b.version}</span>
                  <span>{b.notes}</span>
                </div>
                <span style={{ fontSize: 11, color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>{b.date}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
