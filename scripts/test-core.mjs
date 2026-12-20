import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import {
  atomicWriteFile,
  ensureStudioliteGitignore,
  parseTaskBoard,
  serializeTaskBoard,
  parseIdeas,
  serializeIdeas,
  writeBalanceData,
  readBalanceData,
  writeDialogueData,
  readDialogueData,
  createSnapshot,
  listSnapshots,
  restoreSnapshot,
  trashAsset,
  listTrashedAssets,
  restoreTrashedAsset,
  deleteTrashedAssetPermanently,
  writeProjectFile,
  buildProjectTraceability,
} from '../server/project.mjs';

const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'gdd-room-test-'));

try {
  // 1. Atomic write leaves no .tmp files
  const target = path.join(dir, 'atomic.txt');
  await atomicWriteFile(target, 'v1', 'utf8');
  await atomicWriteFile(target, 'v2', 'utf8');
  assert.equal(await fs.readFile(target, 'utf8'), 'v2');
  const rootEntries = await fs.readdir(dir);
  assert.equal(rootEntries.some((f) => f.endsWith('.tmp')), false, 'Leftover .tmp file found');
  console.log('[OK]   atomicWriteFile clean overwrite (no .tmp leftovers)');

  // 2. .gitignore guard is idempotent
  await fs.mkdir(path.join(dir, '.git'), { recursive: true });
  await fs.writeFile(path.join(dir, '.gitignore'), 'node_modules/\n', 'utf8');
  const added1 = await ensureStudioliteGitignore(dir);
  const added2 = await ensureStudioliteGitignore(dir);
  assert.equal(added1, true);
  assert.equal(added2, false);
  const giText = await fs.readFile(path.join(dir, '.gitignore'), 'utf8');
  assert.equal((giText.match(/\.studiolite\//g) || []).length, 1);
  console.log('[OK]   ensureStudioliteGitignore idempotent');

  // 3. TaskBoard round-trip
  const sampleBoard = {
    columns: [
      { id: 'c1', name: 'Todo', items: [{ id: '1', title: 'Add footsteps SFX' }] },
      { id: 'c2', name: 'Done', items: [{ id: '2', title: 'Setup project' }] },
    ],
  };
  const boardMd = serializeTaskBoard(sampleBoard);
  assert.match(boardMd, /- \[ \] Add footsteps SFX/);
  assert.match(boardMd, /- \[x\] Setup project/);
  const parsedBoard = parseTaskBoard(boardMd);
  assert.equal(parsedBoard.columns.length, 2);
  assert.equal(parsedBoard.columns[0].items[0].title, 'Add footsteps SFX');
  assert.equal(parsedBoard.columns[1].items[0].title, 'Setup project');
  console.log('[OK]   TaskBoard serialize/parse round-trip');

  // 4. Ideas round-trip
  const sampleIdeas = [
    { id: 'i1', category: 'Mechanic', title: 'Lantern Flicker', date: '2026-12-20', body: 'Warns of hazards.' },
  ];
  const parsedIdeas = parseIdeas(serializeIdeas(sampleIdeas));
  assert.equal(parsedIdeas.length, 1);
  assert.equal(parsedIdeas[0].title, 'Lantern Flicker');
  console.log('[OK]   Ideas serialize/parse round-trip');

  // 5. Balance & Dialogue atomic JSON round-trip
  await writeBalanceData(dir, {
    tables: [{ id: 't1', name: 'Enemies', columns: ['Name', 'HP'], rows: [{ Name: 'Rat', HP: '40' }] }],
  });
  const bal = await readBalanceData(dir);
  assert.equal(bal.tables[0].rows[0].HP, '40');

  await writeDialogueData(dir, {
    graphs: [{ id: 'g1', name: 'Intro', startNodeId: 'n1', nodes: [] }],
  });
  const dlg = await readDialogueData(dir);
  assert.equal(dlg.graphs[0].name, 'Intro');
  console.log('[OK]   BALANCE.json & DIALOGUE.json round-trip');

  // 6. Snapshots (existing edit + brand-new file delete)
  await fs.writeFile(path.join(dir, 'GDD.md'), 'ORIGINAL', 'utf8');
  const s1 = await createSnapshot(dir, 'GDD.md', 'EDITED', 'Test Edit');
  await writeProjectFile(dir, 'GDD.md', 'EDITED');
  assert.equal(await fs.readFile(path.join(dir, 'GDD.md'), 'utf8'), 'EDITED');
  const s2 = await createSnapshot(dir, 'NEW_FILE.md', 'FRESH', 'Test New');
  await writeProjectFile(dir, 'NEW_FILE.md', 'FRESH');
  assert.equal((await listSnapshots(dir)).length, 2);
  const r1 = await restoreSnapshot(dir, s1.id);
  assert.equal(r1.deleted, false);
  assert.equal(await fs.readFile(path.join(dir, 'GDD.md'), 'utf8'), 'ORIGINAL');
  const r2 = await restoreSnapshot(dir, s2.id);
  assert.equal(r2.deleted, true);
  await assert.rejects(fs.access(path.join(dir, 'NEW_FILE.md')));
  console.log('[OK]   AI Snapshot create/list/restore (edit & new file)');

  // 7. Asset Trash bin (soft-delete, restore with category, permanent delete)
  const artDir = path.join(dir, 'assets', 'concept-art');
  await fs.mkdir(artDir, { recursive: true });
  await fs.writeFile(path.join(artDir, 'boss.webp'), 'WEBP_BYTES', 'utf8');
  const t1 = await trashAsset(dir, 'assets/concept-art/boss.webp', 'Monsters');
  await assert.rejects(fs.access(path.join(artDir, 'boss.webp')));
  assert.equal((await listTrashedAssets(dir)).length, 1);
  const tr = await restoreTrashedAsset(dir, t1.id);
  assert.equal(tr.category, 'Monsters');
  assert.equal(await fs.readFile(path.join(artDir, 'boss.webp'), 'utf8'), 'WEBP_BYTES');
  const t2 = await trashAsset(dir, 'assets/concept-art/boss.webp', 'Monsters');
  await deleteTrashedAssetPermanently(dir, t2.id);
  assert.equal((await listTrashedAssets(dir)).length, 0);
  console.log('[OK]   Asset Trash soft-delete/restore/permanent-delete');

  // 8. Design-to-Production Traceability across GDD, Tasks, Ideas, Balance
  await writeProjectFile(dir, 'GDD.md', '# GDD\n\n## Lighting\nThe #lantern attracts enemies near [[Flood Gate]].\n');
  await writeProjectFile(dir, 'TASK_BOARD.md', '# Task Board\n\n## Todo\n- [ ] Tune #lantern radius\n\n## Done\n- [x] Model #lantern mesh\n');
  await writeProjectFile(dir, 'IDEAS.md', '# Idea Vault\n\n## [Mechanic] Oil Refill\n> 2026-12-20\nRefill #lantern oil in safehouse.\n');
  const trace = await buildProjectTraceability(dir);
  const lantern = trace.concepts.find((c) => c.id === 'lantern');
  assert.ok(lantern, 'Traceability detects #lantern');
  assert.equal(lantern.gdd.length, 1);
  assert.equal(lantern.ideas.length, 1);
  assert.equal(lantern.tasks.open.length, 1);
  assert.equal(lantern.tasks.done.length, 1);
  assert.equal(lantern.moduleCount, 3);
  assert.ok(trace.concepts.some((c) => c.id === 'flood-gate'), 'Traceability detects [[Flood Gate]] wikilink');
  console.log('[OK]   Design-to-Production Traceability cross-module index');

  console.log('\nAll core safety regression tests passed.');
} finally {
  await fs.rm(dir, { recursive: true, force: true });
}
