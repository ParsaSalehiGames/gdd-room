import React, { useEffect, useState } from 'react';
import {
  FileText,
  Kanban,
  Lightbulb,
  ImagePlus,
  Sparkles,
  GitBranch,
  ArrowDownToLine,
  ArrowUpFromLine,
  Upload,
  FolderOpen,
  Code2,
  Play,
  Stethoscope,
  CheckCircle2,
  AlertCircle,
  XCircle,
  Link2,
  RefreshCw,
} from 'lucide-react';
import { api } from '../api';
import type {
  ConceptArtAsset,
  GitSummary,
  IdeaItem,
  ProjectDoctorReport,
  ProjectMeta,
  ProjectSummary,
  TaskBoard,
  TraceabilityReport,
} from '../types';

interface Props {
  project: ProjectSummary;
  meta: ProjectMeta;
  projectStateSnippet: string;
  board: TaskBoard;
  ideas: IdeaItem[];
  assets: ConceptArtAsset[];
  git: GitSummary;
  onNavigate: (
    view:
      | 'docs'
      | 'kanban'
      | 'ideas'
      | 'art'
      | 'git'
      | 'ai'
      | 'balance'
      | 'board'
      | 'playtest'
      | 'devlog'
      | 'dialogue'
  ) => void;
  onQuickGit: (op: 'pull' | 'push') => void;
  onCoverUploaded: (relPath: string) => Promise<void>;
  onNotify?: (msg: string) => void;
}

