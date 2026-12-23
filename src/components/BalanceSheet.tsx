import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Table2,
  Plus,
  Trash2,
  Download,
  Upload,
  Columns3,
  GripVertical,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  Search,
  Copy,
  GitCompare,
  AlertTriangle,
  Check,
  RefreshCw,
} from 'lucide-react';
import type { BalanceData, BalanceTable } from '../types';
import type { SaveStatus } from '../hooks/useBalanceQueue';

interface Props {
  data: BalanceData;
  saveStatus?: SaveStatus;
  saveError?: string;
  lastSavedAt?: string;
  onSave: (next: BalanceData, opts?: { immediate?: boolean }) => Promise<void>;
  onFlush?: () => Promise<void>;
  onRetrySave?: () => Promise<void>;
}

interface PendingDelete {
  kind: 'sheet' | 'column' | 'row';
  label: string;
  onConfirm: () => Promise<void>;
}

function parseCsvText(raw: string): { columns: string[]; rows: Array<Record<string, string>> } {
  const text = raw.replace(/^\uFEFF/, '');
  const grid: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field.trim());
      field = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field.trim());
      if (row.some((cell) => cell !== '')) grid.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field.trim());
    if (row.some((cell) => cell !== '')) grid.push(row);
  }

  if (grid.length === 0) return { columns: ['Col 1'], rows: [] };
  const columns = grid[0].map((c, idx) => c || `Col ${idx + 1}`);
  const rows = grid.slice(1).map((r) => {
    const obj: Record<string, string> = {};
    columns.forEach((col, idx) => {
      obj[col] = r[idx] ?? '';
    });
    return obj;
  });
  return { columns, rows };
}

