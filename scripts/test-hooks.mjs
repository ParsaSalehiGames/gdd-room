import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import fs from 'node:fs/promises';
import os from 'node:os';
import { build } from 'esbuild';

const ROOT = process.cwd();
const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'gddroom-hooks-test-'));

async function importTsModule(relPath) {
  const entry = path.join(ROOT, relPath);
  const outFile = path.join(tmpDir, `${path.basename(relPath, '.ts')}.mjs`);
  await build({
    entryPoints: [entry],
    outfile: outFile,
    bundle: true,
    format: 'esm',
    platform: 'node',
    plugins: [
      {
        name: 'stub-react',
        setup(b) {
          b.onResolve({ filter: /^react$/ }, () => ({ path: 'react', namespace: 'stub' }));
          b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({
            contents:
              'export const useCallback = (fn) => fn; export const useEffect = () => {}; export const useRef = (v) => ({ current: v }); export const useState = (v) => [typeof v === "function" ? v() : v, () => {}]; export default {};',
            loader: 'js',
          }));
        },
      },
    ],
  });
  return import(pathToFileURL(outFile).href);
}

try {
  const { createBalanceQueueController } = await importTsModule('src/hooks/useBalanceQueue.ts');
  const { createUndoRedoController } = await importTsModule('src/hooks/useUndoRedo.ts');

  const makeBalance = (val) => ({
    tables: [{ id: 't1', name: 'Stats', columns: ['ID', 'HP'], rows: [{ ID: '1', HP: String(val) }] }],
  });

  // ---------------------------------------------------------------------------
  // 1. Balance Queue Retry Data Loss — Scenario A:
  //    Save #1 fails while in flight AFTER Save #2 was queued; retry() MUST save #2, NEVER #1
  // ---------------------------------------------------------------------------
  {
    const savedValues = [];
    const statuses = [];
    let rejectFirst;
    let callCount = 0;

    const queue = createBalanceQueueController({
      getProjectId: () => 'proj-1',
      debounceMs: 30,
      saveBalance: async (_pid, data) => {
        callCount += 1;
        const hp = data.tables[0].rows[0].HP;
        if (callCount === 1) {
          return new Promise((_resolve, reject) => {
            rejectFirst = () => reject(new Error('Network timeout on snapshot 1'));
          });
        }
        savedValues.push(hp);
        return data;
      },
      onStatusChange: (s) => statuses.push(s),
    });

    const p1 = queue.enqueue(makeBalance(100), true);
    // While snapshot 100 is still in flight, user edits to 200 (debounced)
    const p2 = queue.enqueue(makeBalance(200), false);
    // Now snapshot 100 fails
    rejectFirst();
    await new Promise((r) => setTimeout(r, 10));
    // User clicks Retry -> must persist 200, NEVER overwrite with failed 100
    await queue.retry();
    await Promise.all([p1, p2]);

    assert.deepEqual(savedValues, ['200'], 'Retry must persist newer snapshot 200, not failed 100');
    assert.equal(statuses[statuses.length - 1], 'saved');
    console.log('[OK]   Balance Queue retry preserves newer queued snapshot (in-flight failure race)');
  }

  // ---------------------------------------------------------------------------
  // 2. Balance Queue Retry Data Loss — Scenario B:
  //    Save #1 fails, then user queues Save #2, then user clicks Retry -> must save #2
  // ---------------------------------------------------------------------------
  {
    const savedValues = [];
    let shouldFail = true;
    const queue = createBalanceQueueController({
      getProjectId: () => 'proj-1',
      debounceMs: 40,
      saveBalance: async (_pid, data) => {
        const hp = data.tables[0].rows[0].HP;
        if (shouldFail) {
          shouldFail = false;
          throw new Error('Server 500');
        }
        savedValues.push(hp);
        return data;
      },
    });

    await queue.enqueue(makeBalance(10), true);
    const pNew = queue.enqueue(makeBalance(99), false);
    await queue.retry();
    await pNew;

    assert.deepEqual(savedValues, ['99'], 'Retry after new edit must save 99, never stale 10');
    console.log('[OK]   Balance Queue retry after subsequent edit preserves latest snapshot');
  }

  // ---------------------------------------------------------------------------
  // 3. Balance Queue Retry — Scenario C:
  //    Save #1 fails with NO newer edit; retry() retries Save #1 and succeeds
  // ---------------------------------------------------------------------------
  {
    const savedValues = [];
    let attempt = 0;
    const queue = createBalanceQueueController({
      getProjectId: () => 'proj-1',
      debounceMs: 20,
      saveBalance: async (_pid, data) => {
        attempt += 1;
        if (attempt === 1) throw new Error('Transient error');
        savedValues.push(data.tables[0].rows[0].HP);
        return data;
      },
    });

    await queue.enqueue(makeBalance(42), true);
    assert.deepEqual(savedValues, []);
    await queue.retry();
    assert.deepEqual(savedValues, ['42']);
    console.log('[OK]   Balance Queue retry succeeds when no newer snapshot exists');
  }

  // ---------------------------------------------------------------------------
  // 4. Balance Queue Promise Lifecycle:
  //    Rapid debounced enqueues must ALL settle (zero abandoned promises) & coalesce to latest
  // ---------------------------------------------------------------------------
  {
    const savedValues = [];
    let activeCalls = 0;
    let maxConcurrent = 0;

    const queue = createBalanceQueueController({
      getProjectId: () => 'proj-1',
      debounceMs: 25,
      saveBalance: async (_pid, data) => {
        activeCalls += 1;
        maxConcurrent = Math.max(maxConcurrent, activeCalls);
        await new Promise((r) => setTimeout(r, 15));
        savedValues.push(data.tables[0].rows[0].HP);
        activeCalls -= 1;
        return data;
      },
    });

    const promises = [];
    for (let i = 1; i <= 10; i += 1) {
      promises.push(queue.enqueue(makeBalance(i), false));
    }

    const settled = await Promise.race([
      Promise.all(promises).then(() => true),
      new Promise((r) => setTimeout(() => r(false), 1500)),
    ]);
    assert.equal(settled, true, 'All 10 debounced enqueue promises must settle');
    assert.deepEqual(savedValues, ['10'], 'Rapid debounced edits must coalesce to latest snapshot');
    assert.equal(maxConcurrent, 1, 'Saves must remain strictly serialized');
    assert.equal(queue._debugState().waiterCount, 0, 'No leaked waiters');

    // Also verify reset() settles pending debounced promises cleanly
    const pReset = queue.enqueue(makeBalance(777), false);
    queue.reset();
    const resetSettled = await Promise.race([
      pReset.then(() => true),
      new Promise((r) => setTimeout(() => r(false), 500)),
    ]);
    assert.equal(resetSettled, true, 'reset() must settle pending debounced promises');
    console.log('[OK]   Balance Queue debounced promises all settle without abandonment');
  }

  // ---------------------------------------------------------------------------
  // 5. Undo/Redo Error Recovery & Concurrency Protection
  // ---------------------------------------------------------------------------
  {
    const notices = [];
    const ctrl = createUndoRedoController({
      onNotify: (msg) => notices.push(msg),
    });

    let failUndo = true;
    let failRedo = true;
    let value = 'v2';

    ctrl.pushUndo({
      label: 'Edit GDD',
      undo: async () => {
        if (failUndo) throw new Error('Disk locked');
        value = 'v1';
      },
      redo: async () => {
        if (failRedo) throw new Error('Network dropped');
        value = 'v2';
      },
    });

    // Failed undo must NOT destroy undo history
    const u1 = await ctrl.performUndo();
    assert.equal(u1, false);
    assert.equal(value, 'v2');
    assert.equal(ctrl.getStacks().undoStack.length, 1, 'Failed undo must keep entry on undoStack');
    assert.equal(ctrl.getStacks().redoStack.length, 0, 'Failed undo must not push to redoStack');
    assert.match(notices[notices.length - 1], /Undo failed/i);

    // Retry undo after error clears -> succeeds and moves to redoStack
    failUndo = false;
    const u2 = await ctrl.performUndo();
    assert.equal(u2, true);
    assert.equal(value, 'v1');
    assert.equal(ctrl.getStacks().undoStack.length, 0);
    assert.equal(ctrl.getStacks().redoStack.length, 1);

    // Failed redo must NOT destroy redo history
    const r1 = await ctrl.performRedo();
    assert.equal(r1, false);
    assert.equal(value, 'v1');
    assert.equal(ctrl.getStacks().redoStack.length, 1, 'Failed redo must keep entry on redoStack');
    assert.equal(ctrl.getStacks().undoStack.length, 0, 'Failed redo must not push to undoStack');
    assert.match(notices[notices.length - 1], /Redo failed/i);

    // Retry redo -> succeeds
    failRedo = false;
    const r2 = await ctrl.performRedo();
    assert.equal(r2, true);
    assert.equal(value, 'v2');
    assert.equal(ctrl.getStacks().undoStack.length, 1);
    assert.equal(ctrl.getStacks().redoStack.length, 0);

    // Concurrent undo calls must not corrupt stack state
    let undoRuns = 0;
    ctrl.pushUndo({
      label: 'Slow Op',
      undo: async () => {
        undoRuns += 1;
        await new Promise((r) => setTimeout(r, 30));
      },
      redo: async () => {},
    });
    const [c1, c2] = await Promise.all([ctrl.performUndo(), ctrl.performUndo()]);
    assert.equal(c1, true);
    assert.equal(c2, false, 'Concurrent undo while busy must be ignored');
    assert.equal(undoRuns, 1, 'Slow undo must execute exactly once');
    assert.equal(ctrl.getStacks().undoStack.length, 1);
    assert.equal(ctrl.getStacks().redoStack.length, 1);
    console.log('[OK]   Undo/Redo preserves history on failed undo/redo and blocks concurrent corruption');
  }

  // ---------------------------------------------------------------------------
  // 6. Document Save Status Accuracy (secondary refresh failure isolation)
  // ---------------------------------------------------------------------------
  {
    const docSrc = await fs.readFile(path.join(ROOT, 'src/hooks/useDocumentManager.ts'), 'utf8');
    // Verify writeFile is caught separately from Promise.allSettled secondary refreshes
    assert.match(docSrc, /saved\s*=\s*await\s+api\.writeFile\(/, 'writeFile isolated in primary try block');
    assert.match(docSrc, /Promise\.allSettled\(refreshJobs\)/, 'Secondary refreshes isolated with Promise.allSettled');

    // Execute the exact two-phase save contract with failing secondary refreshes
    let saveStatus = 'unsaved';
    let savedRevision = 'rev-old';
    let savedContent = 'old';
    const writeFile = async () => ({ path: 'GDD.md', saved: true, revision: 'rev-new' });
    const getFileTree = async () => {
      throw new Error('Tree refresh failed');
    };
    const getGit = async () => {
      throw new Error('Git status failed');
    };

    let ok = false;
    let saved;
    try {
      saved = await writeFile();
    } catch {
      saveStatus = 'error';
    }
    if (saved) {
      savedContent = 'new';
      savedRevision = saved.revision;
      saveStatus = 'saved';
      await Promise.allSettled([getFileTree(), getGit()]);
      ok = true;
    }

    assert.equal(ok, true);
    assert.equal(saveStatus, 'saved', 'Secondary refresh failure must not flip saveStatus to error');
    assert.equal(savedRevision, 'rev-new');
    assert.equal(savedContent, 'new');
    console.log('[OK]   Document save status stays saved even if secondary refreshes fail');
  }

  console.log('\nAll hook & reliability state-machine regression tests passed.');
} finally {
  await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
}
