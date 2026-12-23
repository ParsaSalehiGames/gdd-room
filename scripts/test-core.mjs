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
  readProjectFile,
  buildProjectTraceability,
  runProjectDoctor,
  writeProjectMeta,
  writePlaytestData,
  getGitSummary,
  runGit,
} from '../server/project.mjs';
import {
  saveAiConversation,
  listAiConversations,
  getAiConversation,
  updateAiConversation,
  deleteAiConversation,
  validateAiChatPayload,
  validateAiConversationPayload,
} from '../server/ai.mjs';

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

  // 9. Rapid consecutive Balance Sheet writes (no corruption / latest write preserved)
  for (let i = 1; i <= 15; i += 1) {
    await writeBalanceData(dir, {
      tables: [
        {
          id: 't1',
          name: 'Weapons',
          columns: ['ID', 'Name', 'Damage', 'CritChance'],
          rows: [
            { ID: 'W1', Name: 'Blade', Damage: String(10 + i), CritChance: '25%' },
          ],
        },
      ],
    });
  }
  const latestBal = await readBalanceData(dir);
  assert.equal(latestBal.tables[0].rows[0].Damage, '25');
  console.log('[OK]   Rapid consecutive Balance Sheet writes preserve latest data cleanly');

  // 10. External modification / revision conflict detection on GDD
  const gddRead = await readProjectFile(dir, 'GDD.md');
  await writeProjectFile(dir, 'GDD.md', '# GDD\n\nExternal disk edit\n');
  await assert.rejects(
    () => writeProjectFile(dir, 'GDD.md', '# GDD\n\nStale local edit\n', { baseRevision: gddRead.revision }),
    (err) => err.code === 'CONFLICT' && err.status === 409 && err.currentContent.includes('External disk edit')
  );
  console.log('[OK]   External modification & revision conflict returns 409 with disk content');

  // 11. AI Conversations persistence & user-scope isolation
  const convA = await saveAiConversation(dir, 'user-alice', {
    provider: 'gemini',
    model: 'gemini-3.5-flash-lite',
    roleId: 'designer',
    messages: [{ id: 'm1', role: 'user', content: 'Design a stealth lantern mechanic' }],
  });
  const convB = await saveAiConversation(dir, 'user-bob', {
    provider: 'openai',
    model: 'gpt-4o-mini',
    roleId: 'reviewer',
    messages: [{ id: 'm2', role: 'user', content: 'Review my combat script' }],
  });
  const listA = await listAiConversations(dir, 'user-alice');
  const listB = await listAiConversations(dir, 'user-bob');
  assert.equal(listA.length, 1);
  assert.equal(listA[0].id, convA.id);
  assert.equal(listB.length, 1);
  assert.equal(listB[0].id, convB.id);
  await assert.rejects(() => getAiConversation(dir, 'user-bob', convA.id));
  const renamedA = await updateAiConversation(dir, 'user-alice', convA.id, { title: 'Lantern Spec Thread' });
  assert.equal(renamedA.title, 'Lantern Spec Thread');
  const delA = await deleteAiConversation(dir, 'user-alice', convA.id);
  assert.equal(delA.deleted, true);
  assert.equal((await listAiConversations(dir, 'user-alice')).length, 0);
  console.log('[OK]   AI conversation persistence CRUD & per-user isolation');

  // 11b. AI conversation storage limits & validation (rejects invalid without partial writes)
  assert.equal(validateAiConversationPayload({ title: 'a'.repeat(101) })?.status, 400);
  assert.equal(validateAiConversationPayload({ title: '   ' }, { isUpdate: true })?.status, 400);
  assert.equal(
    validateAiConversationPayload({ contextPaths: new Array(21).fill('GDD.md') })?.status,
    400
  );
  assert.equal(
    validateAiConversationPayload({ contextPaths: ['a'.repeat(301)] })?.status,
    400
  );
  assert.equal(
    validateAiConversationPayload({
      messages: [{ role: 'user', content: 'x'.repeat(32001) }],
    })?.status,
    400
  );
  // Oversized total JSON payload (>512KB) rejected with 413 without writing file
  const bigMessages = Array.from({ length: 20 }, (_, i) => ({
    id: `m-${i}`,
    role: i % 2 === 0 ? 'user' : 'assistant',
    content: 'z'.repeat(30000),
  }));
  await assert.rejects(
    () =>
      saveAiConversation(dir, 'user-alice', {
        provider: 'gemini',
        model: 'gemini-3.5-flash-lite',
        messages: bigMessages,
      }),
    (err) => err.status === 413
  );
  assert.equal((await listAiConversations(dir, 'user-alice')).length, 0, 'Oversized conversation must not partially write');
  console.log('[OK]   AI conversation storage limits reject oversized/invalid payloads without partial writes');

  // 12. AI payload validation rules
  assert.ok(validateAiChatPayload({ provider: 'invalid', messages: [{ role: 'user', content: 'hi' }] }));
  assert.ok(validateAiChatPayload({ provider: 'gemini', messages: [] }));
  assert.ok(validateAiChatPayload({ provider: 'gemini', messages: [{ role: 'system', content: 'hack' }] }));
  assert.ok(
    validateAiChatPayload({
      provider: 'gemini',
      messages: [{ role: 'user', content: 'x'.repeat(33000) }],
    })
  );
  assert.equal(
    validateAiChatPayload({
      provider: 'gemini',
      model: 'gemini-3.5-flash-lite',
      messages: [{ role: 'user', content: 'hello' }],
      contextPaths: ['GDD.md'],
    }),
    null
  );
  console.log('[OK]   AI payload validation rejects malformed/oversized inputs');

  // 13. Project Doctor real diagnostics (TBDs, overdue sprint, broken asset, dialogue, balance, bugs)
  await writeProjectFile(
    dir,
    'GDD.md',
    '# My Game\n\n## Core Gameplay Loop\nExplore and survive. TODO: add boss.\n\n## Mechanics\nTBD movement.\n'
  );
  await writeProjectMeta(dir, {
    coverImage: 'assets/concept-art/missing-cover.png',
    sprint: { name: 'Sprint 1', goal: 'Greybox', startDate: '2025-01-01', endDate: '2025-01-15' },
  });
  await writeDialogueData(dir, {
    graphs: [
      {
        id: 'g1',
        name: 'Broken Graph',
        startNodeId: 'n1',
        nodes: [
          { id: 'n1', speaker: 'NPC', text: 'Hello', x: 0, y: 0, tag: '', choices: [{ id: 'c1', label: 'Go', nextNodeId: 'missing-node', condition: '' }] },
          { id: 'n-orphan', speaker: 'Ghost', text: '', x: 100, y: 100, tag: '', choices: [] },
        ],
      },
    ],
  });
  await writeBalanceData(dir, {
    tables: [
      {
        id: 't-bad',
        name: 'Enemies',
        columns: ['ID', 'HP', 'DropRate'],
        rows: [
          { ID: 'E1', HP: '-50', DropRate: '150%' },
          { ID: 'E1', HP: '20', DropRate: '10%' },
        ],
      },
    ],
  });
  await writePlaytestData(dir, {
    totalSeconds: 120,
    builds: [],
    bugs: [{ id: 'b1', title: 'Crash on load', severity: 'Critical', status: 'Open', build: '0.1', notes: '', image: '', date: '2026-01-01' }],
    checklist: [],
  });
  const doctor = await runProjectDoctor(dir);
  assert.ok(doctor.summary.tbdCount >= 2, 'Doctor detects TBD/TODO items');
  assert.equal(doctor.summary.brokenAssetCount, 1, 'Doctor detects broken asset reference');
  assert.ok(doctor.summary.dialogueIssueCount >= 2, 'Doctor detects dialogue broken link & orphan/empty');
  assert.ok(doctor.summary.balanceWarningCount >= 3, 'Doctor detects negative HP, >100% rate, duplicate ID');
  assert.equal(doctor.summary.openBugCount, 1, 'Doctor detects open critical bug');
  assert.ok(doctor.findings.some((f) => f.id === 'sprint-status' && f.status === 'fail'), 'Doctor detects overdue sprint');
  console.log('[OK]   Project Doctor detects GDD TBDs, overdue sprint, broken assets, dialogue, balance, and bugs');

  // 14. Git operations regression
  const gitInitRes = await runGit(dir, ['init']);
  assert.equal(gitInitRes.ok, true);
  const gitSummary = await getGitSummary(dir);
  assert.equal(gitSummary.isRepo, true);
  assert.ok(gitSummary.dirtyCount > 0);
  console.log('[OK]   Git init and summary regression');

  console.log('\nAll core safety regression tests passed.');
} finally {
  await fs.rm(dir, { recursive: true, force: true });
}