export function BalanceSheet({
  data,
  saveStatus = 'idle',
  saveError = '',
  lastSavedAt = '',
  onSave,
  onFlush,
  onRetrySave,
}: Props) {
  const [activeId, setActiveId] = useState<string>(data.tables[0]?.id || '');
  const [newTableName, setNewTableName] = useState('');
  const [addingTable, setAddingTable] = useState(false);
  const [newColName, setNewColName] = useState('');
  const [addingCol, setAddingCol] = useState(false);
  const [dragRowIdx, setDragRowIdx] = useState<number | null>(null);
  const [overRowIdx, setOverRowIdx] = useState<number | null>(null);
  const [dragSheetIdx, setDragSheetIdx] = useState<number | null>(null);
  const [pendingDelete, setPendingDelete] = useState<PendingDelete | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [sortState, setSortState] = useState<{ col: string; dir: 'asc' | 'desc' } | null>(null);
  const [renamingSheet, setRenamingSheet] = useState<{ id: string; value: string } | null>(null);
  const [renamingCol, setRenamingCol] = useState<{ oldName: string; value: string } | null>(null);
  const [baselines, setBaselines] = useState<Record<string, Array<Record<string, string>>>>(() => {
    try {
      const raw = localStorage.getItem('gddroom.balance.baselines');
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  });
  const csvInputRef = useRef<HTMLInputElement | null>(null);

  const activeTable = data.tables.find((t) => t.id === activeId) || data.tables[0];
  const activeBaseline = activeTable ? baselines[activeTable.id] || null : null;

  useEffect(() => {
    if (!pendingDelete) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPendingDelete(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [pendingDelete]);

  useEffect(() => {
    return () => {
      void onFlush?.();
    };
  }, [onFlush]);

  const saveBaseline = () => {
    if (!activeTable) return;
    const next = { ...baselines, [activeTable.id]: activeTable.rows.map((r) => ({ ...r })) };
    setBaselines(next);
    try {
      localStorage.setItem('gddroom.balance.baselines', JSON.stringify(next));
    } catch {
      // ignore storage quota
    }
  };

  const clearBaseline = () => {
    if (!activeTable) return;
    const next = { ...baselines };
    delete next[activeTable.id];
    setBaselines(next);
    try {
      localStorage.setItem('gddroom.balance.baselines', JSON.stringify(next));
    } catch {
      // ignore
    }
  };

  const rangeWarnings = useMemo(() => {
    const flagged = new Map<string, string>();
    if (!activeTable) return flagged;
    const nonNegRe = /(^|[\s_-])(hp|health|damage|dmg|dps|speed|cost|price|cooldown|cd|armor|defense|mana|stamina|weight|xp|level)($|[\s_-])/i;
    const pctRe = /(chance|rate|drop|crit|percent|%)/i;
    activeTable.rows.forEach((row, rIdx) => {
      for (const col of activeTable.columns) {
        const raw = String(row[col] || '').trim();
        if (!raw) continue;
        const num = Number(raw.replace(/%$/, ''));
        if (Number.isNaN(num)) continue;
        if (nonNegRe.test(col) && num < 0) {
          flagged.set(`${rIdx}:${col}`, `${col} is negative (${num})`);
        } else if (pctRe.test(col) && (num < 0 || num > 100)) {
          flagged.set(`${rIdx}:${col}`, `${col} outside 0–100 (${num})`);
        }
      }
    });
    return flagged;
  }, [activeTable]);

  const diffCount = useMemo(() => {
    if (!activeTable || !activeBaseline) return 0;
    let count = 0;
    activeTable.rows.forEach((row, rIdx) => {
      const baseRow = activeBaseline[rIdx];
      if (!baseRow) return;
      for (const col of activeTable.columns) {
        if ((row[col] || '') !== (baseRow[col] || '')) count += 1;
      }
    });
    return count;
  }, [activeTable, activeBaseline]);

  const updateActiveTable = async (updater: (t: BalanceTable) => BalanceTable) => {
    if (!activeTable) return;
    const next: BalanceData = {
      tables: data.tables.map((t) => (t.id === activeTable.id ? updater(t) : t)),
    };
    await onSave(next, { immediate: true });
  };

  const handleImportCsv = (file?: File) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      const content = String(reader.result || '');
      const { columns, rows } = parseCsvText(content);
      const sheetName = file.name.replace(/\.csv$/i, '').trim() || 'Imported CSV';
      const tbl: BalanceTable = {
        id: `tbl-${Math.random().toString(36).slice(2, 8)}`,
        name: sheetName,
        columns,
        rows,
      };
      setActiveId(tbl.id);
      await onSave({ tables: [...data.tables, tbl] }, { immediate: true });
      if (csvInputRef.current) csvInputRef.current.value = '';
    };
    reader.readAsText(file, 'utf-8');
  };

  const handleAddTable = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = newTableName.trim();
    if (!name) return;
    const tbl: BalanceTable = {
      id: `tbl-${Math.random().toString(36).slice(2, 8)}`,
      name,
      columns: ['ID', 'Name', 'Value', 'Notes'],
      rows: [{ ID: '01', Name: '', Value: '', Notes: '' }],
    };
    setNewTableName('');
    setAddingTable(false);
    setActiveId(tbl.id);
    await onSave({ tables: [...data.tables, tbl] }, { immediate: true });
  };

  const requestDeleteTable = (tbl: BalanceTable) => {
    setPendingDelete({
      kind: 'sheet',
      label: `Delete sheet "${tbl.name}" (${tbl.rows.length} rows)?`,
      onConfirm: async () => {
        const nextTables = data.tables.filter((t) => t.id !== tbl.id);
        if (activeId === tbl.id) setActiveId(nextTables[0]?.id || '');
        await onSave({ tables: nextTables }, { immediate: true });
      },
    });
  };

  const handleReorderSheet = async (targetIdx: number) => {
    if (dragSheetIdx === null || dragSheetIdx === targetIdx) {
      setDragSheetIdx(null);
      return;
    }
    const next = [...data.tables];
    const [moved] = next.splice(dragSheetIdx, 1);
    next.splice(targetIdx, 0, moved);
    setDragSheetIdx(null);
    await onSave({ tables: next }, { immediate: true });
  };

  const handleAddColumn = async (e: React.FormEvent) => {
    e.preventDefault();
    const col = newColName.trim();
    if (!col || !activeTable || activeTable.columns.includes(col)) return;
    setNewColName('');
    setAddingCol(false);
    await updateActiveTable((t) => ({
      ...t,
      columns: [...t.columns, col],
      rows: t.rows.map((r) => ({ ...r, [col]: '' })),
    }));
  };

  const requestDeleteColumn = (col: string) => {
    if (!activeTable || activeTable.columns.length <= 1) return;
    setPendingDelete({
      kind: 'column',
      label: `Delete column "${col}" from "${activeTable.name}"?`,
      onConfirm: async () => {
        await updateActiveTable((t) => ({
          ...t,
          columns: t.columns.filter((c) => c !== col),
          rows: t.rows.map((r) => {
            const copy = { ...r };
            delete copy[col];
            return copy;
          }),
        }));
      },
    });
  };

  const handleAddRow = async () => {
    if (!activeTable) return;
    const emptyRow: Record<string, string> = {};
    for (const c of activeTable.columns) emptyRow[c] = '';
    await updateActiveTable((t) => ({ ...t, rows: [...t.rows, emptyRow] }));
  };

  const requestDeleteRow = (idx: number) => {
    if (!activeTable) return;
    const firstVal = activeTable.columns.map((c) => activeTable.rows[idx]?.[c]).find((v) => v?.trim());
    setPendingDelete({
      kind: 'row',
      label: `Delete row #${idx + 1}${firstVal ? ` ("${firstVal.slice(0, 32)}")` : ''}?`,
      onConfirm: async () => {
        await updateActiveTable((t) => ({ ...t, rows: t.rows.filter((_, i) => i !== idx) }));
      },
    });
  };

  const handleReorderRow = async (targetIdx: number) => {
    setOverRowIdx(null);
    if (dragRowIdx === null || dragRowIdx === targetIdx || !activeTable) {
      setDragRowIdx(null);
      return;
    }
    const nextRows = [...activeTable.rows];
    const [moved] = nextRows.splice(dragRowIdx, 1);
    nextRows.splice(targetIdx, 0, moved);
    setDragRowIdx(null);
    await updateActiveTable((t) => ({ ...t, rows: nextRows }));
  };

  const handleCellChange = (rowIdx: number, col: string, value: string) => {
    if (!activeTable) return;
    const next: BalanceData = {
      tables: data.tables.map((t) =>
        t.id === activeTable.id
          ? {
              ...t,
              rows: t.rows.map((r, i) => (i === rowIdx ? { ...r, [col]: value } : r)),
            }
          : t
      ),
    };
    void onSave(next, { immediate: false });
  };

  const handleSortColumn = async (col: string) => {
    if (!activeTable) return;
    const nextDir: 'asc' | 'desc' =
      sortState?.col === col && sortState.dir === 'asc' ? 'desc' : 'asc';
    setSortState({ col, dir: nextDir });
    const sorted = [...activeTable.rows].sort((a, b) => {
      const av = String(a[col] || '').trim();
      const bv = String(b[col] || '').trim();
      const an = Number(av);
      const bn = Number(bv);
      const bothNum = av !== '' && bv !== '' && !Number.isNaN(an) && !Number.isNaN(bn);
      const cmp = bothNum ? an - bn : av.localeCompare(bv, undefined, { numeric: true, sensitivity: 'base' });
      return nextDir === 'asc' ? cmp : -cmp;
    });
    await updateActiveTable((t) => ({ ...t, rows: sorted }));
  };

  const handleDuplicateRow = async (idx: number) => {
    if (!activeTable) return;
    const copy = { ...activeTable.rows[idx] };
    const nextRows = [...activeTable.rows];
    nextRows.splice(idx + 1, 0, copy);
    await updateActiveTable((t) => ({ ...t, rows: nextRows }));
  };

  const commitSheetRename = async () => {
    if (!renamingSheet) return;
    const clean = renamingSheet.value.trim();
    const { id } = renamingSheet;
    setRenamingSheet(null);
    if (!clean) return;
    await onSave(
      {
        tables: data.tables.map((t) => (t.id === id ? { ...t, name: clean } : t)),
      },
      { immediate: true }
    );
  };

  const commitColRename = async () => {
    if (!renamingCol || !activeTable) return;
    const clean = renamingCol.value.trim();
    const { oldName } = renamingCol;
    setRenamingCol(null);
    if (!clean || clean === oldName || activeTable.columns.includes(clean)) return;
    await updateActiveTable((t) => ({
      ...t,
      columns: t.columns.map((c) => (c === oldName ? clean : c)),
      rows: t.rows.map((r) => {
        const nextRow: Record<string, string> = {};
        for (const k of Object.keys(r)) {
          nextRow[k === oldName ? clean : k] = r[k];
        }
        return nextRow;
      }),
    }));
  };

  const exportCsv = () => {
    if (!activeTable) return;
    const escape = (v: string) => `"${String(v || '').replace(/"/g, '""')}"`;
    const header = activeTable.columns.map(escape).join(',');
    const body = activeTable.rows
      .map((r) => activeTable.columns.map((c) => escape(r[c] || '')).join(','))
      .join('\n');
    const blob = new Blob([`${header}\n${body}\n`], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${activeTable.name.toLowerCase().replace(/\s+/g, '_')}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="page-wrap" style={{ maxWidth: 1280, margin: '0 auto', width: '100%' }}>
      <div className="page-header">
        <h2>
          <span className="icon-box blue">
            <Table2 size={16} />
          </span>
          Balance Sheet
          <span className="badge">BALANCE.json</span>
          {saveStatus === 'saving' && <span className="badge blue">Saving...</span>}
          {saveStatus === 'unsaved' && <span className="badge amber">Unsaved</span>}
          {saveStatus === 'saved' && (
            <span className="badge green">
              <Check size={11} /> {lastSavedAt ? `Saved ${lastSavedAt}` : 'Saved'}
            </span>
          )}
          {saveStatus === 'error' && (
            <button
              type="button"
              className="badge red"
              style={{ cursor: 'pointer' }}
              title={saveError || 'Failed to save Balance Sheet'}
              onClick={() => void onRetrySave?.()}
            >
              <RefreshCw size={11} /> Save failed — Retry
            </button>
          )}
          {rangeWarnings.size > 0 && (
            <span
              className="badge amber"
              title={Array.from(rangeWarnings.values()).slice(0, 10).join('\n')}
            >
              <AlertTriangle size={11} /> {rangeWarnings.size} range warning{rangeWarnings.size > 1 ? 's' : ''}
            </span>
          )}
          {activeBaseline && (
            <span className={`badge ${diffCount > 0 ? 'accent' : 'green'}`}>
              <GitCompare size={11} /> {diffCount} cell{diffCount === 1 ? '' : 's'} changed
            </span>
          )}
        </h2>

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button
            className={`btn sm ${activeBaseline ? 'primary' : ''}`}
            type="button"
            onClick={activeBaseline ? clearBaseline : saveBaseline}
            disabled={!activeTable}
            title={
              activeBaseline
                ? 'Clear baseline comparison snapshot'
                : 'Snapshot current values as a baseline to track balance deltas'
            }
          >
            <GitCompare size={13} /> {activeBaseline ? 'Clear Baseline' : 'Snapshot Baseline'}
          </button>
          <button
            className="btn sm"
            type="button"
            onClick={() => csvInputRef.current?.click()}
            title="Import a .csv file as a new balance sheet"
          >
            <Upload size={13} /> Import CSV
          </button>
          <input
            ref={csvInputRef}
            type="file"
            accept=".csv,text/csv"
            style={{ display: 'none' }}
            onChange={(e) => handleImportCsv(e.target.files?.[0])}
          />
          <button className="btn sm" onClick={exportCsv} disabled={!activeTable}>
            <Download size={13} /> Export CSV
          </button>
          {addingCol ? (
            <form onSubmit={handleAddColumn} style={{ display: 'flex', gap: 6 }}>
              <input
                className="input"
                dir="auto"
                style={{ width: 140, padding: '5px 8px' }}
                placeholder="Column name..."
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
            <button className="btn sm" onClick={() => setAddingCol(true)} disabled={!activeTable}>
              <Columns3 size={13} /> + Column
            </button>
          )}
          <button className="btn primary sm" onClick={handleAddRow} disabled={!activeTable}>
            <Plus size={13} /> + Row
          </button>
        </div>
      </div>

      {/* Reorderable Sheet Tabs + Quick Search */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          {data.tables.map((t, sIdx) =>
            renamingSheet?.id === t.id ? (
              <input
                key={t.id}
                className="input"
                dir="auto"
                style={{ width: 140, padding: '4px 8px', fontSize: 12.5 }}
                value={renamingSheet.value}
                onChange={(e) => setRenamingSheet({ id: t.id, value: e.target.value })}
                onBlur={commitSheetRename}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') commitSheetRename();
                  if (e.key === 'Escape') setRenamingSheet(null);
                }}
                autoFocus
              />
            ) : (
              <button
                key={t.id}
                draggable
                onDragStart={() => setDragSheetIdx(sIdx)}
                onDragOver={(e) => {
                  if (dragSheetIdx !== null) e.preventDefault();
                }}
                onDrop={(e) => {
                  if (dragSheetIdx !== null) {
                    e.preventDefault();
                    handleReorderSheet(sIdx);
                  }
                }}
                onDragEnd={() => setDragSheetIdx(null)}
                className={`pill-filter ${activeTable?.id === t.id ? 'active' : ''}`}
                onClick={() => {
                  void onFlush?.();
                  setActiveId(t.id);
                  setSortState(null);
                }}
                onDoubleClick={() => setRenamingSheet({ id: t.id, value: t.name })}
                title="Click to switch · Double-click to rename · Drag to reorder"
              >
                <span>{t.name}</span>
                <span style={{ opacity: 0.6, fontSize: 11 }}>({t.rows.length})</span>
                <span
                  title="Delete sheet"
                  onClick={(e) => {
                    e.stopPropagation();
                    requestDeleteTable(t);
                  }}
                  style={{ opacity: 0.6, marginLeft: 4, fontWeight: 700 }}
                >
                  ×
                </span>
              </button>
            )
          )}

          {addingTable ? (
            <form onSubmit={handleAddTable} style={{ display: 'flex', gap: 6 }}>
              <input
                className="input"
                dir="auto"
                style={{ width: 150, padding: '5px 8px' }}
                placeholder="e.g. Weapons"
                value={newTableName}
                onChange={(e) => setNewTableName(e.target.value)}
                autoFocus
              />
              <button className="btn primary sm" type="submit">
                Add
              </button>
              <button className="btn ghost sm" type="button" onClick={() => setAddingTable(false)}>
                Cancel
              </button>
            </form>
          ) : (
            <button className="btn ghost sm" onClick={() => setAddingTable(true)}>
              + New Sheet
            </button>
          )}
        </div>

        {activeTable && (
          <div style={{ position: 'relative', width: 220 }}>
            <Search
              size={13}
              style={{
                position: 'absolute',
                left: 9,
                top: '50%',
                transform: 'translateY(-50%)',
                color: 'var(--text-muted)',
              }}
            />
            <input
              className="input"
              dir="auto"
              style={{ padding: '5px 10px 5px 28px', fontSize: 12.5 }}
              placeholder="Filter rows..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>
        )}
      </div>

      {!activeTable ? (
        <div className="empty-state" style={{ padding: '40px 24px' }}>
          <p style={{ margin: '0 0 14px 0' }}>
            No balance sheets yet. Create a new sheet or click <strong>Import CSV</strong> above.
          </p>
          <button className="btn primary" onClick={() => setAddingTable(true)}>
            <Plus size={14} /> + New Sheet
          </button>
        </div>
      ) : (
        <div className="panel-box" style={{ padding: 0, overflow: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
            <thead>
              <tr style={{ borderBottom: '1px solid var(--border)', background: 'var(--bg-elevated)' }}>
                <th style={{ width: 34, padding: '10px 6px' }} />
                {activeTable.columns.map((col) => (
                  <th
                    key={col}
                    style={{
                      textAlign: 'left',
                      padding: '10px 12px',
                      fontWeight: 600,
                      fontSize: 12,
                      color: 'var(--text-secondary)',
                      whiteSpace: 'nowrap',
                      minWidth: 150,
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                      {renamingCol?.oldName === col ? (
                        <input
                          className="input"
                          dir="auto"
                          style={{ padding: '3px 6px', fontSize: 12 }}
                          value={renamingCol.value}
                          onChange={(e) => setRenamingCol({ oldName: col, value: e.target.value })}
                          onBlur={commitColRename}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') commitColRename();
                            if (e.key === 'Escape') setRenamingCol(null);
                          }}
                          autoFocus
                        />
                      ) : (
                        <button
                          type="button"
                          className="btn ghost sm"
                          style={{ padding: '2px 4px', fontSize: 12, fontWeight: 600, gap: 5 }}
                          onClick={() => handleSortColumn(col)}
                          onDoubleClick={(e) => {
                            e.stopPropagation();
                            setRenamingCol({ oldName: col, value: col });
                          }}
                          title="Click to sort · Double-click to rename column"
                        >
                          <span>{col}</span>
                          {sortState?.col === col ? (
                            sortState.dir === 'asc' ? (
                              <ArrowUp size={12} style={{ color: 'var(--accent)' }} />
                            ) : (
                              <ArrowDown size={12} style={{ color: 'var(--accent)' }} />
                            )
                          ) : (
                            <ArrowUpDown size={11} style={{ opacity: 0.45 }} />
                          )}
                        </button>
                      )}
                      {activeTable.columns.length > 1 && (
                        <button
                          className="btn ghost danger sm"
                          style={{ padding: 2 }}
                          title={`Delete column ${col}`}
                          onClick={() => requestDeleteColumn(col)}
                        >
                          <Trash2 size={11} />
                        </button>
                      )}
                    </div>
                  </th>
                ))}
                <th style={{ width: 68 }} />
              </tr>
            </thead>
            <tbody>
              {activeTable.rows
                .map((row, rIdx) => ({ row, rIdx }))
                .filter(({ row }) => {
                  const q = searchQuery.trim().toLowerCase();
                  if (!q) return true;
                  return activeTable.columns.some((c) => String(row[c] || '').toLowerCase().includes(q));
                })
                .map(({ row, rIdx }) => (
                <tr
                  key={rIdx}
                  draggable
                  onDragStart={() => setDragRowIdx(rIdx)}
                  onDragOver={(e) => {
                    if (dragRowIdx !== null) {
                      e.preventDefault();
                      setOverRowIdx(rIdx);
                    }
                  }}
                  onDragLeave={() => setOverRowIdx((cur) => (cur === rIdx ? null : cur))}
                  onDrop={(e) => {
                    if (dragRowIdx !== null) {
                      e.preventDefault();
                      handleReorderRow(rIdx);
                    }
                  }}
                  onDragEnd={() => {
                    setDragRowIdx(null);
                    setOverRowIdx(null);
                  }}
                  style={{
                    borderBottom: '1px solid var(--border)',
                    borderTop: overRowIdx === rIdx ? '2px solid var(--accent)' : undefined,
                    background: overRowIdx === rIdx ? 'var(--accent-soft)' : undefined,
                  }}
                >
                  <td
                    style={{
                      padding: '6px',
                      textAlign: 'center',
                      cursor: 'grab',
                      color: 'var(--text-muted)',
                      verticalAlign: 'top',
                    }}
                    title="Drag to reorder row"
                  >
                    <GripVertical size={14} style={{ marginTop: 6 }} />
                  </td>
                  {activeTable.columns.map((col) => {
                    const val = row[col] || '';
                    const lineCount = Math.max(1, Math.min(6, Math.ceil(val.length / 28), val.split('\n').length + (val.length > 28 ? 1 : 0)));
                    const baseVal = activeBaseline?.[rIdx]?.[col];
                    const hasDiff = baseVal !== undefined && baseVal !== val;
                    const rangeMsg = rangeWarnings.get(`${rIdx}:${col}`);
                    let deltaLabel = '';
                    if (hasDiff) {
                      const prevN = Number(String(baseVal).replace(/%$/, ''));
                      const curN = Number(String(val).replace(/%$/, ''));
                      if (!Number.isNaN(prevN) && !Number.isNaN(curN) && baseVal !== '' && val !== '') {
                        const pct = prevN !== 0 ? Math.round(((curN - prevN) / Math.abs(prevN)) * 100) : null;
                        deltaLabel = `${baseVal} → ${val}${pct !== null ? ` (${pct >= 0 ? '+' : ''}${pct}%)` : ''}`;
                      } else {
                        deltaLabel = `was: ${baseVal || '(empty)'}`;
                      }
                    }
                    return (
                      <td key={col} style={{ padding: '4px 6px', verticalAlign: 'top', minWidth: 150 }}>
                        <textarea
                          className="textarea"
                          dir="auto"
                          rows={lineCount}
                          title={rangeMsg || undefined}
                          style={{
                            border: `1px solid ${rangeMsg ? 'var(--amber)' : hasDiff ? 'var(--accent)' : 'transparent'}`,
                            background: hasDiff ? 'var(--accent-soft)' : 'transparent',
                            padding: '6px 8px',
                            fontSize: 13,
                            lineHeight: 1.45,
                            resize: 'vertical',
                            minHeight: 34,
                            overflowWrap: 'anywhere',
                          }}
                          value={val}
                          onChange={(e) => handleCellChange(rIdx, col, e.target.value)}
                        />
                        {hasDiff && (
                          <div style={{ fontSize: 10.5, color: 'var(--accent)', padding: '2px 6px 0', fontWeight: 600 }}>
                            {deltaLabel}
                          </div>
                        )}
                        {rangeMsg && (
                          <div style={{ fontSize: 10.5, color: 'var(--amber)', padding: '2px 6px 0' }}>
                            ⚠ {rangeMsg}
                          </div>
                        )}
                      </td>
                    );
                  })}
                  <td style={{ padding: '6px', textAlign: 'center', verticalAlign: 'top', whiteSpace: 'nowrap' }}>
                    <button
                      className="btn ghost sm"
                      style={{ padding: 4, marginTop: 4 }}
                      title="Duplicate row"
                      onClick={() => handleDuplicateRow(rIdx)}
                    >
                      <Copy size={12} />
                    </button>
                    <button
                      className="btn ghost danger sm"
                      style={{ padding: 4, marginTop: 4 }}
                      title="Delete row"
                      onClick={() => requestDeleteRow(rIdx)}
                    >
                      <Trash2 size={12} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Double-Confirmation Delete Modal */}
      {pendingDelete && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="balance-delete-title"
          onClick={() => setPendingDelete(null)}
        >
          <div className="modal-card" style={{ maxWidth: 420 }} onClick={(e) => e.stopPropagation()}>
            <h2 id="balance-delete-title">Confirm Delete</h2>
            <p style={{ margin: 0, fontSize: 13.5, color: 'var(--text-secondary)' }}>
              {pendingDelete.label}
            </p>
            <p style={{ margin: 0, fontSize: 12, color: 'var(--text-muted)' }}>
              Tip: You can still undo with <code>Ctrl+Z</code> after deleting.
            </p>
            <div className="modal-actions">
              <button className="btn" onClick={() => setPendingDelete(null)}>
                Cancel
              </button>
              <button
                className="btn danger"
                style={{ background: 'var(--red)', color: '#fff', borderColor: 'transparent' }}
                onClick={async () => {
                  const fn = pendingDelete.onConfirm;
                  setPendingDelete(null);
                  await fn();
                }}
              >
                <Trash2 size={14} /> Yes, Delete
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
