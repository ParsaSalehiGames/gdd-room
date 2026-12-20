import React, { useMemo, useRef, useState } from 'react';
import { GitFork, Plus, Trash2, Play, Download, X, FileSpreadsheet, Globe, AlertTriangle, CheckCircle2 } from 'lucide-react';
import type { DialogueData, DialogueGraph, DialogueNode } from '../types';

interface Props {
  data: DialogueData;
  onSave: (next: DialogueData) => Promise<void>;
}

export function DialogueEditor({ data, onSave }: Props) {
  const [activeGraphId, setActiveGraphId] = useState<string>(data.graphs[0]?.id || '');
  const [selectedNodeId, setSelectedNodeId] = useState<string>('');
  const [addingGraph, setAddingGraph] = useState(false);
  const [newGraphName, setNewGraphName] = useState('');
  const [playNodeId, setPlayNodeId] = useState<string | null>(null);

  const draggingRef = useRef<{ nodeId: string; offsetX: number; offsetY: number } | null>(null);
  const canvasRef = useRef<HTMLDivElement | null>(null);

  const activeGraph = data.graphs.find((g) => g.id === activeGraphId) || data.graphs[0];
  const selectedNode = activeGraph?.nodes.find((n) => n.id === selectedNodeId) || null;

  const validation = useMemo(() => {
    const unreachableNodeIds = new Set<string>();
    const brokenLinkNodeIds = new Set<string>();
    const issues: { nodeId: string; message: string }[] = [];

    if (!activeGraph || activeGraph.nodes.length === 0) {
      return { unreachableNodeIds, brokenLinkNodeIds, issues };
    }

    const nodeMap = new Map(activeGraph.nodes.map((n) => [n.id, n]));
    const startId = nodeMap.has(activeGraph.startNodeId)
      ? activeGraph.startNodeId
      : activeGraph.nodes[0]?.id;

    if (activeGraph.startNodeId && !nodeMap.has(activeGraph.startNodeId)) {
      issues.push({ nodeId: activeGraph.nodes[0].id, message: `Missing start node "${activeGraph.startNodeId}"` });
    }

    // BFS reachability from startId
    const visited = new Set<string>();
    if (startId) {
      const queue = [startId];
      visited.add(startId);
      while (queue.length > 0) {
        const cur = queue.shift()!;
        const node = nodeMap.get(cur);
        if (!node) continue;
        for (const ch of node.choices || []) {
          if (ch.nextNodeId && nodeMap.has(ch.nextNodeId) && !visited.has(ch.nextNodeId)) {
            visited.add(ch.nextNodeId);
            queue.push(ch.nextNodeId);
          }
        }
      }
    }

    for (const node of activeGraph.nodes) {
      if (!visited.has(node.id)) {
        unreachableNodeIds.add(node.id);
        issues.push({ nodeId: node.id, message: `Unreachable node: ${node.speaker || node.id}` });
      }
      for (const ch of node.choices || []) {
        if (!ch.nextNodeId || !nodeMap.has(ch.nextNodeId)) {
          brokenLinkNodeIds.add(node.id);
          issues.push({
            nodeId: node.id,
            message: `Unlinked choice "${ch.label || 'Choice'}" in ${node.speaker || node.id}`,
          });
        }
      }
    }

    return { unreachableNodeIds, brokenLinkNodeIds, issues };
  }, [activeGraph]);

  const updateGraph = async (updater: (g: DialogueGraph) => DialogueGraph) => {
    if (!activeGraph) return;
    await onSave({
      graphs: data.graphs.map((g) => (g.id === activeGraph.id ? updater(g) : g)),
    });
  };

  const handleAddGraph = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = newGraphName.trim();
    if (!name) return;
    const startId = `n-${Math.random().toString(36).slice(2, 6)}`;
    const graph: DialogueGraph = {
      id: `dlg-${Math.random().toString(36).slice(2, 7)}`,
      name,
      startNodeId: startId,
      nodes: [
        {
          id: startId,
          speaker: 'Speaker',
          text: 'Opening line...',
          x: 80,
          y: 80,
          tag: 'Start',
          choices: [],
        },
      ],
    };
    setNewGraphName('');
    setAddingGraph(false);
    setActiveGraphId(graph.id);
    setSelectedNodeId(startId);
    await onSave({ graphs: [...data.graphs, graph] });
  };

  const handleDeleteGraph = async (id: string) => {
    if (data.graphs.length <= 1) return;
    const next = data.graphs.filter((g) => g.id !== id);
    if (activeGraphId === id) setActiveGraphId(next[0]?.id || '');
    await onSave({ graphs: next });
  };

  const handleAddNode = async () => {
    if (!activeGraph) return;
    const id = `n-${Math.random().toString(36).slice(2, 6)}`;
    const node: DialogueNode = {
      id,
      speaker: 'NPC',
      text: 'New dialogue line...',
      x: 120 + (activeGraph.nodes.length % 4) * 260,
      y: 80 + Math.floor(activeGraph.nodes.length / 4) * 180,
      tag: '',
      choices: [],
    };
    setSelectedNodeId(id);
    await updateGraph((g) => ({ ...g, nodes: [...g.nodes, node] }));
  };

  const handleUpdateNode = (nodeId: string, patch: Partial<DialogueNode>) => {
    updateGraph((g) => ({
      ...g,
      nodes: g.nodes.map((n) => (n.id === nodeId ? { ...n, ...patch } : n)),
    }));
  };

  const handleDeleteNode = async (nodeId: string) => {
    await updateGraph((g) => ({
      ...g,
      nodes: g.nodes
        .filter((n) => n.id !== nodeId)
        .map((n) => ({
          ...n,
          choices: n.choices.map((c) => (c.nextNodeId === nodeId ? { ...c, nextNodeId: '' } : c)),
        })),
    }));
    if (selectedNodeId === nodeId) setSelectedNodeId('');
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    const drag = draggingRef.current;
    if (!drag || !canvasRef.current || !activeGraph) return;
    const rect = canvasRef.current.getBoundingClientRect();
    const x = Math.max(12, Math.round(e.clientX - rect.left + canvasRef.current.scrollLeft - drag.offsetX));
    const y = Math.max(12, Math.round(e.clientY - rect.top + canvasRef.current.scrollTop - drag.offsetY));
    handleUpdateNode(drag.nodeId, { x, y });
  };

  const exportJson = () => {
    if (!activeGraph) return;
    const blob = new Blob([JSON.stringify(activeGraph, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${activeGraph.name.toLowerCase().replace(/\s+/g, '_')}.dialogue.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const exportCsv = () => {
    if (!activeGraph) return;
    const esc = (v: string) => `"${String(v || '').replace(/"/g, '""')}"`;
    const rows: string[] = [
      ['Type', 'NodeID', 'Speaker', 'Tag', 'Text', 'NextNodeID', 'Condition'].map(esc).join(','),
    ];
    for (const node of activeGraph.nodes) {
      rows.push(['LINE', node.id, node.speaker, node.tag, node.text, '', ''].map(esc).join(','));
      for (const ch of node.choices) {
        rows.push(
          ['CHOICE', node.id, node.speaker, node.tag, ch.label, ch.nextNodeId, ch.condition]
            .map(esc)
            .join(',')
        );
      }
    }
    const blob = new Blob(['\uFEFF' + rows.join('\n') + '\n'], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${activeGraph.name.toLowerCase().replace(/\s+/g, '_')}.localization.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const exportPlayableHtml = () => {
    if (!activeGraph) return;
    const safeTitle = activeGraph.name.replace(/[<>]/g, '');
    const safeData = JSON.stringify(activeGraph).replace(/</g, '\\u003c');
    const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>${safeTitle} — Playable Dialogue</title>
<style>
  :root { color-scheme: dark; }
  * { box-sizing: border-box; }
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #10100f; color: #f3f2ed; font-family: 'Segoe UI', Tahoma, sans-serif; padding: 20px; }
  .card { width: 100%; max-width: 620px; background: #1a1a18; border: 1px solid rgba(255,255,245,.12); border-radius: 16px; padding: 24px; display: flex; flex-direction: column; gap: 16px; }
  .top { display: flex; justify-content: space-between; align-items: center; gap: 10px; }
  .badge { padding: 4px 10px; border-radius: 999px; font-size: 12px; font-weight: 600; background: rgba(232,111,58,.18); color: #f6a37d; }
  .text { font-size: 17px; line-height: 1.75; unicode-bidi: plaintext; white-space: pre-wrap; }
  .choices { display: flex; flex-direction: column; gap: 8px; }
  button { padding: 11px 14px; border-radius: 10px; border: 1px solid rgba(255,255,245,.14); background: #22221f; color: #f3f2ed; font-size: 14px; cursor: pointer; display: flex; justify-content: space-between; align-items: center; unicode-bidi: plaintext; }
  button:hover { border-color: #e86f3a; background: rgba(232,111,58,.14); }
  .primary { background: #e86f3a; border-color: transparent; color: #fff; justify-content: center; font-weight: 600; }
  .flags { display: flex; gap: 8px; flex-wrap: wrap; border-top: 1px solid rgba(255,255,245,.08); padding-top: 12px; font-size: 12px; color: #a7a59d; }
  .flags label { display: inline-flex; align-items: center; gap: 5px; cursor: pointer; }
</style>
</head>
<body>
<div class="card">
  <div class="top">
    <span class="badge" id="speaker"></span>
    <span style="font-size:12px;color:#6c6b64">${safeTitle}</span>
  </div>
  <div class="text" id="text"></div>
  <div class="choices" id="choices"></div>
  <div class="flags" id="flags" style="display:none"></div>
</div>
<script>
const GRAPH = ${safeData};
const allFlags = [...new Set(GRAPH.nodes.flatMap(n => n.choices.map(c => (c.condition || '').trim()).filter(Boolean)))];
const flagState = {};
allFlags.forEach(f => flagState[f] = false);
let currentId = GRAPH.startNodeId || (GRAPH.nodes[0] && GRAPH.nodes[0].id);

function renderFlags() {
  const el = document.getElementById('flags');
  if (!allFlags.length) { el.style.display = 'none'; return; }
  el.style.display = 'flex';
  el.innerHTML = '<span>Conditions:</span>' + allFlags.map((f, i) =>
    '<label><input type="checkbox" ' + (flagState[f] ? 'checked' : '') + ' data-idx="' + i + '" /> ' + f + '</label>'
  ).join('');
  el.querySelectorAll('input').forEach(inp => inp.onchange = (e) => {
    flagState[allFlags[Number(e.target.dataset.idx)]] = e.target.checked;
    render();
  });
}

function render() {
  const node = GRAPH.nodes.find(n => n.id === currentId);
  const sp = document.getElementById('speaker');
  const tx = document.getElementById('text');
  const ch = document.getElementById('choices');
  if (!node) {
    sp.textContent = 'END';
    tx.textContent = 'Conversation finished.';
    ch.innerHTML = '';
    const b = document.createElement('button');
    b.className = 'primary';
    b.textContent = 'Restart';
    b.onclick = () => { currentId = GRAPH.startNodeId || (GRAPH.nodes[0] && GRAPH.nodes[0].id); render(); };
    ch.appendChild(b);
    return;
  }
  sp.textContent = node.speaker || 'Speaker';
  tx.textContent = node.text || '';
  ch.innerHTML = '';
  const visible = (node.choices || []).filter(c => {
    const cond = (c.condition || '').trim();
    return !cond || Boolean(flagState[cond]);
  });
  if (!visible.length) {
    const b = document.createElement('button');
    b.className = 'primary';
    b.textContent = 'Restart';
    b.onclick = () => { currentId = GRAPH.startNodeId || (GRAPH.nodes[0] && GRAPH.nodes[0].id); render(); };
    ch.appendChild(b);
  } else {
    visible.forEach(c => {
      const b = document.createElement('button');
      b.textContent = c.label || 'Continue';
      b.onclick = () => { currentId = c.nextNodeId; render(); };
      ch.appendChild(b);
    });
  }
  renderFlags();
}
render();
</script>
</body>
</html>`;
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${activeGraph.name.toLowerCase().replace(/\s+/g, '_')}.playable.html`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const playNode = activeGraph?.nodes.find((n) => n.id === playNodeId) || null;

  return (
    <div className="page-wrap" style={{ padding: '20px 24px', gap: 14, overflow: 'hidden', height: '100%' }}>
      <div className="page-header">
        <h2>
          <span className="icon-box violet">
            <GitFork size={16} />
          </span>
          Dialogue & Quest Graph
          <span className="badge">DIALOGUE.json</span>
          {validation.issues.length === 0 ? (
            <span className="badge green" title="All nodes are reachable and all choice links are valid">
              <CheckCircle2 size={11} /> Graph Valid
            </span>
          ) : (
            <button
              type="button"
              className="badge amber"
              style={{ cursor: 'pointer', border: 'none' }}
              title={validation.issues.map((i) => `• ${i.message}`).join('\n')}
              onClick={() => {
                if (validation.issues[0]?.nodeId) setSelectedNodeId(validation.issues[0].nodeId);
              }}
            >
              <AlertTriangle size={11} /> {validation.issues.length} issue{validation.issues.length > 1 ? 's' : ''}
            </button>
          )}
        </h2>

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button
            className="btn sm"
            disabled={!activeGraph?.nodes.length}
            onClick={() => setPlayNodeId(activeGraph?.startNodeId || activeGraph?.nodes[0]?.id || null)}
          >
            <Play size={13} /> Test Play
          </button>
          <button className="btn sm" onClick={exportCsv} disabled={!activeGraph} title="Export localization CSV for Excel/Godot">
            <FileSpreadsheet size={13} /> CSV
          </button>
          <button className="btn sm" onClick={exportPlayableHtml} disabled={!activeGraph} title="Export standalone playable HTML">
            <Globe size={13} /> Playable HTML
          </button>
          <button className="btn sm" onClick={exportJson} disabled={!activeGraph}>
            <Download size={13} /> JSON
          </button>
          <button className="btn primary sm" onClick={handleAddNode} disabled={!activeGraph}>
            <Plus size={13} /> + Add Node
          </button>
        </div>
      </div>

      {/* Graph Tabs */}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        {data.graphs.map((g) => (
          <button
            key={g.id}
            className={`pill-filter ${activeGraph?.id === g.id ? 'active' : ''}`}
            onClick={() => {
              setActiveGraphId(g.id);
              setSelectedNodeId('');
            }}
          >
            <span>{g.name}</span>
            <span style={{ opacity: 0.6, fontSize: 11 }}>({g.nodes.length})</span>
            {data.graphs.length > 1 && (
              <span
                onClick={(e) => {
                  e.stopPropagation();
                  handleDeleteGraph(g.id);
                }}
                style={{ opacity: 0.6, marginLeft: 3 }}
              >
                ×
              </span>
            )}
          </button>
        ))}

        {addingGraph ? (
          <form onSubmit={handleAddGraph} style={{ display: 'flex', gap: 6 }}>
            <input
              className="input"
              dir="auto"
              style={{ width: 160, padding: '4px 8px', fontSize: 12.5 }}
              placeholder="Dialogue name..."
              value={newGraphName}
              onChange={(e) => setNewGraphName(e.target.value)}
              autoFocus
            />
            <button className="btn primary sm" type="submit">Add</button>
            <button className="btn ghost sm" type="button" onClick={() => setAddingGraph(false)}>Cancel</button>
          </form>
        ) : (
          <button className="btn ghost sm" onClick={() => setAddingGraph(true)}>
            + New Dialogue
          </button>
        )}
      </div>

      {/* Canvas + Inspector Split */}
      <div style={{ flex: 1, display: 'grid', gridTemplateColumns: selectedNode ? '1fr 330px' : '1fr', gap: 14, overflow: 'hidden', minHeight: 0 }}>
        <div
          ref={canvasRef}
          onMouseMove={handleMouseMove}
          onMouseUp={() => (draggingRef.current = null)}
          onMouseLeave={() => (draggingRef.current = null)}
          style={{
            position: 'relative',
            overflow: 'auto',
            borderRadius: 'var(--radius-lg)',
            border: '1px solid var(--border)',
            background:
              'radial-gradient(circle, var(--border) 1px, transparent 1px) 0 0 / 22px 22px, var(--bg-surface)',
          }}
        >
          <div style={{ position: 'relative', width: 1800, height: 1100 }}>
            {/* SVG Connections */}
            <svg
              width={1800}
              height={1100}
              style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}
            >
              {activeGraph?.nodes.map((node) =>
                node.choices.map((ch, idx) => {
                  const target = activeGraph.nodes.find((t) => t.id === ch.nextNodeId);
                  if (!target) return null;
                  const x1 = node.x + 240;
                  const y1 = node.y + 72 + idx * 24;
                  const x2 = target.x;
                  const y2 = target.y + 40;
                  const midX = (x1 + x2) / 2;
                  return (
                    <path
                      key={`${node.id}-${ch.id}`}
                      d={`M ${x1} ${y1} C ${midX} ${y1}, ${midX} ${y2}, ${x2} ${y2}`}
                      fill="none"
                      stroke="var(--accent)"
                      strokeWidth={2}
                      opacity={0.75}
                    />
                  );
                })
              )}
            </svg>

            {/* Draggable Nodes */}
            {activeGraph?.nodes.map((node) => {
              const isSelected = selectedNodeId === node.id;
              const isStart = activeGraph.startNodeId === node.id;
              const isUnreachable = validation.unreachableNodeIds.has(node.id);
              const hasBrokenLink = validation.brokenLinkNodeIds.has(node.id);
              const borderColor = isSelected
                ? 'var(--accent)'
                : hasBrokenLink
                ? 'var(--red)'
                : isUnreachable
                ? 'var(--amber)'
                : 'var(--border-strong)';
              return (
                <div
                  key={node.id}
                  onMouseDown={(e) => {
                    if ((e.target as HTMLElement).tagName === 'BUTTON') return;
                    setSelectedNodeId(node.id);
                    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
                    draggingRef.current = {
                      nodeId: node.id,
                      offsetX: e.clientX - rect.left,
                      offsetY: e.clientY - rect.top,
                    };
                  }}
                  style={{
                    position: 'absolute',
                    left: node.x,
                    top: node.y,
                    width: 240,
                    background: 'var(--bg-elevated)',
                    border: `1.5px solid ${borderColor}`,
                    borderRadius: 12,
                    padding: 12,
                    cursor: 'grab',
                    userSelect: 'none',
                    boxShadow: isSelected ? '0 0 0 3px var(--accent-soft)' : 'none',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6, gap: 4 }}>
                    <strong style={{ fontSize: 12.5 }}>{node.speaker}</strong>
                    <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                      {isStart && <span className="badge green" style={{ fontSize: 10 }}>START</span>}
                      {isUnreachable && <span className="badge amber" style={{ fontSize: 9.5 }}>UNREACHABLE</span>}
                      {hasBrokenLink && <span className="badge red" style={{ fontSize: 9.5 }}>UNLINKED</span>}
                      {node.tag && !isStart && <span className="badge accent" style={{ fontSize: 10 }}>{node.tag}</span>}
                    </div>
                  </div>
                  <div
                    style={{
                      fontSize: 12.5,
                      color: 'var(--text-secondary)',
                      marginBottom: 8,
                      unicodeBidi: 'plaintext',
                      display: '-webkit-box',
                      WebkitLineClamp: 3,
                      WebkitBoxOrient: 'vertical',
                      overflow: 'hidden',
                    }}
                  >
                    {node.text}
                  </div>
                  {node.choices.length > 0 && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 4, borderTop: '1px solid var(--border)', paddingTop: 6 }}>
                      {node.choices.map((ch) => (
                        <div
                          key={ch.id}
                          style={{
                            fontSize: 11.5,
                            padding: '3px 7px',
                            borderRadius: 6,
                            background: 'var(--bg-surface)',
                            display: 'flex',
                            justifyContent: 'space-between',
                            gap: 6,
                          }}
                        >
                          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            → {ch.label}
                          </span>
                          {ch.condition && <span style={{ color: 'var(--amber)', fontSize: 10 }}>if</span>}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* Node Inspector */}
        {selectedNode && activeGraph && (
          <div className="panel-box" style={{ overflowY: 'auto', gap: 12 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <strong style={{ fontSize: 14 }}>Edit Node ({selectedNode.id})</strong>
              <button className="btn ghost sm" onClick={() => setSelectedNodeId('')}>
                <X size={14} />
              </button>
            </div>

            <div className="field">
              <label>Speaker</label>
              <input
                className="input"
                dir="auto"
                value={selectedNode.speaker}
                onChange={(e) => handleUpdateNode(selectedNode.id, { speaker: e.target.value })}
              />
            </div>

            <div className="field">
              <label>Tag (optional)</label>
              <input
                className="input"
                dir="auto"
                placeholder="e.g. Clue, Quest, Ending"
                value={selectedNode.tag}
                onChange={(e) => handleUpdateNode(selectedNode.id, { tag: e.target.value })}
              />
            </div>

            <div className="field">
              <label>Dialogue Text</label>
              <textarea
                className="textarea"
                dir="auto"
                rows={4}
                value={selectedNode.text}
                onChange={(e) => handleUpdateNode(selectedNode.id, { text: e.target.value })}
              />
            </div>

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <strong style={{ fontSize: 12.5 }}>Player Choices ({selectedNode.choices.length})</strong>
              <button
                className="btn sm"
                onClick={() =>
                  handleUpdateNode(selectedNode.id, {
                    choices: [
                      ...selectedNode.choices,
                      { id: `c-${Date.now()}`, label: 'New choice', nextNodeId: '', condition: '' },
                    ],
                  })
                }
              >
                <Plus size={12} /> Choice
              </button>
            </div>

            {selectedNode.choices.map((ch) => (
              <div key={ch.id} style={{ padding: 8, borderRadius: 8, background: 'var(--bg-root)', border: '1px solid var(--border)', display: 'flex', flexDirection: 'column', gap: 6 }}>
                <input
                  className="input"
                  dir="auto"
                  style={{ padding: '5px 8px', fontSize: 12 }}
                  placeholder="Choice text..."
                  value={ch.label}
                  onChange={(e) =>
                    handleUpdateNode(selectedNode.id, {
                      choices: selectedNode.choices.map((x) => (x.id === ch.id ? { ...x, label: e.target.value } : x)),
                    })
                  }
                />
                <select
                  className="select"
                  style={{ padding: '5px 8px', fontSize: 12 }}
                  value={ch.nextNodeId}
                  onChange={(e) =>
                    handleUpdateNode(selectedNode.id, {
                      choices: selectedNode.choices.map((x) => (x.id === ch.id ? { ...x, nextNodeId: e.target.value } : x)),
                    })
                  }
                >
                  <option value="">(End conversation)</option>
                  {activeGraph.nodes
                    .filter((n) => n.id !== selectedNode.id)
                    .map((n) => (
                      <option key={n.id} value={n.id}>
                        → {n.speaker}: {n.text.slice(0, 28)}
                      </option>
                    ))}
                </select>
                <div style={{ display: 'flex', gap: 6 }}>
                  <input
                    className="input"
                    style={{ padding: '4px 8px', fontSize: 11.5 }}
                    placeholder="Condition (e.g. has_key)"
                    value={ch.condition}
                    onChange={(e) =>
                      handleUpdateNode(selectedNode.id, {
                        choices: selectedNode.choices.map((x) => (x.id === ch.id ? { ...x, condition: e.target.value } : x)),
                      })
                    }
                  />
                  <button
                    className="btn ghost danger sm"
                    onClick={() =>
                      handleUpdateNode(selectedNode.id, {
                        choices: selectedNode.choices.filter((x) => x.id !== ch.id),
                      })
                    }
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              </div>
            ))}

            <div style={{ display: 'flex', justifyContent: 'space-between', paddingTop: 8, borderTop: '1px solid var(--border)' }}>
              <button
                className="btn sm"
                disabled={activeGraph.startNodeId === selectedNode.id}
                onClick={() => updateGraph((g) => ({ ...g, startNodeId: selectedNode.id }))}
              >
                Set as Start
              </button>
              <button className="btn ghost danger sm" onClick={() => handleDeleteNode(selectedNode.id)}>
                <Trash2 size={13} /> Delete Node
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Interactive Dialogue Playtest Modal */}
      {playNode && (
        <div className="modal-backdrop" onClick={() => setPlayNodeId(null)}>
          <div className="modal-card" style={{ maxWidth: 520 }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span className="badge accent">{playNode.speaker}</span>
              <button className="btn ghost sm" onClick={() => setPlayNodeId(null)}>
                <X size={14} />
              </button>
            </div>
            <div style={{ fontSize: 15, lineHeight: 1.7, padding: '8px 0', unicodeBidi: 'plaintext' }}>
              {playNode.text}
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {playNode.choices.length === 0 ? (
                <button className="btn primary" onClick={() => setPlayNodeId(null)}>
                  End Dialogue
                </button>
              ) : (
                playNode.choices.map((ch) => (
                  <button
                    key={ch.id}
                    className="btn"
                    style={{ justifyContent: 'space-between', textAlign: 'left' }}
                    onClick={() => setPlayNodeId(ch.nextNodeId || null)}
                  >
                    <span>→ {ch.label}</span>
                    {ch.condition && <span className="badge amber">{ch.condition}</span>}
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