export function ProjectOverview({
  project,
  meta,
  projectStateSnippet,
  board,
  ideas,
  assets,
  git,
  onNavigate,
  onQuickGit,
  onCoverUploaded,
  onNotify,
}: Props) {
  const [dragOver, setDragOver] = useState(false);
  const [trace, setTrace] = useState<TraceabilityReport | null>(null);
  const [traceFilter, setTraceFilter] = useState('');
  const [expandedConceptId, setExpandedConceptId] = useState<string>('');
  const [doctor, setDoctor] = useState<ProjectDoctorReport | null>(null);
  const [doctorLoading, setDoctorLoading] = useState(false);

  const loadDoctor = async (projectId: string) => {
    setDoctorLoading(true);
    try {
      const report = await api.getProjectDoctor(projectId);
      setDoctor(report);
    } catch {
      setDoctor(null);
    } finally {
      setDoctorLoading(false);
    }
  };

  useEffect(() => {
    let active = true;
    api
      .getTraceability(project.id)
      .then((res) => {
        if (active) setTrace(res);
      })
      .catch(() => {
        if (active) setTrace(null);
      });
    setDoctorLoading(true);
    api
      .getProjectDoctor(project.id)
      .then((res) => {
        if (active) setDoctor(res);
      })
      .catch(() => {
        if (active) setDoctor(null);
      })
      .finally(() => {
        if (active) setDoctorLoading(false);
      });
    return () => {
      active = false;
    };
  }, [project.id, board, ideas, projectStateSnippet, git.dirtyCount]);

  const launch = async (target: 'explorer' | 'vscode' | 'engine') => {
    try {
      const res = await api.launchProject(project.id, target);
      onNotify?.(res.message);
    } catch (err) {
      onNotify?.((err as Error).message);
    }
  };

  let totalTasks = 0;
  let doneTasks = 0;
  for (const col of board.columns) {
    totalTasks += col.items.length;
    if (/done|complete|finished/i.test(col.name)) doneTasks += col.items.length;
  }
  const pct = totalTasks ? Math.round((doneTasks / totalTasks) * 100) : 0;

  const handleCoverFile = (file?: File) => {
    if (!file || !file.type.startsWith('image/')) return;
    const reader = new FileReader();
    reader.onload = async () => {
      if (typeof reader.result === 'string') {
        const res = await api.uploadAsset(project.id, file.name, reader.result);
        await onCoverUploaded(res.path);
      }
    };
    reader.readAsDataURL(file);
  };

  return (
    <div className="bento-page">
      <div
        className={`hero-banner ${dragOver ? 'drag-over' : ''}`}
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          handleCoverFile(e.dataTransfer.files?.[0]);
        }}
      >
        {meta.coverImage && (
          <img
            src={`/api/projects/${project.id}/asset-file?path=${encodeURIComponent(meta.coverImage)}`}
            alt={project.name}
          />
        )}
        <div className="hero-banner-scrim" />
        <div className="hero-banner-content">
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
              <span className="badge accent">{project.engine}</span>
              {git.isRepo && (
                <span className={`badge ${git.dirtyCount > 0 ? 'amber' : 'green'}`}>
                  <GitBranch size={11} /> {git.branch}
                </span>
              )}
              <span className="badge green">Disk Sync Live</span>
            </div>
            <h1 style={{ margin: 0, fontSize: 24, letterSpacing: '-0.02em' }}>{project.name}</h1>
            <div className="project-path" style={{ marginTop: 4 }}>
              {project.folderPath}
            </div>
          </div>

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button
              className="btn sm"
              onClick={() => launch('explorer')}
              title="Open project folder in Windows Explorer"
            >
              <FolderOpen size={13} /> Explorer
            </button>
            <button
              className="btn sm"
              onClick={() => launch('vscode')}
              title="Open project folder in VS Code"
            >
              <Code2 size={13} /> VS Code
            </button>
            <button
              className="btn sm"
              onClick={() => launch('engine')}
              title={`Launch ${project.engine}`}
            >
              <Play size={13} /> {project.engine}
            </button>
            <label className="btn sm" style={{ cursor: 'pointer' }} title="Drop or pick a cover banner">
              <Upload size={13} /> Cover
              <input
                type="file"
                accept="image/*"
                style={{ display: 'none' }}
                onChange={(e) => handleCoverFile(e.target.files?.[0])}
              />
            </label>
            {git.isRepo && git.remote && (
              <>
                <button className="btn sm" onClick={() => onQuickGit('pull')}>
                  <ArrowDownToLine size={13} /> Pull
                </button>
                <button className="btn sm" onClick={() => onQuickGit('push')}>
                  <ArrowUpFromLine size={13} /> Push
                </button>
              </>
            )}
            <button className="btn primary sm" onClick={() => onNavigate('ai')}>
              <Sparkles size={13} /> Ask AI
            </button>
          </div>
        </div>
      </div>

      <div className="bento-grid">
        {/* Card 1: GDD & Project State */}
        <div className="bento-card span-2">
          <div className="bento-card-header">
            <div className="bento-card-title">
              <span className="icon-box accent">
                <FileText size={15} />
              </span>
              Game Design & State
            </div>
            <button className="btn ghost sm" onClick={() => onNavigate('docs')}>
              Open GDD →
            </button>
          </div>
          <div
            style={{
              fontSize: 13,
              color: 'var(--text-secondary)',
              whiteSpace: 'pre-wrap',
              maxHeight: 120,
              overflow: 'hidden',
              unicodeBidi: 'plaintext',
            }}
          >
            {projectStateSnippet || 'Open GDD.md or PROJECT_STATE.md to write your core loop and game pitch.'}
          </div>
        </div>

        {/* Card 2: Sprint Progress */}
        <div className="bento-card">
          <div className="bento-card-header">
            <div className="bento-card-title">
              <span className="icon-box green">
                <Kanban size={15} />
              </span>
              Kanban Progress
            </div>
            <button className="btn ghost sm" onClick={() => onNavigate('kanban')}>
              Board →
            </button>
          </div>
          <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between' }}>
            <span style={{ fontSize: 28, fontWeight: 700, letterSpacing: '-0.03em' }}>{pct}%</span>
            <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
              {doneTasks} / {totalTasks} done
            </span>
          </div>
          <div className="progress-track">
            <div className="progress-fill" style={{ width: `${pct}%` }} />
          </div>
          <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
            {board.columns.length} columns · drag cards in Kanban
          </div>
        </div>

        {/* Card 3: Latest Ideas */}
        <div className="bento-card">
          <div className="bento-card-header">
            <div className="bento-card-title">
              <span className="icon-box amber">
                <Lightbulb size={15} />
              </span>
              Latest Ideas ({ideas.length})
            </div>
            <button className="btn ghost sm" onClick={() => onNavigate('ideas')}>
              Vault →
            </button>
          </div>
          {ideas.length === 0 ? (
            <div style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>
              No ideas yet. Capture your first mechanic or story hook.
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {ideas.slice(0, 3).map((idea) => (
                <div
                  key={idea.id}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                    fontSize: 13,
                    paddingBottom: 6,
                    borderBottom: '1px solid var(--border)',
                  }}
                >
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {idea.title}
                  </span>
                  <span className="badge" style={{ flexShrink: 0 }}>
                    {idea.category}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Card 4: Concept Art & Moodboard */}
        <div className="bento-card span-2">
          <div className="bento-card-header">
            <div className="bento-card-title">
              <span className="icon-box violet">
                <ImagePlus size={15} />
              </span>
              Concept Art & Moodboard ({assets.length})
            </div>
            <button className="btn ghost sm" onClick={() => onNavigate('art')}>
              Gallery & Nano Banana →
            </button>
          </div>
          {assets.length === 0 ? (
            <div style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>
              Drop local images or generate concept art with Nano Banana to build your game's visual board.
            </div>
          ) : (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 10 }}>
              {assets.slice(0, 4).map((a) => (
                <div
                  key={a.path}
                  style={{
                    aspectRatio: '4 / 3',
                    borderRadius: 8,
                    overflow: 'hidden',
                    border: '1px solid var(--border)',
                    cursor: 'pointer',
                  }}
                  onClick={() => onNavigate('art')}
                >
                  <img
                    src={`/api/projects/${project.id}/asset-file?path=${encodeURIComponent(a.path)}`}
                    alt={a.name}
                    style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                  />
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Card 5: Project Doctor (Real Static Health Diagnostics) */}
        <div className="bento-card" style={{ gridColumn: '1 / -1' }}>
          <div className="bento-card-header" style={{ flexWrap: 'wrap' }}>
            <div className="bento-card-title">
              <span className="icon-box green">
                <Stethoscope size={15} />
              </span>
              Project Doctor
              {doctor && (
                <span
                  className={`badge ${
                    doctor.summary.failCount === 0 && doctor.summary.score >= 80
                      ? 'green'
                      : doctor.summary.score >= 50
                      ? 'amber'
                      : 'red'
                  }`}
                >
                  {doctor.summary.score}% · {doctor.summary.passCount} pass · {doctor.summary.warnCount} warn ·{' '}
                  {doctor.summary.failCount} issue{doctor.summary.failCount === 1 ? '' : 's'}
                </span>
              )}
            </div>
            <button
              type="button"
              className="btn ghost sm"
              disabled={doctorLoading}
              onClick={() => void loadDoctor(project.id)}
              title="Re-run Project Doctor diagnostics"
            >
              <RefreshCw size={12} /> {doctorLoading ? 'Checking...' : 'Re-check'}
            </button>
          </div>

          {!doctor ? (
            <div style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>
              {doctorLoading ? 'Running project diagnostics...' : 'Project Doctor report unavailable.'}
            </div>
          ) : (
            <div className="doctor-findings-grid">
              {doctor.findings.map((item) => (
                <div
                  key={item.id}
                  style={{
                    display: 'flex',
                    alignItems: 'flex-start',
                    justifyContent: 'space-between',
                    gap: 10,
                    padding: '10px 12px',
                    borderRadius: 10,
                    border: `1px solid ${
                      item.status === 'fail'
                        ? 'rgba(248, 113, 113, 0.35)'
                        : item.status === 'warn'
                        ? 'rgba(234, 179, 8, 0.28)'
                        : 'var(--border)'
                    }`,
                    background: 'var(--bg-elevated)',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8, minWidth: 0 }}>
                    {item.status === 'pass' ? (
                      <CheckCircle2 size={14} style={{ color: 'var(--green)', flexShrink: 0, marginTop: 2 }} />
                    ) : item.status === 'fail' ? (
                      <XCircle size={14} style={{ color: 'var(--red)', flexShrink: 0, marginTop: 2 }} />
                    ) : (
                      <AlertCircle size={14} style={{ color: 'var(--amber)', flexShrink: 0, marginTop: 2 }} />
                    )}
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--text-primary)' }}>
                        {item.title}
                      </div>
                      <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginTop: 2 }}>
                        {item.detail}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn ghost sm"
                    style={{ fontSize: 11, padding: '2px 7px', flexShrink: 0 }}
                    onClick={() => onNavigate(item.targetView)}
                  >
                    {item.actionLabel} →
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Design-to-Production Traceability Matrix */}
        <div className="bento-card" style={{ gridColumn: '1 / -1' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', marginBottom: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span className="icon-box accent"><Link2 size={14} /></span>
              <div>
                <div style={{ fontWeight: 700, fontSize: 13.5 }}>Design-to-Production Traceability</div>
                <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                  Tag any mechanic with <code>#tag</code> or <code>[[Concept]]</code> across GDD, Ideas, Tasks, Balance, Level Board &amp; Playtest.
                </div>
              </div>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              {trace && (
                <span className="badge accent">
                  {trace.summary.linkedAcrossModules} linked / {trace.summary.totalConcepts} concepts
                </span>
              )}
              <input
                className="input"
                style={{ width: 170, padding: '4px 8px', fontSize: 12 }}
                placeholder="Filter #mechanic..."
                value={traceFilter}
                onChange={(e) => setTraceFilter(e.target.value)}
              />
            </div>
          </div>

          {!trace || trace.concepts.length === 0 ? (
            <div style={{ fontSize: 12.5, color: 'var(--text-muted)', padding: '8px 2px' }}>
              No cross-module tags detected yet. Add <code>#lantern</code> or <code>[[Stealth Loop]]</code> in <strong>GDD.md</strong>, <strong>TASK_BOARD.md</strong>, or <strong>IDEAS.md</strong> to trace features end-to-end.
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {trace.concepts
                .filter((c) => !traceFilter.trim() || c.label.toLowerCase().includes(traceFilter.trim().toLowerCase()))
                .slice(0, 12)
                .map((c) => {
                  const isOpen = expandedConceptId === c.id;
                  return (
                    <div
                      key={c.id}
                      style={{
                        border: '1px solid var(--border-subtle)',
                        borderRadius: 8,
                        padding: '8px 10px',
                        background: 'var(--bg-surface)',
                      }}
                    >
                      <div
                        style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', cursor: 'pointer' }}
                        onClick={() => setExpandedConceptId(isOpen ? '' : c.id)}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <span style={{ fontWeight: 700, fontSize: 13 }}>#{c.label}</span>
                          <span className={`badge ${c.moduleCount >= 2 ? 'green' : ''}`} style={{ fontSize: 10.5 }}>
                            {c.moduleCount} modules · {c.totalRefs} refs
                          </span>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
                          {c.gdd.length > 0 && (
                            <button className="btn ghost sm" style={{ fontSize: 11, padding: '1px 6px' }} onClick={(e) => { e.stopPropagation(); onNavigate('docs'); }}>
                              GDD ({c.gdd.length})
                            </button>
                          )}
                          {c.ideas.length > 0 && (
                            <button className="btn ghost sm" style={{ fontSize: 11, padding: '1px 6px' }} onClick={(e) => { e.stopPropagation(); onNavigate('ideas'); }}>
                              Ideas ({c.ideas.length})
                            </button>
                          )}
                          {(c.tasks.open.length > 0 || c.tasks.done.length > 0) && (
                            <button className="btn ghost sm" style={{ fontSize: 11, padding: '1px 6px' }} onClick={(e) => { e.stopPropagation(); onNavigate('kanban'); }}>
                              Tasks ({c.tasks.done.length}/{c.tasks.open.length + c.tasks.done.length})
                            </button>
                          )}
                          {c.balance.length > 0 && (
                            <button className="btn ghost sm" style={{ fontSize: 11, padding: '1px 6px' }} onClick={(e) => { e.stopPropagation(); onNavigate('balance'); }}>
                              Balance ({c.balance.length})
                            </button>
                          )}
                          {c.board.length > 0 && (
                            <button className="btn ghost sm" style={{ fontSize: 11, padding: '1px 6px' }} onClick={(e) => { e.stopPropagation(); onNavigate('board'); }}>
                              Level ({c.board.length})
                            </button>
                          )}
                          {c.bugs.length > 0 && (
                            <button className="btn ghost sm" style={{ fontSize: 11, padding: '1px 6px', color: 'var(--red)' }} onClick={(e) => { e.stopPropagation(); onNavigate('playtest'); }}>
                              Bugs ({c.bugs.length})
                            </button>
                          )}
                          {c.devlog.length > 0 && (
                            <button className="btn ghost sm" style={{ fontSize: 11, padding: '1px 6px' }} onClick={(e) => { e.stopPropagation(); onNavigate('devlog'); }}>
                              Devlog ({c.devlog.length})
                            </button>
                          )}
                        </div>
                      </div>
                      {isOpen && (
                        <div style={{ marginTop: 8, paddingTop: 8, borderTop: '1px solid var(--border-subtle)', display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 8, fontSize: 12 }}>
                          {c.gdd.length > 0 && (
                            <div>
                              <div style={{ fontWeight: 600, marginBottom: 3 }}>GDD Sections</div>
                              {c.gdd.slice(0, 4).map((g) => (
                                <div key={g.line} style={{ color: 'var(--text-secondary)' }}>• {g.section} (L{g.line})</div>
                              ))}
                            </div>
                          )}
                          {(c.tasks.open.length > 0 || c.tasks.done.length > 0) && (
                            <div>
                              <div style={{ fontWeight: 600, marginBottom: 3 }}>Tasks</div>
                              {c.tasks.open.slice(0, 4).map((t, i) => (
                                <div key={`o-${i}`} style={{ color: 'var(--amber)' }}>○ [{t.column}] {t.title}</div>
                              ))}
                              {c.tasks.done.slice(0, 3).map((t, i) => (
                                <div key={`d-${i}`} style={{ color: 'var(--green)' }}>✓ {t.title}</div>
                              ))}
                            </div>
                          )}
                          {c.bugs.length > 0 && (
                            <div>
                              <div style={{ fontWeight: 600, marginBottom: 3 }}>Playtest Bugs</div>
                              {c.bugs.slice(0, 4).map((b) => (
                                <div key={b.id} style={{ color: b.status === 'Fixed' ? 'var(--green)' : 'var(--red)' }}>
                                  • [{b.severity}] {b.title} ({b.status})
                                </div>
                              ))}
                            </div>
                          )}
                          {c.board.length > 0 && (
                            <div>
                              <div style={{ fontWeight: 600, marginBottom: 3 }}>Level Board</div>
                              {c.board.slice(0, 4).map((r) => (
                                <div key={r.id} style={{ color: 'var(--text-secondary)' }}>• {r.title}</div>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
