import React, { useState } from 'react';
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
} from 'lucide-react';
import { api } from '../api';
import type { ConceptArtAsset, GitSummary, IdeaItem, ProjectMeta, ProjectSummary, TaskBoard } from '../types';

interface Props {
  project: ProjectSummary;
  meta: ProjectMeta;
  projectStateSnippet: string;
  board: TaskBoard;
  ideas: IdeaItem[];
  assets: ConceptArtAsset[];
  git: GitSummary;
  onNavigate: (view: 'docs' | 'kanban' | 'ideas' | 'art' | 'git' | 'ai') => void;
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

        {/* Card 5: Project Doctor (Health Check) */}
        <div className="bento-card">
          <div className="bento-card-header">
            <div className="bento-card-title">
              <span className="icon-box green">
                <Stethoscope size={15} />
              </span>
              Project Doctor
            </div>
            {(() => {
              const hasGdd = projectStateSnippet.trim().length >= 30;
              const hasSprint = Boolean(meta.sprint?.name?.trim());
              const hasTasks = totalTasks > 0;
              const gitClean = git.isRepo && git.dirtyCount === 0;
              const hasVisuals = Boolean(meta.coverImage) || assets.length > 0;
              const okCount = [hasGdd, hasSprint, hasTasks, gitClean, hasVisuals].filter(Boolean).length;
              return (
                <span className={`badge ${okCount === 5 ? 'green' : okCount >= 3 ? 'amber' : 'red'}`}>
                  {okCount}/5
                </span>
              );
            })()}
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 7, fontSize: 12.5 }}>
            {[
              {
                ok: projectStateSnippet.trim().length >= 30,
                label: 'GDD / State snippet written',
                fix: 'Edit',
                view: 'docs' as const,
              },
              {
                ok: Boolean(meta.sprint?.name?.trim()),
                label: meta.sprint?.name?.trim() ? `Sprint: ${meta.sprint.name}` : 'No active weekly sprint',
                fix: 'Set',
                view: 'kanban' as const,
              },
              {
                ok: totalTasks > 0,
                label: totalTasks > 0 ? `${totalTasks - doneTasks} open tasks left` : 'Kanban board is empty',
                fix: 'Open',
                view: 'kanban' as const,
              },
              {
                ok: git.isRepo && git.dirtyCount === 0,
                label: !git.isRepo
                  ? 'Git not initialized'
                  : git.dirtyCount > 0
                  ? `${git.dirtyCount} uncommitted changes`
                  : `Git clean (${git.branch})`,
                fix: 'Sync',
                view: 'git' as const,
              },
              {
                ok: Boolean(meta.coverImage) || assets.length > 0,
                label: assets.length > 0 ? `${assets.length} concept art files` : 'No cover or concept art yet',
                fix: 'Add',
                view: 'art' as const,
              },
            ].map((item) => (
              <div
                key={item.label}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                }}
              >
                <span
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 6,
                    color: item.ok ? 'var(--text-primary)' : 'var(--text-secondary)',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {item.ok ? (
                    <CheckCircle2 size={13} style={{ color: 'var(--green)', flexShrink: 0 }} />
                  ) : (
                    <AlertCircle size={13} style={{ color: 'var(--amber)', flexShrink: 0 }} />
                  )}
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{item.label}</span>
                </span>
                {!item.ok && (
                  <button
                    className="btn ghost sm"
                    style={{ fontSize: 11, padding: '1px 6px', flexShrink: 0 }}
                    onClick={() => onNavigate(item.view)}
                  >
                    {item.fix} →
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
