import React, { useState } from 'react';
import { GripVertical, Plus, Trash2, Kanban, Columns3, Pencil, Check, X, ImagePlus, Calendar, User } from 'lucide-react';
import { api } from '../api';
import type { ProjectMember, SprintConfig, TaskBoard, TaskColumn, TaskItem } from '../types';

interface Props {
  projectId: string;
  board: TaskBoard;
  taskImages: Record<string, string>;
  taskAssignees: Record<string, string>;
  sprint: SprintConfig;
  members: ProjectMember[];
  onSave: (next: TaskBoard) => Promise<void>;
  onSetTaskImage: (taskTitle: string, relPath: string) => Promise<void>;
  onSetTaskAssignee: (taskTitle: string, assignee: string) => Promise<void>;
  onSaveSprint: (next: SprintConfig) => Promise<void>;
}

export function KanbanBoard({
  projectId,
  board,
  taskImages,
  taskAssignees,
  sprint,
  members,
  onSave,
  onSetTaskImage,
  onSetTaskAssignee,
  onSaveSprint,
}: Props) {
  const [taskInputs, setTaskInputs] = useState<Record<string, string>>({});
  const [newColName, setNewColName] = useState('');
  const [addingCol, setAddingCol] = useState(false);
  const [dragInfo, setDragInfo] = useState<{ fromColId: string; taskId: string } | null>(null);
  const [overColId, setOverColId] = useState<string | null>(null);
  const [filterAssignee, setFilterAssignee] = useState<string>('All');
  const [editingSprint, setEditingSprint] = useState<SprintConfig | null>(null);

  // Inline edit state for tasks & columns
  const [editingTask, setEditingTask] = useState<{
    colId: string;
    taskId: string;
    originalTitle: string;
    value: string;
    assignee: string;
  } | null>(null);
  const [editingCol, setEditingCol] = useState<{ colId: string; value: string } | null>(null);

  const assigneeOptions = Array.from(
    new Set([
      ...members.map((m) => m.username),
      ...Object.values(taskAssignees).filter(Boolean),
    ])
  );

  let totalCards = 0;
  let doneCards = 0;
  for (const col of board.columns) {
    totalCards += col.items.length;
    if (/done|complete|finished/i.test(col.name)) doneCards += col.items.length;
  }
  const sprintPct = totalCards > 0 ? Math.round((doneCards / totalCards) * 100) : 0;

  const addTask = async (colId: string, e: React.FormEvent) => {
    e.preventDefault();
    const title = (taskInputs[colId] || '').trim();
    if (!title) return;
    const item: TaskItem = { id: Math.random().toString(36).slice(2, 9), title };
    const next: TaskBoard = {
      columns: board.columns.map((c) => (c.id === colId ? { ...c, items: [...c.items, item] } : c)),
    };
    setTaskInputs((prev) => ({ ...prev, [colId]: '' }));
    await onSave(next);
  };

  const commitTaskEdit = async () => {
    if (!editingTask) return;
    const clean = editingTask.value.trim();
    const { colId, taskId, originalTitle, assignee } = editingTask;
    setEditingTask(null);
    if (!clean) return;
    const next: TaskBoard = {
      columns: board.columns.map((c) =>
        c.id === colId
          ? { ...c, items: c.items.map((t) => (t.id === taskId ? { ...t, title: clean } : t)) }
          : c
      ),
    };
    await onSave(next);
    if (assignee.trim() !== (taskAssignees[originalTitle] || '')) {
      await onSetTaskAssignee(clean, assignee.trim());
    } else if (clean !== originalTitle && taskAssignees[originalTitle]) {
      await onSetTaskAssignee(clean, taskAssignees[originalTitle]);
    }
  };

  const commitColEdit = async () => {
    if (!editingCol) return;
    const clean = editingCol.value.trim();
    const { colId } = editingCol;
    setEditingCol(null);
    if (!clean) return;
    const next: TaskBoard = {
      columns: board.columns.map((c) => (c.id === colId ? { ...c, name: clean } : c)),
    };
    await onSave(next);
  };

  const deleteTask = async (colId: string, taskId: string) => {
    const next: TaskBoard = {
      columns: board.columns.map((c) =>
        c.id === colId ? { ...c, items: c.items.filter((t) => t.id !== taskId) } : c
      ),
    };
    await onSave(next);
  };

  const addColumn = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = newColName.trim();
    if (!name) return;
    const col: TaskColumn = { id: Math.random().toString(36).slice(2, 9), name, items: [] };
    setNewColName('');
    setAddingCol(false);
    await onSave({ columns: [...board.columns, col] });
  };

  const deleteColumn = async (colId: string) => {
    if (board.columns.length <= 1) return;
    await onSave({ columns: board.columns.filter((c) => c.id !== colId) });
  };

  const handleUploadTaskImage = (taskTitle: string, file?: File) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      if (typeof reader.result === 'string') {
        const res = await api.uploadAsset(projectId, file.name, reader.result);
        await onSetTaskImage(taskTitle, res.path);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleDropOnColumn = async (targetColId: string) => {
    setOverColId(null);
    if (!dragInfo || dragInfo.fromColId === targetColId) {
      setDragInfo(null);
      return;
    }
    const sourceCol = board.columns.find((c) => c.id === dragInfo.fromColId);
    const task = sourceCol?.items.find((t) => t.id === dragInfo.taskId);
    if (!task) {
      setDragInfo(null);
      return;
    }
    const next: TaskBoard = {
      columns: board.columns.map((c) => {
        if (c.id === dragInfo.fromColId) {
          return { ...c, items: c.items.filter((t) => t.id !== dragInfo.taskId) };
        }
        if (c.id === targetColId) {
          return { ...c, items: [...c.items, task] };
        }
        return c;
      }),
    };
    setDragInfo(null);
    await onSave(next);
  };

  return (
    <div className="page-wrap">
      <div className="page-header">
        <h2>
          <span className="icon-box green">
            <Kanban size={16} />
          </span>
          Kanban Board
          <span className="badge">TASK_BOARD.md</span>
          <span style={{ fontSize: 12, fontWeight: 400, color: 'var(--text-muted)' }}>
            Double-click any card or column to edit
          </span>
        </h2>

        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <button
            className="btn sm"
            onClick={() =>
              setEditingSprint(
                sprint.name
                  ? { ...sprint }
                  : {
                      name: 'Sprint 1',
                      goal: '',
                      startDate: new Date().toISOString().slice(0, 10),
                      endDate: new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10),
                    }
              )
            }
          >
            <Calendar size={13} /> {sprint.name ? `Edit ${sprint.name}` : 'Set Weekly Sprint'}
          </button>

          {addingCol ? (
            <form onSubmit={addColumn} style={{ display: 'flex', gap: 6 }}>
              <input
                className="input"
                dir="auto"
                style={{ width: 190, padding: '6px 10px' }}
                placeholder="Column name (e.g. Polish)..."
                value={newColName}
                onChange={(e) => setNewColName(e.target.value)}
                autoFocus
              />
              <button className="btn primary sm" type="submit">
                Add
              </button>
              <button className="btn ghost sm" type="button" onClick={() => setAddingCol(false)}>
                Cancel
              </button>
            </form>
          ) : (
            <button className="btn sm" onClick={() => setAddingCol(true)}>
              <Columns3 size={14} /> + New Column
            </button>
          )}
        </div>
      </div>

      {/* Weekly Sprint / Cycle Banner (ItsaPlan-inspired) */}
      {(sprint.name || assigneeOptions.length > 0) && (
        <div
          className="panel-box"
          style={{ padding: '12px 16px', gap: 10, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap' }}
        >
          {sprint.name ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4, flex: 1, minWidth: 220 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <span className="badge accent">
                  <Calendar size={11} /> {sprint.name}
                </span>
                {(sprint.startDate || sprint.endDate) && (
                  <span style={{ fontSize: 11.5, color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>
                    {sprint.startDate} → {sprint.endDate}
                  </span>
                )}
                <span className="badge green">
                  {doneCards}/{totalCards} ({sprintPct}%)
                </span>
              </div>
              {sprint.goal && (
                <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', unicodeBidi: 'plaintext' }}>
                  {sprint.goal}
                </div>
              )}
              <div className="progress-track" style={{ maxWidth: 340 }}>
                <div className="progress-fill" style={{ width: `${sprintPct}%` }} />
              </div>
            </div>
          ) : (
            <div style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>Filter by assignee:</div>
          )}

          {assigneeOptions.length > 0 && (
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
              <button
                className={`pill-filter ${filterAssignee === 'All' ? 'active' : ''}`}
                onClick={() => setFilterAssignee('All')}
              >
                All
              </button>
              {assigneeOptions.map((name) => (
                <button
                  key={name}
                  className={`pill-filter ${filterAssignee === name ? 'active' : ''}`}
                  onClick={() => setFilterAssignee(name)}
                >
                  <User size={11} /> @{name}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="kanban-scroll">
        {board.columns.map((col) => {
          const isDone = /done|complete|finished/i.test(col.name);
          const isProgress = /progress|doing|active/i.test(col.name);
          const tone = isDone ? 'green' : isProgress ? 'amber' : '';
          const isEditingThisCol = editingCol?.colId === col.id;

          return (
            <div
              key={col.id}
              className={`kanban-col ${overColId === col.id ? 'drag-over' : ''}`}
              onDragOver={(e) => {
                e.preventDefault();
                setOverColId(col.id);
              }}
              onDragLeave={() => setOverColId((cur) => (cur === col.id ? null : cur))}
              onDrop={(e) => {
                e.preventDefault();
                handleDropOnColumn(col.id);
              }}
            >
              <div className="kanban-col-header">
                {isEditingThisCol ? (
                  <div style={{ display: 'flex', gap: 4, flex: 1 }}>
                    <input
                      className="input"
                      dir="auto"
                      style={{ padding: '4px 8px', fontSize: 13 }}
                      value={editingCol.value}
                      onChange={(e) => setEditingCol({ colId: col.id, value: e.target.value })}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') commitColEdit();
                        if (e.key === 'Escape') setEditingCol(null);
                      }}
                      autoFocus
                    />
                    <button className="btn primary sm" style={{ padding: '4px 6px' }} onClick={commitColEdit}>
                      <Check size={12} />
                    </button>
                  </div>
                ) : (
                  <div
                    style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}
                    onDoubleClick={() => setEditingCol({ colId: col.id, value: col.name })}
                    title="Double-click to rename column"
                  >
                    <span>{col.name}</span>
                    <span className={`badge ${tone}`}>{col.items.length}</span>
                  </div>
                )}

                <div style={{ display: 'flex', gap: 2 }}>
                  {!isEditingThisCol && (
                    <button
                      className="btn ghost sm"
                      style={{ padding: 4 }}
                      title="Rename column"
                      onClick={() => setEditingCol({ colId: col.id, value: col.name })}
                    >
                      <Pencil size={12} />
                    </button>
                  )}
                  {board.columns.length > 1 && (
                    <button
                      className="btn ghost danger sm"
                      style={{ padding: 4 }}
                      title="Remove column"
                      onClick={() => deleteColumn(col.id)}
                    >
                      <Trash2 size={12} />
                    </button>
                  )}
                </div>
              </div>

              <form onSubmit={(e) => addTask(col.id, e)} style={{ display: 'flex', gap: 6 }}>
                <input
                  className="input"
                  dir="auto"
                  style={{ padding: '6px 9px', fontSize: 13 }}
                  placeholder={`Add to ${col.name}...`}
                  value={taskInputs[col.id] || ''}
                  onChange={(e) => setTaskInputs((p) => ({ ...p, [col.id]: e.target.value }))}
                />
                <button className="btn sm" type="submit" title="Add task">
                  <Plus size={14} />
                </button>
              </form>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, minHeight: 60 }}>
                {col.items
                  .filter((task) => filterAssignee === 'All' || taskAssignees[task.title] === filterAssignee)
                  .map((task) => {
                  const isEditingThisTask =
                    editingTask?.colId === col.id && editingTask?.taskId === task.id;
                  const assignee = taskAssignees[task.title] || '';

                  return (
                    <div
                      key={task.id}
                      className="kanban-card"
                      draggable={!isEditingThisTask}
                      onDragStart={() => !isEditingThisTask && setDragInfo({ fromColId: col.id, taskId: task.id })}
                      onDragEnd={() => {
                        setDragInfo(null);
                        setOverColId(null);
                      }}
                      onDoubleClick={() =>
                        setEditingTask({
                          colId: col.id,
                          taskId: task.id,
                          originalTitle: task.title,
                          value: task.title,
                          assignee,
                        })
                      }
                    >
                      <>
                        {taskImages[task.title] && (
                          <div className="card-media-wrap">
                            <img
                              src={`/api/projects/${projectId}/asset-file?path=${encodeURIComponent(taskImages[task.title])}`}
                              alt={task.title}
                            />
                            <button
                              className="card-media-remove"
                              title="Remove image"
                              onClick={() => onSetTaskImage(task.title, '')}
                            >
                              <X size={11} />
                            </button>
                          </div>
                        )}
                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'flex-start',
                            justifyContent: 'space-between',
                            gap: 8,
                            minWidth: 0,
                          }}
                        >
                          <div style={{ display: 'flex', alignItems: 'flex-start', gap: 6, minWidth: 0, flex: 1 }}>
                            <GripVertical
                              size={14}
                              style={{ color: 'var(--text-muted)', marginTop: 2, flexShrink: 0 }}
                            />
                            <span
                              style={{
                                fontSize: 13.5,
                                minWidth: 0,
                                overflowWrap: 'anywhere',
                                wordBreak: 'break-word',
                              }}
                            >
                              {task.title}
                            </span>
                          </div>
                          <div style={{ display: 'flex', gap: 2, flexShrink: 0 }}>
                            <label
                              className="btn ghost sm"
                              style={{ padding: 3, cursor: 'pointer' }}
                              title="Attach image/screenshot"
                            >
                              <ImagePlus size={12} />
                              <input
                                type="file"
                                accept="image/*"
                                style={{ display: 'none' }}
                                onChange={(e) => handleUploadTaskImage(task.title, e.target.files?.[0])}
                              />
                            </label>
                            <button
                              className="btn ghost sm"
                              style={{ padding: 3 }}
                              title="Edit task"
                              onClick={() =>
                                setEditingTask({
                                  colId: col.id,
                                  taskId: task.id,
                                  originalTitle: task.title,
                                  value: task.title,
                                  assignee,
                                })
                              }
                            >
                              <Pencil size={12} />
                            </button>
                            <button
                              className="btn ghost danger sm"
                              style={{ padding: 3 }}
                              title="Delete task"
                              onClick={() => deleteTask(col.id, task.id)}
                            >
                              <Trash2 size={12} />
                            </button>
                          </div>
                        </div>
                        {assignee && (
                          <div style={{ display: 'flex', alignItems: 'center', marginTop: 2 }}>
                            <span className="badge blue" style={{ fontSize: 10.5, padding: '2px 7px' }}>
                              <User size={10} /> @{assignee}
                            </span>
                          </div>
                        )}
                      </>
                    </div>
                  );
                })}
                {col.items.length === 0 && (
                  <div style={{ fontSize: 12, color: 'var(--text-muted)', padding: '10px 4px', textAlign: 'center' }}>
                    Drop a task card here
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Spacious Edit Task Modal (easy to edit long cards!) */}
      {editingTask && (
        <div className="modal-backdrop" onClick={() => setEditingTask(null)}>
          <div
            className="modal-card"
            style={{ maxWidth: 560 }}
            onClick={(e) => e.stopPropagation()}
          >
            <h2>Edit Task</h2>
            <textarea
              className="textarea"
              dir="auto"
              rows={5}
              style={{ fontSize: 14, lineHeight: 1.6 }}
              value={editingTask.value}
              onChange={(e) => setEditingTask({ ...editingTask, value: e.target.value })}
              onKeyDown={(e) => {
                if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                  e.preventDefault();
                  commitTaskEdit();
                }
                if (e.key === 'Escape') setEditingTask(null);
              }}
              autoFocus
            />
            <div className="field">
              <label>Assignee (optional teammate username)</label>
              <input
                className="input"
                list="kanban-assignee-list"
                placeholder="e.g. parsa, sara..."
                value={editingTask.assignee}
                onChange={(e) => setEditingTask({ ...editingTask, assignee: e.target.value })}
              />
              <datalist id="kanban-assignee-list">
                {assigneeOptions.map((u) => (
                  <option key={u} value={u} />
                ))}
              </datalist>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                Ctrl+Enter to save · Esc to cancel
              </span>
              <div style={{ display: 'flex', gap: 8 }}>
                <button className="btn" onClick={() => setEditingTask(null)}>
                  Cancel
                </button>
                <button className="btn primary" onClick={commitTaskEdit}>
                  <Check size={14} /> Save Task
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Weekly Sprint Editor Modal */}
      {editingSprint && (
        <div className="modal-backdrop" onClick={() => setEditingSprint(null)}>
          <form
            className="modal-card"
            style={{ maxWidth: 480 }}
            onClick={(e) => e.stopPropagation()}
            onSubmit={async (e) => {
              e.preventDefault();
              await onSaveSprint(editingSprint);
              setEditingSprint(null);
            }}
          >
            <h2>Weekly Sprint / Cycle</h2>
            <div className="field">
              <label>Sprint Name</label>
              <input
                className="input"
                dir="auto"
                placeholder="e.g. Sprint 4 — Vertical Slice"
                value={editingSprint.name}
                onChange={(e) => setEditingSprint({ ...editingSprint, name: e.target.value })}
                autoFocus
              />
            </div>
            <div className="field">
              <label>Goal</label>
              <input
                className="input"
                dir="auto"
                placeholder="Main playable milestone for this week..."
                value={editingSprint.goal}
                onChange={(e) => setEditingSprint({ ...editingSprint, goal: e.target.value })}
              />
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              <div className="field">
                <label>Start Date</label>
                <input
                  className="input"
                  type="date"
                  value={editingSprint.startDate}
                  onChange={(e) => setEditingSprint({ ...editingSprint, startDate: e.target.value })}
                />
              </div>
              <div className="field">
                <label>End Date</label>
                <input
                  className="input"
                  type="date"
                  value={editingSprint.endDate}
                  onChange={(e) => setEditingSprint({ ...editingSprint, endDate: e.target.value })}
                />
              </div>
            </div>
            <div className="modal-actions">
              {sprint.name && (
                <button
                  type="button"
                  className="btn ghost danger"
                  style={{ marginRight: 'auto' }}
                  onClick={async () => {
                    await onSaveSprint({ name: '', goal: '', startDate: '', endDate: '' });
                    setEditingSprint(null);
                  }}
                >
                  Clear Sprint
                </button>
              )}
              <button type="button" className="btn" onClick={() => setEditingSprint(null)}>
                Cancel
              </button>
              <button type="submit" className="btn primary">
                Save Sprint
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
