import React, { useState } from 'react';
import { Folder, FolderOpen, FileText, ChevronRight, ChevronDown, Plus, RefreshCw } from 'lucide-react';
import type { FileNode } from '../types';

interface Props {
  tree: FileNode[];
  activeFile: string;
  onSelectFile: (relPath: string) => void;
  onCreateFile: (relPath: string) => void;
  onRefresh: () => void;
}

function TreeBranch({
  nodes,
  prefix,
  activeFile,
  onSelectFile,
}: {
  nodes: FileNode[];
  prefix: string;
  activeFile: string;
  onSelectFile: (relPath: string) => void;
}) {
  const [openDirs, setOpenDirs] = useState<Record<string, boolean>>({});

  const toggle = (full: string) => {
    setOpenDirs((prev) => ({ ...prev, [full]: !prev[full] }));
  };

  return (
    <>
      {nodes.map((node) => {
        const full = prefix ? `${prefix}/${node.name}` : node.name;
        if (node.type === 'dir') {
          const isOpen = !!openDirs[full];
          return (
            <div key={full}>
              <button className="tree-row" onClick={() => toggle(full)}>
                {isOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                {isOpen ? <FolderOpen size={14} /> : <Folder size={14} />}
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {node.name}
                </span>
              </button>
              {isOpen && node.children && (
                <div style={{ paddingLeft: 14 }}>
                  <TreeBranch
                    nodes={node.children}
                    prefix={full}
                    activeFile={activeFile}
                    onSelectFile={onSelectFile}
                  />
                </div>
              )}
            </div>
          );
        }

        const isActive = activeFile === full;
        return (
          <button
            key={full}
            className={`tree-row ${isActive ? 'active' : ''}`}
            onClick={() => onSelectFile(full)}
          >
            <FileText size={14} style={{ flexShrink: 0, opacity: 0.75 }} />
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {node.name}
            </span>
          </button>
        );
      })}
    </>
  );
}

export function FileTree({ tree, activeFile, onSelectFile, onCreateFile, onRefresh }: Props) {
  const [adding, setAdding] = useState(false);
  const [newPath, setNewPath] = useState('');

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newPath.trim();
    if (!clean) return;
    onCreateFile(clean);
    setNewPath('');
    setAdding(false);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, overflow: 'hidden' }}>
      <div className="sidebar-section" style={{ paddingBottom: 8 }}>
        <div className="sidebar-section-header" style={{ marginBottom: adding ? 8 : 0 }}>
          <span>Project Files</span>
          <div style={{ display: 'flex', gap: 4 }}>
            <button className="btn ghost sm" title="New file" onClick={() => setAdding((v) => !v)}>
              <Plus size={13} />
            </button>
            <button className="btn ghost sm" title="Refresh files" onClick={onRefresh}>
              <RefreshCw size={13} />
            </button>
          </div>
        </div>
        {adding && (
          <form onSubmit={handleAdd} style={{ display: 'flex', gap: 6 }}>
            <input
              className="input"
              style={{ padding: '4px 8px', fontSize: 12 }}
              placeholder="e.g. docs/COMBAT.md"
              value={newPath}
              onChange={(e) => setNewPath(e.target.value)}
              autoFocus
            />
            <button className="btn primary sm" type="submit">
              Add
            </button>
          </form>
        )}
      </div>

      <div className="file-tree-scroll">
        <TreeBranch nodes={tree} prefix="" activeFile={activeFile} onSelectFile={onSelectFile} />
      </div>
    </div>
  );
}
