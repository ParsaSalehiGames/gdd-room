import React, { useMemo, useState } from 'react';
import {
  FolderOpen,
  Plus,
  GitBranch,
  Lightbulb,
  CheckSquare,
  Trash2,
  Gamepad2,
  ArrowRight,
  Layers,
  ImagePlus,
  Users,
  Lock,
  UserPlus,
  X,
} from 'lucide-react';
import { api } from '../api';
import type { AuthUser, ProjectSummary, ProjectVisibility } from '../types';

interface Props {
  projects: ProjectSummary[];
  onSelect: (project: ProjectSummary) => void;
  onRefresh: () => void;
}

export function ProjectsDashboard({ projects, onSelect, onRefresh }: Props) {
  const [modal, setModal] = useState<'none' | 'create' | 'open'>('none');
  const [visibilityFilter, setVisibilityFilter] = useState<'all' | 'personal' | 'team'>('all');
  const [engineFilter, setEngineFilter] = useState('All');
  const [name, setName] = useState('');
  const [folderPath, setFolderPath] = useState('');
  const [engine, setEngine] = useState('Godot');
  const [visibility, setVisibility] = useState<ProjectVisibility>('personal');
  const [pitch, setPitch] = useState('');
  const [icon, setIcon] = useState('🎮');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  // Share / Team Members modal state
  const [shareProject, setShareProject] = useState<ProjectSummary | null>(null);
  const [knownUsers, setKnownUsers] = useState<AuthUser[]>([]);
  const [inviteUsername, setInviteUsername] = useState('');
  const [inviteRole, setInviteRole] = useState<'editor' | 'viewer'>('editor');
  const [shareBusy, setShareBusy] = useState(false);
  const [shareError, setShareError] = useState('');

  const ICON_CHOICES = ['🎮', '🗡️', '👻', '🚀', '🧩', '🏰', '🐉', '🔦', '🤖', '🎲'];

  const handleUploadCardCover = async (projId: string, file?: File) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      if (typeof reader.result === 'string') {
        const uploaded = await api.uploadAsset(projId, file.name, reader.result);
        await api.saveMeta(projId, { coverImage: uploaded.path });
        onRefresh();
      }
    };
    reader.readAsDataURL(file);
  };

  const engineFilters = useMemo(() => {
    const set = new Set<string>(['All']);
    for (const p of projects) if (p.engine) set.add(p.engine);
    return Array.from(set);
  }, [projects]);

  const visibleProjects = useMemo(() => {
    return projects.filter((p) => {
      const projVis: ProjectVisibility = p.visibility === 'team' ? 'team' : 'personal';
      if (visibilityFilter !== 'all' && projVis !== visibilityFilter) return false;
      if (engineFilter !== 'All' && p.engine !== engineFilter) return false;
      return true;
    });
  }, [projects, visibilityFilter, engineFilter]);

  const personalCount = useMemo(
    () => projects.filter((p) => (p.visibility || 'personal') === 'personal').length,
    [projects]
  );
  const teamCount = useMemo(
    () => projects.filter((p) => p.visibility === 'team').length,
    [projects]
  );

  const resetForm = () => {
    setName('');
    setFolderPath('');
    setEngine('Godot');
    setVisibility('personal');
    setPitch('');
    setError('');
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const created = await api.createProject({ name, folderPath, engine, pitch, visibility });
      if (icon) await api.saveMeta(created.id, { icon });
      setModal('none');
      resetForm();
      onRefresh();
      onSelect(created);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const openShareModal = (proj: ProjectSummary, e: React.MouseEvent) => {
    e.stopPropagation();
    setShareProject(proj);
    setInviteUsername('');
    setInviteRole('editor');
    setShareError('');
    api.listUsers().then(setKnownUsers).catch(() => setKnownUsers([]));
  };

  const handleToggleVisibility = async (nextVis: ProjectVisibility) => {
    if (!shareProject || shareBusy) return;
    setShareBusy(true);
    setShareError('');
    try {
      const updated = await api.setProjectVisibility(shareProject.id, nextVis);
      setShareProject(updated);
      onRefresh();
    } catch (err) {
      setShareError((err as Error).message);
    } finally {
      setShareBusy(false);
    }
  };

  const handleAddMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!shareProject || !inviteUsername.trim() || shareBusy) return;
    setShareBusy(true);
    setShareError('');
    try {
      const updated = await api.addProjectMember(shareProject.id, {
        username: inviteUsername.trim(),
        role: inviteRole,
      });
      setShareProject(updated);
      setInviteUsername('');
      onRefresh();
    } catch (err) {
      setShareError((err as Error).message);
    } finally {
      setShareBusy(false);
    }
  };

  const handleRemoveMember = async (userId: string) => {
    if (!shareProject || shareBusy) return;
    setShareBusy(true);
    setShareError('');
    try {
      const updated = await api.removeProjectMember(shareProject.id, userId);
      setShareProject(updated);
      onRefresh();
    } catch (err) {
      setShareError((err as Error).message);
    } finally {
      setShareBusy(false);
    }
  };

  const handleOpen = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const opened = await api.openProject({ folderPath, name: name || undefined });
      setModal('none');
      resetForm();
      onRefresh();
      onSelect(opened);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleRemove = async (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    await api.removeProject(id);
    onRefresh();
  };

  return (
    <div className="dashboard">
      <div className="dashboard-header">
        <div>
          <h1>Your Game Studio</h1>
          <p>Select a game workspace or create a new project folder on disk.</p>
        </div>
        <div style={{ display: 'flex', gap: 10 }}>
          <button
            className="btn"
            onClick={() => {
              resetForm();
              setModal('open');
            }}
          >
            <FolderOpen size={15} /> Open Folder
          </button>
          <button
            className="btn primary"
            onClick={() => {
              resetForm();
              setModal('create');
            }}
          >
            <Plus size={15} /> New Game Project
          </button>
        </div>
      </div>

      {projects.length > 0 && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 10,
            marginBottom: 18,
          }}
        >
          <div className="filter-strip" style={{ marginBottom: 0 }}>
            <button
              className={`pill-filter ${visibilityFilter === 'all' ? 'active' : ''}`}
              onClick={() => setVisibilityFilter('all')}
            >
              All ({projects.length})
            </button>
            <button
              className={`pill-filter ${visibilityFilter === 'personal' ? 'active' : ''}`}
              onClick={() => setVisibilityFilter('personal')}
            >
              <Lock size={12} /> Personal ({personalCount})
            </button>
            <button
              className={`pill-filter ${visibilityFilter === 'team' ? 'active' : ''}`}
              onClick={() => setVisibilityFilter('team')}
            >
              <Users size={12} /> Team ({teamCount})
            </button>
          </div>

          <div className="filter-strip" style={{ marginBottom: 0 }}>
            {engineFilters.map((ef) => (
              <button
                key={ef}
                className={`pill-filter ${engineFilter === ef ? 'active' : ''}`}
                onClick={() => setEngineFilter(ef)}
              >
                <Layers size={12} /> {ef}
              </button>
            ))}
          </div>
        </div>
      )}

      {visibleProjects.length === 0 ? (
        <div className="empty-state">
          <Gamepad2 size={36} style={{ marginBottom: 12, opacity: 0.75, color: 'var(--accent)' }} />
          <h2 style={{ margin: '0 0 8px 0', color: 'var(--text-primary)' }}>No game projects yet</h2>
          <p style={{ margin: '0 0 20px 0', fontSize: 13.5 }}>
            Create a new game workspace with starter GDD, Kanban, and Idea Vault files, or link any local Godot/Unity/Unreal folder.
          </p>
          <div style={{ display: 'flex', gap: 10, justifyContent: 'center' }}>
            <button className="btn primary" onClick={() => setModal('create')}>
              <Plus size={15} /> Create First Game
            </button>
            <button className="btn" onClick={() => setModal('open')}>
              <FolderOpen size={15} /> Open Local Folder
            </button>
          </div>
        </div>
      ) : (
        <div className="projects-grid">
          {visibleProjects.map((proj) => {
            const pct = proj.taskStats.total
              ? Math.round((proj.taskStats.done / proj.taskStats.total) * 100)
              : 0;
            return (
              <div
                key={proj.id}
                className="project-card"
                style={{ cursor: proj.exists ? 'pointer' : 'default' }}
                onClick={() => proj.exists && onSelect(proj)}
              >
                <div className="project-cover">
                  {proj.coverImage && (
                    <img
                      src={`/api/projects/${proj.id}/asset-file?path=${encodeURIComponent(proj.coverImage)}`}
                      alt={proj.name}
                    />
                  )}
                  <div className="project-cover-overlay" />
                  <label
                    className="cover-upload-pill"
                    onClick={(e) => e.stopPropagation()}
                    title="Upload game cover image"
                  >
                    <ImagePlus size={12} /> Cover
                    <input
                      type="file"
                      accept="image/*"
                      style={{ display: 'none' }}
                      onChange={(e) => handleUploadCardCover(proj.id, e.target.files?.[0])}
                    />
                  </label>
                  <div className="project-cover-content">
                    <h3 style={{ margin: 0, fontSize: 17, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 7 }}>
                      {proj.icon && <span>{proj.icon}</span>}
                      {proj.name}
                    </h3>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <span className={`badge ${proj.visibility === 'team' ? 'blue' : ''}`}>
                        {proj.visibility === 'team' ? (
                          <>
                            <Users size={11} /> Team
                            {proj.members && proj.members.length > 0 ? ` (${proj.members.length})` : ''}
                          </>
                        ) : (
                          <>
                            <Lock size={11} /> Personal
                          </>
                        )}
                      </span>
                      <span className="badge accent">{proj.engine}</span>
                    </div>
                  </div>
                </div>

                <div className="project-card-body">
                  <div className="project-path">{proj.folderPath}</div>

                  {!proj.exists ? (
                    <span className="badge red">Folder missing on disk</span>
                  ) : (
                    <>
                      <div className="project-metrics">
                        <span>
                          <CheckSquare size={13} style={{ verticalAlign: -2, marginRight: 5, color: 'var(--green)' }} />
                          {proj.taskStats.done}/{proj.taskStats.total} tasks
                        </span>
                        <span>
                          <Lightbulb size={13} style={{ verticalAlign: -2, marginRight: 5, color: 'var(--amber)' }} />
                          {proj.ideasCount} ideas
                        </span>
                        {proj.git.isRepo && (
                          <span>
                            <GitBranch size={13} style={{ verticalAlign: -2, marginRight: 5, color: 'var(--blue)' }} />
                            {proj.git.branch}
                          </span>
                        )}
                      </div>
                      <div className="progress-track">
                        <div className="progress-fill" style={{ width: `${pct}%` }} />
                      </div>
                    </>
                  )}

                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      paddingTop: 10,
                      borderTop: '1px solid var(--border)',
                      marginTop: 'auto',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                      <button
                        className="btn ghost danger sm"
                        title="Remove from list (keeps disk files)"
                        onClick={(e) => handleRemove(proj.id, e)}
                      >
                        <Trash2 size={13} /> Remove
                      </button>
                      <button
                        className="btn ghost sm"
                        title="Team members & visibility"
                        onClick={(e) => openShareModal(proj, e)}
                      >
                        <Users size={13} /> Share
                      </button>
                    </div>
                    <button
                      className="btn primary sm"
                      disabled={!proj.exists}
                      onClick={(e) => {
                        e.stopPropagation();
                        onSelect(proj);
                      }}
                    >
                      Open <ArrowRight size={13} />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {modal === 'create' && (
        <div className="modal-backdrop" onClick={() => setModal('none')}>
          <form className="modal-card" onClick={(e) => e.stopPropagation()} onSubmit={handleCreate}>
            <h2>New Game Project</h2>
            {error && <div className="error-banner">{error}</div>}
            <div className="field">
              <label>Game Title</label>
              <input
                className="input"
                dir="auto"
                placeholder="e.g. Hollow Sewer"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
              />
            </div>
            <div className="field">
              <label>Local Folder Path (created if missing)</label>
              <input
                className="input"
                placeholder="e.g. F:\Games\HollowSewer"
                value={folderPath}
                onChange={(e) => setFolderPath(e.target.value)}
                required
              />
            </div>
            <div className="field">
              <label>Game Icon</label>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {ICON_CHOICES.map((em) => (
                  <button
                    key={em}
                    type="button"
                    className={`btn sm ${icon === em ? 'primary' : ''}`}
                    style={{ fontSize: 15, padding: '4px 9px' }}
                    onClick={() => setIcon(em)}
                  >
                    {em}
                  </button>
                ))}
              </div>
            </div>
            <div className="field">
              <label>Engine / Category</label>
              <select className="select" value={engine} onChange={(e) => setEngine(e.target.value)}>
                <option value="Godot">Godot</option>
                <option value="Unity">Unity</option>
                <option value="Unreal">Unreal</option>
                <option value="Web/JS">Web / JS</option>
                <option value="Tabletop">Tabletop / Board Game</option>
                <option value="Game/Design">Concept / GDD Only</option>
              </select>
            </div>
            <div className="field">
              <label>Visibility</label>
              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  type="button"
                  className={`btn sm ${visibility === 'personal' ? 'primary' : ''}`}
                  style={{ flex: 1 }}
                  onClick={() => setVisibility('personal')}
                >
                  <Lock size={13} /> Personal
                </button>
                <button
                  type="button"
                  className={`btn sm ${visibility === 'team' ? 'primary' : ''}`}
                  style={{ flex: 1 }}
                  onClick={() => setVisibility('team')}
                >
                  <Users size={13} /> Team
                </button>
              </div>
            </div>
            <div className="field">
              <label>Short Pitch (optional)</label>
              <textarea
                className="textarea"
                dir="auto"
                rows={3}
                placeholder="Core loop, genre, and hook..."
                value={pitch}
                onChange={(e) => setPitch(e.target.value)}
              />
            </div>
            <div className="modal-actions">
              <button type="button" className="btn" onClick={() => setModal('none')}>
                Cancel
              </button>
              <button type="submit" className="btn primary" disabled={busy}>
                {busy ? 'Creating...' : 'Create Workspace'}
              </button>
            </div>
          </form>
        </div>
      )}

      {modal === 'open' && (
        <div className="modal-backdrop" onClick={() => setModal('none')}>
          <form className="modal-card" onClick={(e) => e.stopPropagation()} onSubmit={handleOpen}>
            <h2>Open Existing Project Folder</h2>
            {error && <div className="error-banner">{error}</div>}
            <div className="field">
              <label>Local Folder Path</label>
              <input
                className="input"
                placeholder="e.g. F:\MyGodotGame"
                value={folderPath}
                onChange={(e) => setFolderPath(e.target.value)}
                required
              />
            </div>
            <div className="field">
              <label>Display Name (optional)</label>
              <input
                className="input"
                dir="auto"
                placeholder="Defaults to folder name"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </div>
            <div className="modal-actions">
              <button type="button" className="btn" onClick={() => setModal('none')}>
                Cancel
              </button>
              <button type="submit" className="btn primary" disabled={busy}>
                {busy ? 'Opening...' : 'Open Folder'}
              </button>
            </div>
          </form>
        </div>
      )}

      {shareProject && (
        <div className="modal-backdrop" onClick={() => setShareProject(null)}>
          <div
            className="modal-card"
            style={{ maxWidth: 480 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span className="icon-box blue">
                  <Users size={15} />
                </span>
                <div>
                  <h2>Share & Team Members</h2>
                  <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>{shareProject.name}</div>
                </div>
              </div>
              <button type="button" className="btn ghost sm" onClick={() => setShareProject(null)}>
                <X size={15} />
              </button>
            </div>

            {shareError && <div className="error-banner">{shareError}</div>}

            <div className="field">
              <label>Project Visibility</label>
              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  type="button"
                  className={`btn sm ${(shareProject.visibility || 'personal') === 'personal' ? 'primary' : ''}`}
                  style={{ flex: 1 }}
                  disabled={shareBusy}
                  onClick={() => handleToggleVisibility('personal')}
                >
                  <Lock size={13} /> Personal
                </button>
                <button
                  type="button"
                  className={`btn sm ${shareProject.visibility === 'team' ? 'primary' : ''}`}
                  style={{ flex: 1 }}
                  disabled={shareBusy}
                  onClick={() => handleToggleVisibility('team')}
                >
                  <Users size={13} /> Team
                </button>
              </div>
            </div>

            <form onSubmit={handleAddMember} className="field">
              <label>Invite Teammate</label>
              <div style={{ display: 'flex', gap: 6 }}>
                <input
                  className="input"
                  list="studio-users-list"
                  placeholder="Username..."
                  value={inviteUsername}
                  onChange={(e) => setInviteUsername(e.target.value)}
                />
                <datalist id="studio-users-list">
                  {knownUsers.map((u) => (
                    <option key={u.id} value={u.username}>
                      {u.displayName} (@{u.username})
                    </option>
                  ))}
                </datalist>
                <select
                  className="select"
                  style={{ width: 110 }}
                  value={inviteRole}
                  onChange={(e) => setInviteRole(e.target.value as 'editor' | 'viewer')}
                >
                  <option value="editor">Editor</option>
                  <option value="viewer">Viewer</option>
                </select>
                <button
                  type="submit"
                  className="btn primary sm"
                  disabled={shareBusy || !inviteUsername.trim()}
                >
                  <UserPlus size={13} /> Add
                </button>
              </div>
            </form>

            <div className="field">
              <label>Members ({shareProject.members?.length || 0})</label>
              {!shareProject.members || shareProject.members.length === 0 ? (
                <div style={{ fontSize: 12.5, color: 'var(--text-muted)', padding: '6px 0' }}>
                  No teammates added yet.
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 200, overflowY: 'auto' }}>
                  {shareProject.members.map((m) => (
                    <div
                      key={m.userId}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        padding: '7px 10px',
                        borderRadius: 'var(--radius-sm)',
                        background: 'var(--bg-elevated)',
                        border: '1px solid var(--border)',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <span style={{ fontWeight: 600, fontSize: 13 }}>@{m.username}</span>
                        <span className={`badge ${m.role === 'owner' ? 'accent' : ''}`}>{m.role}</span>
                      </div>
                      {m.role !== 'owner' && (
                        <button
                          type="button"
                          className="btn ghost danger sm"
                          disabled={shareBusy}
                          onClick={() => handleRemoveMember(m.userId)}
                          title="Remove member"
                        >
                          <Trash2 size={12} />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="modal-actions">
              <button type="button" className="btn primary" onClick={() => setShareProject(null)}>
                Done
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
