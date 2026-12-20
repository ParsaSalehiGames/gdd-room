import React, { useMemo, useState } from 'react';
import { Calculator, Swords, Dice5 } from 'lucide-react';
import type { BalanceData } from '../types';

interface Props {
  balance: BalanceData;
}

function toNum(v: string | undefined, fallback = 0): number {
  const n = Number(String(v || '').replace(/[^0-9.-]/g, ''));
  return Number.isFinite(n) ? n : fallback;
}

export function BalanceSimulator({ balance }: Props) {
  const [sheetId, setSheetId] = useState(balance.tables[0]?.id || '');
  const activeSheet = balance.tables.find((t) => t.id === sheetId) || balance.tables[0];

  const [nameCol, setNameCol] = useState('Name');
  const [hpCol, setHpCol] = useState('HP');
  const [dmgCol, setDmgCol] = useState('Damage');
  const [playerDps, setPlayerDps] = useState(25);
  const [playerHp, setPlayerHp] = useState(100);
  const [attackRate, setAttackRate] = useState(1.2);

  // Drop probability calculator
  const [dropChancePct, setDropChancePct] = useState(15);
  const [attempts, setAttempts] = useState(10);

  const cols = activeSheet?.columns || [];
  const resolvedNameCol = cols.includes(nameCol) ? nameCol : cols[1] || cols[0] || '';
  const resolvedHpCol = cols.includes(hpCol) ? hpCol : cols.find((c) => /hp|health/i.test(c)) || cols[0] || '';
  const resolvedDmgCol = cols.includes(dmgCol) ? dmgCol : cols.find((c) => /dmg|damage|atk/i.test(c)) || cols[0] || '';

  const simRows = useMemo(() => {
    if (!activeSheet) return [];
    return activeSheet.rows.map((row, idx) => {
      const label = row[resolvedNameCol] || `Row ${idx + 1}`;
      const hp = Math.max(0, toNum(row[resolvedHpCol], 0));
      const enemyDmg = Math.max(0, toNum(row[resolvedDmgCol], 0));
      const ttk = playerDps > 0 && hp > 0 ? +(hp / playerDps).toFixed(2) : 0;
      const enemyDps = +(enemyDmg * attackRate).toFixed(2);
      const playerSurvival = enemyDps > 0 ? +(playerHp / enemyDps).toFixed(2) : 0;
      const hitsToKill = playerDps > 0 && hp > 0 ? Math.ceil(hp / playerDps) : 0;
      return { label, hp, enemyDmg, ttk, enemyDps, playerSurvival, hitsToKill };
    });
  }, [activeSheet, resolvedNameCol, resolvedHpCol, resolvedDmgCol, playerDps, playerHp, attackRate]);

  const maxTtk = Math.max(1, ...simRows.map((r) => r.ttk));
  const p = Math.max(0, Math.min(1, dropChancePct / 100));
  const atLeastOnePct = +((1 - Math.pow(1 - p, Math.max(1, attempts))) * 100).toFixed(1);
  const expectedDrops = +(p * Math.max(1, attempts)).toFixed(2);

  return (
    <div className="page-wrap" style={{ maxWidth: 1120, margin: '0 auto', width: '100%' }}>
      <div className="page-header">
        <h2>
          <span className="icon-box amber">
            <Calculator size={16} />
          </span>
          Balance Simulator
          <span className="badge">Deterministic Math from BALANCE.json</span>
        </h2>
      </div>

      {/* Combat / TTK Simulator */}
      <div className="panel-box" style={{ gap: 14 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 600 }}>
          <Swords size={15} style={{ color: 'var(--accent)' }} /> Combat TTK & Survival Calculator
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10 }}>
          <div className="field">
            <label>Source Sheet</label>
            <select className="select" value={activeSheet?.id || ''} onChange={(e) => setSheetId(e.target.value)}>
              {balance.tables.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label>Label Column</label>
            <select className="select" value={resolvedNameCol} onChange={(e) => setNameCol(e.target.value)}>
              {cols.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </div>
          <div className="field">
            <label>HP Column</label>
            <select className="select" value={resolvedHpCol} onChange={(e) => setHpCol(e.target.value)}>
              {cols.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </div>
          <div className="field">
            <label>Damage Column</label>
            <select className="select" value={resolvedDmgCol} onChange={(e) => setDmgCol(e.target.value)}>
              {cols.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </div>
          <div className="field">
            <label>Player DPS</label>
            <input className="input" type="number" min={1} value={playerDps} onChange={(e) => setPlayerDps(Number(e.target.value) || 1)} />
          </div>
          <div className="field">
            <label>Player HP</label>
            <input className="input" type="number" min={1} value={playerHp} onChange={(e) => setPlayerHp(Number(e.target.value) || 1)} />
          </div>
          <div className="field">
            <label>Enemy Hits / Sec</label>
            <input className="input" type="number" step={0.1} min={0.1} value={attackRate} onChange={(e) => setAttackRate(Number(e.target.value) || 0.5)} />
          </div>
        </div>

        {simRows.length === 0 ? (
          <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>Add rows in Balance Sheet to run calculations.</div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
              <thead>
                <tr style={{ borderBottom: '1px solid var(--border)', color: 'var(--text-secondary)', fontSize: 12 }}>
                  <th style={{ textAlign: 'left', padding: '8px 10px' }}>Entity</th>
                  <th style={{ textAlign: 'right', padding: '8px 10px' }}>HP</th>
                  <th style={{ textAlign: 'right', padding: '8px 10px' }}>TTK (sec)</th>
                  <th style={{ textAlign: 'left', padding: '8px 10px', width: 180 }}>TTK Visual</th>
                  <th style={{ textAlign: 'right', padding: '8px 10px' }}>Enemy DPS</th>
                  <th style={{ textAlign: 'right', padding: '8px 10px' }}>Player Survives</th>
                </tr>
              </thead>
              <tbody>
                {simRows.map((r, i) => (
                  <tr key={i} style={{ borderBottom: '1px solid var(--border)' }}>
                    <td style={{ padding: '8px 10px', fontWeight: 600 }}>{r.label}</td>
                    <td style={{ padding: '8px 10px', textAlign: 'right', fontFamily: 'var(--font-mono)' }}>{r.hp}</td>
                    <td style={{ padding: '8px 10px', textAlign: 'right', fontFamily: 'var(--font-mono)', color: 'var(--accent)' }}>
                      {r.ttk}s ({r.hitsToKill} hits)
                    </td>
                    <td style={{ padding: '8px 10px' }}>
                      <div className="progress-track">
                        <div
                          className="progress-fill"
                          style={{
                            width: `${Math.min(100, Math.round((r.ttk / maxTtk) * 100))}%`,
                            background: 'var(--accent)',
                          }}
                        />
                      </div>
                    </td>
                    <td style={{ padding: '8px 10px', textAlign: 'right', fontFamily: 'var(--font-mono)' }}>{r.enemyDps}</td>
                    <td style={{ padding: '8px 10px', textAlign: 'right', fontFamily: 'var(--font-mono)', color: r.playerSurvival > 0 && r.playerSurvival < r.ttk ? 'var(--red)' : 'var(--green)' }}>
                      {r.playerSurvival > 0 ? `${r.playerSurvival}s` : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Loot / Drop Rate Probability Calculator */}
      <div className="panel-box" style={{ gap: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 600 }}>
          <Dice5 size={15} style={{ color: 'var(--green)' }} /> Drop Rate & Economy Probability
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr 1fr', gap: 12, alignItems: 'end' }}>
          <div className="field">
            <label>Drop Chance (%)</label>
            <input
              className="input"
              type="number"
              min={0.1}
              max={100}
              step={0.5}
              value={dropChancePct}
              onChange={(e) => setDropChancePct(Number(e.target.value) || 0)}
            />
          </div>
          <div className="field">
            <label>Runs / Attempts</label>
            <input
              className="input"
              type="number"
              min={1}
              max={10000}
              value={attempts}
              onChange={(e) => setAttempts(Number(e.target.value) || 1)}
            />
          </div>
          <div className="panel-box" style={{ padding: '10px 12px', gap: 2 }}>
            <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>Chance of ≥1 Drop</span>
            <strong style={{ fontSize: 20, color: 'var(--green)' }}>{atLeastOnePct}%</strong>
          </div>
          <div className="panel-box" style={{ padding: '10px 12px', gap: 2 }}>
            <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>Expected Drops</span>
            <strong style={{ fontSize: 20, color: 'var(--accent)' }}>{expectedDrops}</strong>
          </div>
        </div>
      </div>
    </div>
  );
}
