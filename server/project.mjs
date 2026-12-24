import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { DATA_DIR } from './env.mjs';

const execFileAsync = promisify(execFile);
const PROJECTS_FILE = path.join(DATA_DIR, 'studio.projects.json');

let registryLock = Promise.resolve();
function withRegistryLock(fn) {
  const next = registryLock.then(fn, fn);
  registryLock = next.catch(() => {});
  return next;
}

export const VPS_MODE = process.env.VPS_MODE === 'true';
export const WORKSPACES_ROOT = process.env.WORKSPACES_ROOT
  ? path.resolve(process.env.WORKSPACES_ROOT)
  : '';

function slugifyFolderName(str) {
  return (
    String(str || 'project')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48) || `project-${Date.now()}`
  );
}

function resolveWorkspaceTarget(rawFolderPath, fallbackName) {
  const trimmed = String(rawFolderPath || '').trim();
  if (WORKSPACES_ROOT) {
    const target = trimmed || slugifyFolderName(fallbackName);
    return resolveSafePath(WORKSPACES_ROOT, target);
  }
  if (!trimmed) {
    throw new Error('Folder path is required');
  }
  return path.resolve(trimmed);
}

export function getUserProjectRole(project, user, vpsMode = VPS_MODE) {
  if (!project) return 'none';
  if (!vpsMode) return 'owner';
  if (!user) return 'none';
  if (user.role === 'admin') return 'owner';
  if (!project.ownerId) return 'owner'; // legacy local projects
  if (project.ownerId === user.id) return 'owner';
  if (Array.isArray(project.members)) {
    const member = project.members.find((m) => m.userId === user.id);
    if (member) {
      return ['owner', 'editor', 'viewer'].includes(member.role) ? member.role : 'editor';
    }
  }
  if (project.visibility === 'team') return 'editor';
  return 'none';
}

export function canUserAccessProject(project, user, vpsMode = VPS_MODE) {
  return getUserProjectRole(project, user, vpsMode) !== 'none';
}

export function canUserWriteProject(project, user, vpsMode = VPS_MODE) {
  const role = getUserProjectRole(project, user, vpsMode);
  return role === 'owner' || role === 'editor';
}

export function canUserManageProject(project, user, vpsMode = VPS_MODE) {
  return getUserProjectRole(project, user, vpsMode) === 'owner';
}

const IGNORED_DIRS = new Set([
  'node_modules',
  '.git',
  '.godot',
  '.import',
  '.claude',
  '.agents',
  '.agent',
  '.cursor',
  '.gemini',
  '.windsurf',
  '.codex',
  'Library',
  'Temp',
  'Obj',
  'Logs',
  'Binaries',
  'Intermediate',
  'Saved',
  'DerivedDataCache',
  'dist',
  'build',
  '.next',
  '.vscode',
  '.idea',
  '.studiolite',
]);

async function pathExists(p) {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

export function resolveSafePath(rootPath, relPath) {
  const normalizedRoot = path.resolve(rootPath);
  const resolved = path.resolve(normalizedRoot, relPath);
  const rootWithSep = normalizedRoot.endsWith(path.sep) ? normalizedRoot : normalizedRoot + path.sep;
  if (resolved !== normalizedRoot && !resolved.startsWith(rootWithSep)) {
    throw new Error('Path escapes project directory');
  }

  // Symlink escape protection: verify the real filesystem target stays inside realRoot
  if (fsSync.existsSync(normalizedRoot)) {
    const realRoot = fsSync.realpathSync(normalizedRoot);
    const realRootWithSep = realRoot.endsWith(path.sep) ? realRoot : realRoot + path.sep;

    // Walk up from resolved to find the deepest existing entry (including dangling symlinks via lstatSync)
    let probe = resolved;
    while (probe !== normalizedRoot) {
      let lstat = null;
      try {
        lstat = fsSync.lstatSync(probe);
      } catch {
        // does not exist yet; check parent
      }
      if (lstat) {
        if (lstat.isSymbolicLink()) {
          let realTarget;
          try {
            realTarget = fsSync.realpathSync(probe);
          } catch {
            throw new Error('Dangling symlink is not allowed inside project directory');
          }
          if (realTarget !== realRoot && !realTarget.startsWith(realRootWithSep)) {
            throw new Error('Path escapes project directory via symlink');
          }
        } else {
          const realProbe = fsSync.realpathSync(probe);
          if (realProbe !== realRoot && !realProbe.startsWith(realRootWithSep)) {
            throw new Error('Path escapes project directory via symlink');
          }
        }
        break;
      }
      const parent = path.dirname(probe);
      if (parent === probe) break;
      probe = parent;
    }
  }

  return resolved;
}

async function readProjectsRegistry() {
  try {
    const raw = await fs.readFile(PROJECTS_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export async function atomicWriteFile(filePath, content, encoding = 'utf8') {
  const dir = path.dirname(filePath);
  await fs.mkdir(dir, { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  await fs.writeFile(tmpPath, content, encoding);
  try {
    await fs.rename(tmpPath, filePath);
  } catch (err) {
    // Windows fallback if destination is briefly locked or on different mount
    if (err.code === 'EPERM' || err.code === 'EACCES' || err.code === 'EBUSY') {
      await fs.copyFile(tmpPath, filePath);
      await fs.unlink(tmpPath).catch(() => {});
    } else {
      await fs.unlink(tmpPath).catch(() => {});
      throw err;
    }
  }
}

export async function ensureStudioliteGitignore(rootPath) {
  try {
    const giPath = path.join(rootPath, '.gitignore');
    let content = '';
    let exists = false;
    try {
      content = await fs.readFile(giPath, 'utf8');
      exists = true;
    } catch (err) {
      if (err.code !== 'ENOENT') return false;
    }
    const hasGit = exists || (await pathExists(path.join(rootPath, '.git')));
    if (!hasGit) return false;
    if (/^\s*\.studiolite\/?\s*$/m.test(content)) return false;
    const sep = content.length > 0 && !content.endsWith('\n') ? '\n' : '';
    await atomicWriteFile(giPath, `${content}${sep}.studiolite/\n`, 'utf8');
    return true;
  } catch {
    return false;
  }
}

async function writeProjectsRegistry(list) {
  await atomicWriteFile(PROJECTS_FILE, JSON.stringify(list, null, 2) + '\n', 'utf8');
}

export async function detectEngine(rootPath) {
  if (await pathExists(path.join(rootPath, 'project.godot'))) return 'Godot';
  if (await pathExists(path.join(rootPath, 'ProjectSettings', 'ProjectVersion.txt'))) return 'Unity';
  try {
    const entries = await fs.readdir(rootPath);
    if (entries.some((e) => e.endsWith('.uproject'))) return 'Unreal';
    if (entries.includes('package.json')) return 'Web/JS';
  } catch {
    // ignore
  }
  return 'Game/Design';
}

export async function runGit(rootPath, args) {
  try {
    const { stdout, stderr } = await execFileAsync('git', args, {
      cwd: rootPath,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
      windowsHide: true,
      timeout: 30000,
    });
    return { ok: true, stdout: stdout.trim(), stderr: stderr.trim() };
  } catch (err) {
    return {
      ok: false,
      stdout: (err.stdout || '').trim(),
      stderr: (err.stderr || err.message || 'Git command failed').trim(),
    };
  }
}

export async function getGitSummary(rootPath) {
  const inside = await runGit(rootPath, ['rev-parse', '--is-inside-work-tree']);
  if (!inside.ok || inside.stdout !== 'true') {
    return {
      isRepo: false,
      branch: '',
      remote: '',
      dirtyCount: 0,
      ahead: 0,
      behind: 0,
      changes: [],
      branches: [],
    };
  }

  const [branchRes, remoteRes, statusRes, branchesRes] = await Promise.all([
    runGit(rootPath, ['rev-parse', '--abbrev-ref', 'HEAD']),
    runGit(rootPath, ['remote', 'get-url', 'origin']),
    runGit(rootPath, ['status', '--porcelain=v1', '-b']),
    runGit(rootPath, ['branch', '--format=%(refname:short)']),
  ]);

  const lines = statusRes.ok && statusRes.stdout ? statusRes.stdout.split(/\r?\n/) : [];
  const header = lines[0] || '';
  let ahead = 0;
  let behind = 0;
  const aheadMatch = header.match(/ahead (\d+)/);
  const behindMatch = header.match(/behind (\d+)/);
  if (aheadMatch) ahead = Number(aheadMatch[1]);
  if (behindMatch) behind = Number(behindMatch[1]);

  const changes = lines
    .slice(1)
    .filter(Boolean)
    .map((line) => ({
      status: line.slice(0, 2).trim() || 'M',
      file: line.slice(3).trim(),
    }));

  return {
    isRepo: true,
    branch: branchRes.ok ? branchRes.stdout : 'main',
    remote: remoteRes.ok ? remoteRes.stdout : '',
    dirtyCount: changes.length,
    ahead,
    behind,
    changes,
    branches: branchesRes.ok && branchesRes.stdout ? branchesRes.stdout.split(/\r?\n/).filter(Boolean) : [],
  };
}

export function parseTaskBoard(markdown) {
  const columns = [];
  if (markdown && markdown.trim()) {
    let current = null;
    for (const rawLine of markdown.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (/^##\s+/.test(line)) {
        const name = line.replace(/^##\s+/, '').trim();
        current = {
          id: crypto.randomBytes(4).toString('hex'),
          name,
          items: [],
        };
        columns.push(current);
        continue;
      }
      const taskMatch = line.match(/^-\s*\[([ xX])\]\s+(.+)$/);
      if (taskMatch) {
        if (!current) {
          current = { id: crypto.randomBytes(4).toString('hex'), name: 'Todo', items: [] };
          columns.push(current);
        }
        current.items.push({
          id: crypto.randomBytes(4).toString('hex'),
          title: taskMatch[2].trim(),
        });
      }
    }
  }

  if (columns.length === 0) {
    return {
      columns: [
        { id: 'col-todo', name: 'Todo', items: [] },
        { id: 'col-progress', name: 'In Progress', items: [] },
        { id: 'col-done', name: 'Done', items: [] },
      ],
    };
  }
  return { columns };
}

export function serializeTaskBoard(board) {
  const cols = Array.isArray(board?.columns) ? board.columns : [];
  const lines = ['# Task Board', ''];
  for (const col of cols) {
    const isDone = /done|complete|finished/i.test(col.name || '');
    lines.push(`## ${(col.name || 'Column').trim()}`);
    for (const item of col.items || []) {
      if (item.title && item.title.trim()) {
        lines.push(`- [${isDone ? 'x' : ' '}] ${item.title.trim()}`);
      }
    }
    lines.push('');
  }
  return lines.join('\n');
}

const DEFAULT_SPRINT = {
  name: '',
  goal: '',
  startDate: '',
  endDate: '',
};

const DEFAULT_META = {
  ideaCategories: ['Mechanic', 'Story', 'Art', 'Audio', 'Level'],
  artCategories: ['Characters', 'Environments', 'Props', 'UI'],
  sfxCategories: ['Footsteps', 'Monster', 'Foley', 'Impact', 'UI', 'Ambience'],
  coverImage: '',
  icon: '',
  ideaImages: {},
  taskImages: {},
  taskAssignees: {},
  sprint: DEFAULT_SPRINT,
  assetCategories: {},
  sfxTags: {},
};

export async function readProjectMeta(rootPath) {
  try {
    const raw = await fs.readFile(path.join(rootPath, 'studio.meta.json'), 'utf8');
    const parsed = JSON.parse(raw);
    return {
      ideaCategories:
        Array.isArray(parsed.ideaCategories) && parsed.ideaCategories.length > 0
          ? parsed.ideaCategories
          : DEFAULT_META.ideaCategories,
      artCategories:
        Array.isArray(parsed.artCategories) && parsed.artCategories.length > 0
          ? parsed.artCategories
          : DEFAULT_META.artCategories,
      sfxCategories:
        Array.isArray(parsed.sfxCategories) && parsed.sfxCategories.length > 0
          ? parsed.sfxCategories
          : DEFAULT_META.sfxCategories,
      coverImage: typeof parsed.coverImage === 'string' ? parsed.coverImage : '',
      icon: typeof parsed.icon === 'string' ? parsed.icon : '',
      ideaImages: parsed.ideaImages && typeof parsed.ideaImages === 'object' ? parsed.ideaImages : {},
      taskImages: parsed.taskImages && typeof parsed.taskImages === 'object' ? parsed.taskImages : {},
      taskAssignees:
        parsed.taskAssignees && typeof parsed.taskAssignees === 'object' ? parsed.taskAssignees : {},
      sprint:
        parsed.sprint && typeof parsed.sprint === 'object'
          ? {
              name: typeof parsed.sprint.name === 'string' ? parsed.sprint.name : '',
              goal: typeof parsed.sprint.goal === 'string' ? parsed.sprint.goal : '',
              startDate: typeof parsed.sprint.startDate === 'string' ? parsed.sprint.startDate : '',
              endDate: typeof parsed.sprint.endDate === 'string' ? parsed.sprint.endDate : '',
            }
          : { ...DEFAULT_SPRINT },
      assetCategories:
        parsed.assetCategories && typeof parsed.assetCategories === 'object'
          ? parsed.assetCategories
          : {},
      sfxTags: parsed.sfxTags && typeof parsed.sfxTags === 'object' ? parsed.sfxTags : {},
    };
  } catch {
    return {
      ...DEFAULT_META,
      ideaImages: {},
      taskImages: {},
      taskAssignees: {},
      sprint: { ...DEFAULT_SPRINT },
      assetCategories: {},
      sfxTags: {},
    };
  }
}

export async function writeProjectMeta(rootPath, updates) {
  const current = await readProjectMeta(rootPath);
  const next = {
    ideaCategories: Array.isArray(updates.ideaCategories)
      ? updates.ideaCategories.map((c) => String(c).trim()).filter(Boolean)
      : current.ideaCategories,
    artCategories: Array.isArray(updates.artCategories)
      ? updates.artCategories.map((c) => String(c).trim()).filter(Boolean)
      : current.artCategories,
    sfxCategories: Array.isArray(updates.sfxCategories)
      ? updates.sfxCategories.map((c) => String(c).trim()).filter(Boolean)
      : current.sfxCategories,
    coverImage: typeof updates.coverImage === 'string' ? updates.coverImage : current.coverImage,
    icon: typeof updates.icon === 'string' ? updates.icon : current.icon,
    ideaImages:
      updates.ideaImages && typeof updates.ideaImages === 'object'
        ? updates.ideaImages
        : current.ideaImages,
    taskImages:
      updates.taskImages && typeof updates.taskImages === 'object'
        ? updates.taskImages
        : current.taskImages,
    taskAssignees:
      updates.taskAssignees && typeof updates.taskAssignees === 'object'
        ? updates.taskAssignees
        : current.taskAssignees,
    sprint:
      updates.sprint && typeof updates.sprint === 'object'
        ? {
            name: typeof updates.sprint.name === 'string' ? updates.sprint.name : current.sprint.name,
            goal: typeof updates.sprint.goal === 'string' ? updates.sprint.goal : current.sprint.goal,
            startDate:
              typeof updates.sprint.startDate === 'string'
                ? updates.sprint.startDate
                : current.sprint.startDate,
            endDate:
              typeof updates.sprint.endDate === 'string'
                ? updates.sprint.endDate
                : current.sprint.endDate,
          }
        : current.sprint,
    assetCategories:
      updates.assetCategories && typeof updates.assetCategories === 'object'
        ? updates.assetCategories
        : current.assetCategories,
    sfxTags:
      updates.sfxTags && typeof updates.sfxTags === 'object'
        ? updates.sfxTags
        : current.sfxTags,
  };
  await atomicWriteFile(
    path.join(rootPath, 'studio.meta.json'),
    JSON.stringify(next, null, 2) + '\n',
    'utf8'
  );
  return next;
}

export function parseIdeas(markdown) {
  if (!markdown) return [];
  const ideas = [];
  const blocks = markdown.split(/\r?\n(?=##\s+)/);
  for (const block of blocks) {
    const lines = block.trim().split(/\r?\n/);
    const header = lines[0] || '';
    if (!header.startsWith('## ')) continue;
    const rawHeader = header.slice(3).trim();
    const catMatch = rawHeader.match(/^\[([^\]]+)\]\s*(.+)$/);
    const category = catMatch ? catMatch[1].trim() : 'General';
    const title = catMatch ? catMatch[2].trim() : rawHeader;

    let createdAt = '';
    const bodyLines = [];
    for (let i = 1; i < lines.length; i++) {
      const l = lines[i];
      if (!createdAt && l.trim().startsWith('> ')) {
        createdAt = l.trim().slice(2).trim();
      } else {
        bodyLines.push(l);
      }
    }

    ideas.push({
      id: crypto.randomBytes(4).toString('hex'),
      category,
      title,
      createdAt: createdAt || new Date().toISOString().slice(0, 10),
      notes: bodyLines.join('\n').trim(),
    });
  }
  return ideas;
}

export function serializeIdeas(ideas) {
  const sections = ['# Idea Vault', ''];
  for (const idea of ideas) {
    sections.push(`## [${idea.category || 'General'}] ${idea.title.trim()}`);
    sections.push(`> ${idea.createdAt || new Date().toISOString().slice(0, 10)}`);
    if (idea.notes && idea.notes.trim()) {
      sections.push(idea.notes.trim());
    }
    sections.push('');
  }
  return sections.join('\n');
}

async function readTextIfExists(filePath) {
  try {
    return await fs.readFile(filePath, 'utf8');
  } catch {
    return '';
  }
}

export async function getProjectDetails(project) {
  const normalizedMeta = {
    visibility: project.visibility === 'team' ? 'team' : 'personal',
    ownerId: typeof project.ownerId === 'string' ? project.ownerId : '',
    members: Array.isArray(project.members) ? project.members : [],
  };
  const exists = await pathExists(project.folderPath);
  if (!exists) {
    return {
      ...project,
      ...normalizedMeta,
      exists: false,
      engine: project.engine || 'Unknown',
      git: { isRepo: false, branch: '', remote: '', dirtyCount: 0, ahead: 0, behind: 0, changes: [], branches: [] },
      taskStats: { todo: 0, inProgress: 0, done: 0, total: 0 },
      ideasCount: 0,
    };
  }

  const [engine, git, taskMd, ideasMd, meta] = await Promise.all([
    detectEngine(project.folderPath),
    getGitSummary(project.folderPath),
    readTextIfExists(path.join(project.folderPath, 'TASK_BOARD.md')),
    readTextIfExists(path.join(project.folderPath, 'IDEAS.md')),
    readProjectMeta(project.folderPath),
  ]);

  const board = parseTaskBoard(taskMd);
  const ideas = parseIdeas(ideasMd);

  let doneCount = 0;
  let inProgressCount = 0;
  let totalCount = 0;
  for (const col of board.columns) {
    totalCount += col.items.length;
    if (/done|complete|finished/i.test(col.name)) doneCount += col.items.length;
    else if (/progress|doing|active/i.test(col.name)) inProgressCount += col.items.length;
  }

  return {
    ...project,
    ...normalizedMeta,
    exists: true,
    engine,
    git,
    coverImage: meta.coverImage || '',
    icon: meta.icon || '',
    taskStats: {
      todo: Math.max(0, totalCount - doneCount - inProgressCount),
      inProgress: inProgressCount,
      done: doneCount,
      total: totalCount,
    },
    ideasCount: ideas.length,
  };
}

export async function listProjects(user = null, vpsMode = VPS_MODE) {
  const registry = await readProjectsRegistry();
  const visible = registry.filter((p) => canUserAccessProject(p, user, vpsMode));
  return Promise.all(visible.map(getProjectDetails));
}

export async function findProjectById(id) {
  const registry = await readProjectsRegistry();
  return registry.find((p) => p.id === id) || null;
}

export async function registerExistingProject({ folderPath, name, visibility, owner }) {
  if (!folderPath || !String(folderPath).trim()) {
    throw new Error('Folder path is required');
  }
  const resolved = resolveWorkspaceTarget(folderPath, name);
  const stat = await fs.stat(resolved).catch(() => null);
  if (!stat || !stat.isDirectory()) {
    throw new Error(`Folder does not exist: ${resolved}`);
  }

  return withRegistryLock(async () => {
    const registry = await readProjectsRegistry();
    const existing = registry.find((p) => p.folderPath.toLowerCase() === resolved.toLowerCase());
    if (existing) {
      return getProjectDetails(existing);
    }

    const engine = await detectEngine(resolved);
    const entry = {
      id: crypto.randomBytes(6).toString('hex'),
      name: (name && name.trim()) || path.basename(resolved),
      folderPath: resolved,
      engine,
      visibility: visibility === 'team' ? 'team' : 'personal',
      ownerId: owner?.id || '',
      members: owner
        ? [{ userId: owner.id, username: owner.username, role: 'owner' }]
        : [],
      createdAt: new Date().toISOString(),
    };

    registry.unshift(entry);
    await writeProjectsRegistry(registry);
    await ensureStudioliteGitignore(resolved);
    return getProjectDetails(entry);
  });
}

export async function createNewProject({ name, folderPath, engine, pitch, visibility, owner }) {
  const cleanName = (name || '').trim();
  if (!cleanName) throw new Error('Project name is required');
  if (WORKSPACES_ROOT) {
    await fs.mkdir(WORKSPACES_ROOT, { recursive: true });
  }
  const resolved = resolveWorkspaceTarget(folderPath, cleanName);

  await fs.mkdir(resolved, { recursive: true });

  const today = new Date().toISOString().slice(0, 10);
  const chosenEngine = engine || 'Godot';

  const starterFiles = {
    'PROJECT_STATE.md': [
      `# ${cleanName}`,
      '',
      `- **Engine:** ${chosenEngine}`,
      `- **Stage:** Prototype`,
      `- **Updated:** ${today}`,
      '',
      '## Pitch',
      pitch?.trim() || 'Write a 2-sentence pitch for this game.',
      '',
      '## Current Focus',
      '- Define core gameplay loop in `GDD.md`',
      '- Capture initial concepts in `IDEAS.md`',
      '',
    ].join('\n'),
    'GDD.md': [
      `# ${cleanName} — Game Design Document`,
      '',
      '## 1. High Concept',
      pitch?.trim() || 'Core premise, genre, and target feel.',
      '',
      '## 2. Core Gameplay Loop',
      '1. Explore / Setup',
      '2. Action / Challenge',
      '3. Reward / Progression',
      '',
      '## 3. Mechanics & Systems',
      '- **Movement:** TBD',
      '- **Combat / Interaction:** TBD',
      '',
      '## 4. Art & Audio Direction',
      '- **Visual Style:** TBD',
      '- **Audio & SFX Priority:** TBD',
      '',
    ].join('\n'),
    'TASK_BOARD.md': [
      '# Task Board',
      '',
      '## Todo',
      '- [ ] Finalize core loop in GDD.md',
      '- [ ] Build playable greybox prototype',
      '',
      '## In Progress',
      '- [ ] Brainstorm mechanics in IDEAS.md',
      '',
      '## Done',
      `- [x] Initialize ${cleanName} workspace`,
      '',
    ].join('\n'),
    'IDEAS.md': [
      '# Idea Vault',
      '',
      '## [Mechanic] Core Hook Idea',
      `> ${today}`,
      pitch?.trim() || 'Add your first gameplay or world idea here.',
      '',
    ].join('\n'),
  };

  for (const [filename, content] of Object.entries(starterFiles)) {
    const target = path.join(resolved, filename);
    if (!(await pathExists(target))) {
      await fs.writeFile(target, content, 'utf8');
    }
  }

  return registerExistingProject({
    folderPath: resolved,
    name: cleanName,
    visibility,
    owner,
  });
}

export async function updateProjectVisibility(id, visibility) {
  if (visibility !== 'personal' && visibility !== 'team') {
    throw new Error('visibility must be "personal" or "team"');
  }
  return withRegistryLock(async () => {
    const registry = await readProjectsRegistry();
    const project = registry.find((p) => p.id === id);
    if (!project) throw new Error('Project not found');
    project.visibility = visibility;
    await writeProjectsRegistry(registry);
    return getProjectDetails(project);
  });
}

export async function addProjectMember(id, { userId, username, role }) {
  const validRole = ['owner', 'editor', 'viewer'].includes(role) ? role : 'editor';
  return withRegistryLock(async () => {
    const registry = await readProjectsRegistry();
    const project = registry.find((p) => p.id === id);
    if (!project) throw new Error('Project not found');
    if (!Array.isArray(project.members)) project.members = [];
    const existing = project.members.find((m) => m.userId === userId);
    if (existing) {
      existing.role = validRole;
      existing.username = username;
    } else {
      project.members.push({ userId, username, role: validRole });
    }
    await writeProjectsRegistry(registry);
    return getProjectDetails(project);
  });
}

export async function removeProjectMember(id, userId) {
  return withRegistryLock(async () => {
    const registry = await readProjectsRegistry();
    const project = registry.find((p) => p.id === id);
    if (!project) throw new Error('Project not found');
    if (project.ownerId && project.ownerId === userId) {
      throw new Error('Cannot remove project owner');
    }
    project.members = (Array.isArray(project.members) ? project.members : []).filter(
      (m) => m.userId !== userId
    );
    await writeProjectsRegistry(registry);
    return getProjectDetails(project);
  });
}

export async function removeProject(id) {
  return withRegistryLock(async () => {
    const registry = await readProjectsRegistry();
    const next = registry.filter((p) => p.id !== id);
    await writeProjectsRegistry(next);
    return { removed: registry.length !== next.length };
  });
}

export async function getFileTree(rootPath, depth = 0, maxDepth = 4) {
  if (depth > maxDepth) return [];
  let entries;
  try {
    entries = await fs.readdir(rootPath, { withFileTypes: true });
  } catch {
    return [];
  }

  const nodes = [];
  for (const entry of entries) {
    if (entry.isDirectory() && IGNORED_DIRS.has(entry.name)) continue;
    const full = path.join(rootPath, entry.name);
    if (entry.isDirectory()) {
      const children = await getFileTree(full, depth + 1, maxDepth);
      nodes.push({ name: entry.name, type: 'dir', children });
    } else {
      nodes.push({ name: entry.name, type: 'file' });
    }
  }

  nodes.sort((a, b) => {
    if (a.type !== b.type) return a.type === 'dir' ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
  return nodes;
}

export function computeRevision(content) {
  return crypto.createHash('sha256').update(String(content ?? ''), 'utf8').digest('hex').slice(0, 16);
}

export async function readProjectFile(rootPath, relPath) {
  const full = resolveSafePath(rootPath, relPath);
  const content = await fs.readFile(full, 'utf8');
  return { path: relPath, content, revision: computeRevision(content) };
}

export async function writeProjectFile(rootPath, relPath, content, options = {}) {
  const full = resolveSafePath(rootPath, relPath);
  const baseRevision = typeof options?.baseRevision === 'string' ? options.baseRevision.trim() : '';
  if (baseRevision) {
    try {
      const currentContent = await fs.readFile(full, 'utf8');
      const currentRevision = computeRevision(currentContent);
      if (currentRevision !== baseRevision) {
        const err = new Error('File was modified on disk since you opened it (revision conflict)');
        err.code = 'CONFLICT';
        err.status = 409;
        err.currentRevision = currentRevision;
        err.currentContent = currentContent;
        throw err;
      }
    } catch (err) {
      if (err.code === 'CONFLICT') throw err;
      if (err.code !== 'ENOENT') throw err;
    }
  }
  await atomicWriteFile(full, content, 'utf8');
  return { path: relPath, saved: true, revision: computeRevision(content) };
}

const DEFAULT_BALANCE = {
  tables: [
    {
      id: 'tbl-stats',
      name: 'Game Stats',
      columns: ['ID', 'Name', 'HP', 'Damage', 'Speed', 'Notes'],
      rows: [
        { ID: 'ENM-01', Name: 'Stalker', HP: '100', Damage: '25', Speed: '3.5', Notes: 'Reacts to sound' },
      ],
    },
  ],
};

export async function readBalanceData(rootPath) {
  try {
    const raw = await fs.readFile(path.join(rootPath, 'BALANCE.json'), 'utf8');
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed?.tables)) return parsed;
  } catch {
    // default when BALANCE.json doesn't exist yet
  }
  return structuredClone(DEFAULT_BALANCE);
}

export async function writeBalanceData(rootPath, data) {
  const safe = {
    tables: Array.isArray(data?.tables) ? data.tables : DEFAULT_BALANCE.tables,
  };
  await atomicWriteFile(path.join(rootPath, 'BALANCE.json'), JSON.stringify(safe, null, 2) + '\n', 'utf8');
  return safe;
}

export function parseDevlog(markdown) {
  if (!markdown) return [];
  const entries = [];
  const blocks = markdown.split(/\r?\n(?=##\s+)/);
  for (const block of blocks) {
    const lines = block.trim().split(/\r?\n/);
    const header = lines[0] || '';
    if (!header.startsWith('## ')) continue;
    const raw = header.slice(3).trim();
    const m = raw.match(/^(\d{4}-\d{2}-\d{2})\s+\[([^\]]+)\]\s*(.+)$/);
    const date = m ? m[1] : new Date().toISOString().slice(0, 10);
    const tag = m ? m[2].trim() : 'Progress';
    const title = m ? m[3].trim() : raw;

    let image = '';
    const bodyLines = [];
    for (let i = 1; i < lines.length; i++) {
      const imgMatch = lines[i].trim().match(/^!\[[^\]]*\]\(([^)]+)\)$/);
      if (!image && imgMatch) {
        image = imgMatch[1].trim();
      } else {
        bodyLines.push(lines[i]);
      }
    }
    entries.push({
      id: crypto.randomBytes(4).toString('hex'),
      date,
      tag,
      title,
      image,
      body: bodyLines.join('\n').trim(),
    });
  }
  return entries;
}

export function serializeDevlog(entries) {
  const lines = ['# Devlog', ''];
  for (const e of entries) {
    lines.push(`## ${e.date || new Date().toISOString().slice(0, 10)} [${e.tag || 'Progress'}] ${e.title.trim()}`);
    if (e.image && e.image.trim()) {
      lines.push(`![screenshot](${e.image.trim()})`);
    }
    if (e.body && e.body.trim()) {
      lines.push(e.body.trim());
    }
    lines.push('');
  }
  return lines.join('\n');
}

function psQuote(str) {
  return `'${String(str).replace(/'/g, "''")}'`;
}

async function runPsStart(psScript) {
  await execFileAsync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', psScript],
    { windowsHide: true, timeout: 10000 }
  );
}

export async function quickLaunchProject(rootPath, target) {
  if (process.platform !== 'win32') {
    return { ok: false, message: 'Quick Launch is supported on Windows' };
  }
  const absPath = path.resolve(rootPath);

  if (target === 'explorer') {
    await runPsStart(`Start-Process explorer.exe -ArgumentList ${psQuote(absPath)}`);
    return { ok: true, message: 'Opened in Windows Explorer' };
  }

  if (target === 'vscode') {
    const localCode = path.join(
      process.env.LOCALAPPDATA || '',
      'Programs',
      'Microsoft VS Code',
      'Code.exe'
    );
    const progCode = 'C:\\Program Files\\Microsoft VS Code\\Code.exe';
    if (await pathExists(localCode)) {
      await runPsStart(`Start-Process -FilePath ${psQuote(localCode)} -ArgumentList ${psQuote(absPath)}`);
      return { ok: true, message: 'Opened in VS Code' };
    }
    if (await pathExists(progCode)) {
      await runPsStart(`Start-Process -FilePath ${psQuote(progCode)} -ArgumentList ${psQuote(absPath)}`);
      return { ok: true, message: 'Opened in VS Code' };
    }
    try {
      await runPsStart(`Start-Process code -ArgumentList ${psQuote(absPath)}`);
      return { ok: true, message: 'Opened in VS Code' };
    } catch {
      return { ok: false, message: 'VS Code (Code.exe) not found on this PC' };
    }
  }

  if (target === 'engine') {
    const godotFile = path.join(absPath, 'project.godot');
    if (await pathExists(godotFile)) {
      try {
        await runPsStart(`Start-Process -FilePath ${psQuote(godotFile)}`);
        return { ok: true, message: 'Launched project.godot' };
      } catch {
        // Fallback: check if godot is on PATH
        try {
          await runPsStart(`Start-Process godot -ArgumentList '--editor','--path',${psQuote(absPath)}`);
          return { ok: true, message: 'Launched Godot editor' };
        } catch {
          return {
            ok: false,
            message: 'No default app associated with .godot files (associate project.godot with Godot.exe once)',
          };
        }
      }
    }
    try {
      const entries = await fs.readdir(absPath);
      const uproj = entries.find((e) => e.endsWith('.uproject'));
      if (uproj) {
        await runPsStart(`Start-Process -FilePath ${psQuote(path.join(absPath, uproj))}`);
        return { ok: true, message: `Launched ${uproj}` };
      }
    } catch {
      // ignore
    }
    await runPsStart(`Start-Process explorer.exe -ArgumentList ${psQuote(absPath)}`);
    return { ok: true, message: 'No .godot/.uproject found — opened folder in Explorer' };
  }

  return { ok: false, message: `Unknown target: ${target}` };
}

const AUDIO_EXTS = new Set(['.wav', '.ogg', '.mp3', '.flac', '.m4a']);

export async function listAudioFiles(rootPath) {
  const results = [];
  async function walk(dir, depth) {
    if (depth > 6 || results.length >= 400) return;
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (results.length >= 400) break;
      if (entry.isDirectory()) {
        if (entry.name.startsWith('.') || IGNORED_DIRS.has(entry.name)) continue;
        await walk(path.join(dir, entry.name), depth + 1);
      } else {
        const ext = path.extname(entry.name).toLowerCase();
        if (!AUDIO_EXTS.has(ext)) continue;
        const full = path.join(dir, entry.name);
        try {
          const stat = await fs.stat(full);
          results.push({
            name: entry.name,
            path: path.relative(rootPath, full).replace(/\\/g, '/'),
            ext: ext.slice(1).toUpperCase(),
            size: stat.size,
            mtimeMs: stat.mtimeMs,
          });
        } catch {
          // ignore
        }
      }
    }
  }
  await walk(rootPath, 0);
  results.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return results;
}

const DEFAULT_DIALOGUE = {
  graphs: [
    {
      id: 'dlg-intro',
      name: 'Intro Encounter',
      startNodeId: 'n1',
      nodes: [
        {
          id: 'n1',
          speaker: 'Patient / NPC',
          text: 'You finally made it down here. Did you hear the pipes?',
          x: 80,
          y: 100,
          tag: 'Start',
          choices: [
            { id: 'c1', label: 'Ask about the noise', nextNodeId: 'n2', condition: '' },
            { id: 'c2', label: 'Stay silent and observe', nextNodeId: 'n3', condition: '' },
          ],
        },
        {
          id: 'n2',
          speaker: 'Patient / NPC',
          text: 'Something hunts by echo. Keep your footsteps slow.',
          x: 420,
          y: 50,
          tag: 'Clue',
          choices: [],
        },
        {
          id: 'n3',
          speaker: 'Narrator',
          text: 'They glance toward the locked grate and hand you a rusty key.',
          x: 420,
          y: 230,
          tag: 'Reward',
          choices: [],
        },
      ],
    },
  ],
};

export async function readDialogueData(rootPath) {
  try {
    const raw = await fs.readFile(path.join(rootPath, 'DIALOGUE.json'), 'utf8');
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed?.graphs)) return parsed;
  } catch {
    // default
  }
  return structuredClone(DEFAULT_DIALOGUE);
}

export async function writeDialogueData(rootPath, data) {
  const safe = { graphs: Array.isArray(data?.graphs) ? data.graphs : [] };
  await atomicWriteFile(path.join(rootPath, 'DIALOGUE.json'), JSON.stringify(safe, null, 2) + '\n', 'utf8');
  return safe;
}

const DEFAULT_BOARD = {
  items: [
    {
      id: 'b-room-1',
      type: 'room',
      x: 80,
      y: 80,
      w: 220,
      h: 140,
      title: 'Safehouse / Entry',
      text: 'Spawn point, lantern refill, extraction gate.',
      color: '#10b981',
    },
    {
      id: 'b-room-2',
      type: 'room',
      x: 380,
      y: 120,
      w: 240,
      h: 150,
      title: 'Main Sector',
      text: 'High-value loot + acoustic hazard zone.',
      color: '#e86f3a',
    },
  ],
  links: [{ id: 'l-1', from: 'b-room-1', to: 'b-room-2', label: 'Gate' }],
};

const boardLocks = new Map();
function withBoardLock(rootPath, fn) {
  const key = path.resolve(rootPath);
  const prev = boardLocks.get(key) || Promise.resolve();
  const next = prev.then(fn, fn);
  const tail = next.catch(() => {});
  boardLocks.set(key, tail);
  tail.finally(() => {
    if (boardLocks.get(key) === tail) boardLocks.delete(key);
  });
  return next;
}

const VALID_BOARD_TYPES = new Set(['room', 'note', 'image', 'sfx']);

function normalizeBoardComment(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const text = String(raw.text ?? '').trim().slice(0, 2000);
  if (!text) return null;
  return {
    id: typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : `cmt-${crypto.randomBytes(4).toString('hex')}`,
    authorId: typeof raw.authorId === 'string' && raw.authorId.trim() ? raw.authorId.trim() : 'local',
    authorName: typeof raw.authorName === 'string' && raw.authorName.trim() ? raw.authorName.trim().slice(0, 64) : 'Local User',
    text,
    createdAt: typeof raw.createdAt === 'string' && raw.createdAt ? raw.createdAt : new Date().toISOString(),
    ...(typeof raw.updatedAt === 'string' && raw.updatedAt ? { updatedAt: raw.updatedAt } : {}),
  };
}

function normalizeBoardItem(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const type = VALID_BOARD_TYPES.has(raw.type) ? raw.type : 'note';
  const w = Number.isFinite(Number(raw.w)) ? Math.max(140, Math.min(800, Math.round(Number(raw.w)))) : 220;
  const h = Number.isFinite(Number(raw.h)) ? Math.max(80, Math.min(700, Math.round(Number(raw.h)))) : 135;
  const x = Number.isFinite(Number(raw.x)) ? Math.max(0, Math.min(5000, Math.round(Number(raw.x)))) : 70;
  const y = Number.isFinite(Number(raw.y)) ? Math.max(0, Math.min(5000, Math.round(Number(raw.y)))) : 70;
  const comments = Array.isArray(raw.comments)
    ? raw.comments.map(normalizeBoardComment).filter(Boolean)
    : [];

  const item = {
    id: typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : `b-${crypto.randomBytes(4).toString('hex')}`,
    type,
    x,
    y,
    w,
    h,
    title: String(raw.title ?? '').slice(0, 140),
    text: String(raw.text ?? '').slice(0, 12000),
    color: typeof raw.color === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(raw.color.trim()) ? raw.color.trim() : '#f59e0b',
    pinned: Boolean(raw.pinned),
    zIndex: Number.isFinite(Number(raw.zIndex)) ? Math.round(Number(raw.zIndex)) : 0,
    comments,
  };

  if (typeof raw.imagePath === 'string' && raw.imagePath) item.imagePath = raw.imagePath;
  if (typeof raw.audioPath === 'string' && raw.audioPath) item.audioPath = raw.audioPath;
  if (Array.isArray(raw.mechanics)) {
    item.mechanics = raw.mechanics.map((m) => String(m).trim().replace(/^#/, '')).filter(Boolean).slice(0, 20);
  }
  if (typeof raw.linkedSfx === 'string' && raw.linkedSfx) item.linkedSfx = raw.linkedSfx;
  if (typeof raw.linkedAsset === 'string' && raw.linkedAsset) item.linkedAsset = raw.linkedAsset;
  if (typeof raw.linkedDoc === 'string' && raw.linkedDoc) item.linkedDoc = raw.linkedDoc.slice(0, 260);
  if (typeof raw.linkedTaskId === 'string' && raw.linkedTaskId) item.linkedTaskId = raw.linkedTaskId.slice(0, 160);
  if (typeof raw.authorId === 'string' && raw.authorId) item.authorId = raw.authorId;
  if (typeof raw.authorName === 'string' && raw.authorName) item.authorName = raw.authorName.slice(0, 64);
  if (typeof raw.createdAt === 'string' && raw.createdAt) item.createdAt = raw.createdAt;
  if (typeof raw.updatedAt === 'string' && raw.updatedAt) item.updatedAt = raw.updatedAt;
  if (typeof raw.updatedBy === 'string' && raw.updatedBy) item.updatedBy = raw.updatedBy.slice(0, 64);

  return item;
}

function normalizeBoardLink(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const from = typeof raw.from === 'string' ? raw.from.trim() : '';
  const to = typeof raw.to === 'string' ? raw.to.trim() : '';
  if (!from || !to || from === to) return null;
  return {
    id: typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : `l-${crypto.randomBytes(4).toString('hex')}`,
    from,
    to,
    label: String(raw.label ?? '').slice(0, 100),
  };
}

async function readBoardDataUnlocked(rootPath) {
  try {
    const raw = await fs.readFile(path.join(rootPath, 'BOARD.json'), 'utf8');
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed?.items)) {
      return {
        items: parsed.items.map(normalizeBoardItem).filter(Boolean),
        links: Array.isArray(parsed.links) ? parsed.links.map(normalizeBoardLink).filter(Boolean) : [],
      };
    }
  } catch {
    // default
  }
  return structuredClone(DEFAULT_BOARD);
}

async function writeBoardDataUnlocked(rootPath, data) {
  const safe = {
    items: Array.isArray(data?.items) ? data.items.map(normalizeBoardItem).filter(Boolean) : [],
    links: Array.isArray(data?.links) ? data.links.map(normalizeBoardLink).filter(Boolean) : [],
  };
  await atomicWriteFile(path.join(rootPath, 'BOARD.json'), JSON.stringify(safe, null, 2) + '\n', 'utf8');
  return safe;
}

export async function readBoardData(rootPath) {
  return readBoardDataUnlocked(rootPath);
}

export async function writeBoardData(rootPath, data) {
  return withBoardLock(rootPath, () => writeBoardDataUnlocked(rootPath, data));
}

export async function createBoardItem(rootPath, input, actor = { id: 'local', name: 'Local User' }) {
  return withBoardLock(rootPath, async () => {
    const board = await readBoardDataUnlocked(rootPath);
    const now = new Date().toISOString();
    const maxZ = board.items.reduce((acc, it) => Math.max(acc, Number(it.zIndex) || 0), 0);
    const item = normalizeBoardItem({
      ...input,
      id: typeof input?.id === 'string' && input.id.trim() ? input.id.trim() : `b-${crypto.randomBytes(4).toString('hex')}`,
      authorId: actor?.id || 'local',
      authorName: actor?.name || 'Local User',
      createdAt: now,
      updatedAt: now,
      updatedBy: actor?.name || 'Local User',
      zIndex: Number.isFinite(Number(input?.zIndex)) ? Number(input.zIndex) : maxZ + 1,
      comments: [],
    });
    if (!item) throw new Error('Invalid board item payload');
    board.items.push(item);
    const saved = await writeBoardDataUnlocked(rootPath, board);
    return { item, board: saved };
  });
}

export async function updateBoardItem(rootPath, itemId, patch, actor = { id: 'local', name: 'Local User' }) {
  return withBoardLock(rootPath, async () => {
    const board = await readBoardDataUnlocked(rootPath);
    const idx = board.items.findIndex((i) => i.id === itemId);
    if (idx === -1) {
      const err = new Error('Board item not found');
      err.code = 'ENOENT';
      throw err;
    }
    const existing = board.items[idx];
    const allowedPatch = {};
    const scalarKeys = [
      'title',
      'text',
      'color',
      'x',
      'y',
      'w',
      'h',
      'pinned',
      'zIndex',
      'imagePath',
      'audioPath',
      'linkedSfx',
      'linkedAsset',
      'linkedDoc',
      'linkedTaskId',
      'mechanics',
    ];
    for (const k of scalarKeys) {
      if (Object.prototype.hasOwnProperty.call(patch || {}, k)) {
        allowedPatch[k] = patch[k];
      }
    }
    // Keep pinned cards locked in place (x, y, w, h) unless explicitly unpinned
    const remainsPinned =
      Boolean(existing.pinned) &&
      !(Object.prototype.hasOwnProperty.call(allowedPatch, 'pinned') && allowedPatch.pinned === false);
    if (remainsPinned) {
      delete allowedPatch.x;
      delete allowedPatch.y;
      delete allowedPatch.w;
      delete allowedPatch.h;
    }
    const merged = normalizeBoardItem({
      ...existing,
      ...allowedPatch,
      id: existing.id,
      type: existing.type,
      authorId: existing.authorId || actor?.id || 'local',
      authorName: existing.authorName || actor?.name || 'Local User',
      createdAt: existing.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      updatedBy: actor?.name || 'Local User',
      comments: existing.comments || [],
    });
    board.items[idx] = merged;
    const saved = await writeBoardDataUnlocked(rootPath, board);
    return { item: merged, board: saved };
  });
}

export async function deleteBoardItem(rootPath, itemId) {
  return withBoardLock(rootPath, async () => {
    const board = await readBoardDataUnlocked(rootPath);
    const exists = board.items.some((i) => i.id === itemId);
    if (!exists) {
      const err = new Error('Board item not found');
      err.code = 'ENOENT';
      throw err;
    }
    board.items = board.items.filter((i) => i.id !== itemId);
    board.links = board.links.filter((l) => l.from !== itemId && l.to !== itemId);
    const saved = await writeBoardDataUnlocked(rootPath, board);
    return { deleted: true, itemId, board: saved };
  });
}

export async function addBoardItemComment(rootPath, itemId, text, actor = { id: 'local', name: 'Local User' }) {
  return withBoardLock(rootPath, async () => {
    const cleanText = String(text ?? '').trim();
    if (!cleanText) throw new Error('Comment text is required');
    const board = await readBoardDataUnlocked(rootPath);
    const idx = board.items.findIndex((i) => i.id === itemId);
    if (idx === -1) {
      const err = new Error('Board item not found');
      err.code = 'ENOENT';
      throw err;
    }
    const comment = normalizeBoardComment({
      id: `cmt-${crypto.randomBytes(4).toString('hex')}`,
      authorId: actor?.id || 'local',
      authorName: actor?.name || 'Local User',
      text: cleanText,
      createdAt: new Date().toISOString(),
    });
    const item = {
      ...board.items[idx],
      comments: [...(board.items[idx].comments || []), comment],
      updatedAt: new Date().toISOString(),
      updatedBy: actor?.name || 'Local User',
    };
    board.items[idx] = item;
    const saved = await writeBoardDataUnlocked(rootPath, board);
    return { comment, item, board: saved };
  });
}

export async function deleteBoardItemComment(
  rootPath,
  itemId,
  commentId,
  actor = { id: 'local', name: 'Local User' },
  canManage = false
) {
  return withBoardLock(rootPath, async () => {
    const board = await readBoardDataUnlocked(rootPath);
    const idx = board.items.findIndex((i) => i.id === itemId);
    if (idx === -1) {
      const err = new Error('Board item not found');
      err.code = 'ENOENT';
      throw err;
    }
    const comments = board.items[idx].comments || [];
    const target = comments.find((c) => c.id === commentId);
    if (!target) {
      const err = new Error('Comment not found');
      err.code = 'ENOENT';
      throw err;
    }
    if (!canManage && actor?.id !== 'local' && target.authorId !== actor?.id) {
      const err = new Error('Only the comment author or project owner can delete this comment');
      err.code = 'FORBIDDEN';
      err.status = 403;
      throw err;
    }
    const item = {
      ...board.items[idx],
      comments: comments.filter((c) => c.id !== commentId),
      updatedAt: new Date().toISOString(),
      updatedBy: actor?.name || 'Local User',
    };
    board.items[idx] = item;
    const saved = await writeBoardDataUnlocked(rootPath, board);
    return { deleted: true, itemId, commentId, item, board: saved };
  });
}

export async function createBoardLink(rootPath, input) {
  return withBoardLock(rootPath, async () => {
    const board = await readBoardDataUnlocked(rootPath);
    const link = normalizeBoardLink(input);
    if (!link) throw new Error('Valid "from" and "to" item IDs are required');
    const exists = board.links.some((l) => l.from === link.from && l.to === link.to);
    if (!exists) {
      board.links.push(link);
    }
    const saved = await writeBoardDataUnlocked(rootPath, board);
    return { link, board: saved };
  });
}

export async function deleteBoardLink(rootPath, linkId) {
  return withBoardLock(rootPath, async () => {
    const board = await readBoardDataUnlocked(rootPath);
    board.links = board.links.filter((l) => l.id !== linkId);
    const saved = await writeBoardDataUnlocked(rootPath, board);
    return { deleted: true, linkId, board: saved };
  });
}

const DEFAULT_PLAYTEST = {
  totalSeconds: 0,
  builds: [{ id: 'bld-1', version: 'v0.1.0', date: new Date().toISOString().slice(0, 10), notes: 'Initial playable prototype' }],
  bugs: [],
  checklist: [
    { id: 'chk-1', text: 'Core gameplay loop playable from start to finish', done: false },
    { id: 'chk-2', text: 'Zero crash / freeze during 15-minute playtest', done: false },
    { id: 'chk-3', text: 'SFX levels balanced (footsteps, interactions, UI cues)', done: false },
    { id: 'chk-4', text: 'Controls, pause menu, and settings verified', done: false },
    { id: 'chk-5', text: 'Cover art, screenshots, and store description ready', done: false },
  ],
};

export async function readPlaytestData(rootPath) {
  try {
    const raw = await fs.readFile(path.join(rootPath, 'PLAYTEST.json'), 'utf8');
    const parsed = JSON.parse(raw);
    return {
      totalSeconds: typeof parsed.totalSeconds === 'number' ? parsed.totalSeconds : 0,
      builds: Array.isArray(parsed.builds) ? parsed.builds : [],
      bugs: Array.isArray(parsed.bugs) ? parsed.bugs : [],
      checklist: Array.isArray(parsed.checklist) ? parsed.checklist : DEFAULT_PLAYTEST.checklist,
    };
  } catch {
    return structuredClone(DEFAULT_PLAYTEST);
  }
}

export async function writePlaytestData(rootPath, data) {
  const safe = {
    totalSeconds: typeof data?.totalSeconds === 'number' ? data.totalSeconds : 0,
    builds: Array.isArray(data?.builds) ? data.builds : [],
    bugs: Array.isArray(data?.bugs) ? data.bugs : [],
    checklist: Array.isArray(data?.checklist) ? data.checklist : [],
  };
  await atomicWriteFile(path.join(rootPath, 'PLAYTEST.json'), JSON.stringify(safe, null, 2) + '\n', 'utf8');
  return safe;
}

const MAX_SNAPSHOTS = 30;

function getSnapshotsDir(rootPath) {
  return path.join(rootPath, '.studiolite', 'snapshots');
}

function toSnapshotSummary(snap) {
  return {
    id: snap.id,
    createdAt: snap.createdAt,
    path: snap.path,
    isNew: Boolean(snap.isNew),
    label: snap.label || 'AI Edit',
    restoredAt: snap.restoredAt || undefined,
    prevSize: typeof snap.prevContent === 'string' ? snap.prevContent.length : 0,
    newSize: typeof snap.newContent === 'string' ? snap.newContent.length : 0,
  };
}

export async function createSnapshot(rootPath, relPath, newContent, label = 'AI Edit') {
  const full = resolveSafePath(rootPath, relPath);
  let prevContent = '';
  let isNew = false;
  try {
    prevContent = await fs.readFile(full, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') isNew = true;
    else throw err;
  }

  const snapDir = getSnapshotsDir(rootPath);
  await fs.mkdir(snapDir, { recursive: true });
  const id = `snap-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
  const record = {
    id,
    createdAt: new Date().toISOString(),
    path: relPath.replace(/\\/g, '/'),
    isNew,
    label: String(label || 'AI Edit').slice(0, 80),
    prevContent,
    newContent: String(newContent ?? ''),
  };
  await atomicWriteFile(path.join(snapDir, `${id}.json`), JSON.stringify(record), 'utf8');

  // Prune old snapshots beyond MAX_SNAPSHOTS
  try {
    const files = (await fs.readdir(snapDir)).filter((f) => f.endsWith('.json')).sort();
    if (files.length > MAX_SNAPSHOTS) {
      const toRemove = files.slice(0, files.length - MAX_SNAPSHOTS);
      await Promise.all(toRemove.map((f) => fs.unlink(path.join(snapDir, f)).catch(() => {})));
    }
  } catch {
    // ignore cleanup error
  }

  return toSnapshotSummary(record);
}

export async function listSnapshots(rootPath) {
  const snapDir = getSnapshotsDir(rootPath);
  let files = [];
  try {
    files = (await fs.readdir(snapDir)).filter((f) => f.endsWith('.json')).sort().reverse();
  } catch {
    return [];
  }
  const items = [];
  for (const file of files.slice(0, MAX_SNAPSHOTS)) {
    try {
      const raw = await fs.readFile(path.join(snapDir, file), 'utf8');
      items.push(toSnapshotSummary(JSON.parse(raw)));
    } catch {
      // skip corrupt snapshot
    }
  }
  return items;
}

export async function restoreSnapshot(rootPath, snapId) {
  if (!/^snap-[a-zA-Z0-9-]+$/.test(String(snapId || ''))) {
    throw new Error('Invalid snapshot ID');
  }
  const snapFile = path.join(getSnapshotsDir(rootPath), `${snapId}.json`);
  const raw = await fs.readFile(snapFile, 'utf8');
  const snap = JSON.parse(raw);
  const full = resolveSafePath(rootPath, snap.path);

  let deleted = false;
  if (snap.isNew) {
    try {
      await fs.unlink(full);
      deleted = true;
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
    }
  } else {
    await fs.mkdir(path.dirname(full), { recursive: true });
    await atomicWriteFile(full, String(snap.prevContent ?? ''), 'utf8');
  }

  snap.restoredAt = new Date().toISOString();
  await atomicWriteFile(snapFile, JSON.stringify(snap), 'utf8');
  return { restored: true, path: snap.path, deleted, snapshot: toSnapshotSummary(snap) };
}

// Soft-delete Trash Bin for concept art & project assets (.studiolite/trash/)
const MAX_TRASH_ITEMS = 60;

function getTrashDir(rootPath) {
  return path.join(rootPath, '.studiolite', 'trash');
}

function getTrashIndexFile(rootPath) {
  return path.join(getTrashDir(rootPath), 'index.json');
}

async function readTrashIndex(rootPath) {
  try {
    const raw = await fs.readFile(getTrashIndexFile(rootPath), 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function writeTrashIndex(rootPath, items) {
  await atomicWriteFile(getTrashIndexFile(rootPath), JSON.stringify(items, null, 2) + '\n', 'utf8');
}

export async function trashAsset(rootPath, relPath, category = '') {
  const full = resolveSafePath(rootPath, relPath);
  const stat = await fs.stat(full);
  if (!stat.isFile()) throw new Error('Target is not a file');

  const trashDir = getTrashDir(rootPath);
  await fs.mkdir(trashDir, { recursive: true });
  const id = `trash-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
  const baseName = path.basename(relPath).replace(/[^a-zA-Z0-9._-]/g, '-');
  const trashedFile = `${id}-${baseName}`;
  const dest = path.join(trashDir, trashedFile);

  try {
    await fs.rename(full, dest);
  } catch {
    await fs.copyFile(full, dest);
    await fs.unlink(full);
  }

  const item = {
    id,
    originalPath: relPath.replace(/\\/g, '/'),
    trashedFile,
    name: path.basename(relPath),
    size: stat.size,
    deletedAt: new Date().toISOString(),
    category: String(category || ''),
  };

  const index = await readTrashIndex(rootPath);
  index.unshift(item);

  // Prune oldest items beyond MAX_TRASH_ITEMS
  if (index.length > MAX_TRASH_ITEMS) {
    const removed = index.splice(MAX_TRASH_ITEMS);
    await Promise.all(
      removed.map((r) => fs.unlink(path.join(trashDir, r.trashedFile)).catch(() => {}))
    );
  }

  await writeTrashIndex(rootPath, index);
  return item;
}

export async function listTrashedAssets(rootPath) {
  return readTrashIndex(rootPath);
}

export async function getTrashedAssetFilePath(rootPath, trashId) {
  if (!/^trash-[a-zA-Z0-9-]+$/.test(String(trashId || ''))) {
    throw new Error('Invalid trash ID');
  }
  const index = await readTrashIndex(rootPath);
  const item = index.find((x) => x.id === trashId);
  if (!item) {
    const err = new Error('Trash item not found');
    err.code = 'ENOENT';
    throw err;
  }
  const trashDir = getTrashDir(rootPath);
  const full = path.resolve(trashDir, item.trashedFile);
  if (!full.startsWith(path.resolve(trashDir))) throw new Error('Invalid trash path');
  return full;
}

export async function restoreTrashedAsset(rootPath, trashId) {
  if (!/^trash-[a-zA-Z0-9-]+$/.test(String(trashId || ''))) {
    throw new Error('Invalid trash ID');
  }
  const index = await readTrashIndex(rootPath);
  const pos = index.findIndex((x) => x.id === trashId);
  if (pos === -1) {
    const err = new Error('Trash item not found');
    err.code = 'ENOENT';
    throw err;
  }
  const item = index[pos];
  const src = path.resolve(getTrashDir(rootPath), item.trashedFile);
  const dest = resolveSafePath(rootPath, item.originalPath);
  await fs.mkdir(path.dirname(dest), { recursive: true });

  try {
    await fs.rename(src, dest);
  } catch {
    await fs.copyFile(src, dest);
    await fs.unlink(src);
  }

  index.splice(pos, 1);
  await writeTrashIndex(rootPath, index);
  return { restored: true, path: item.originalPath, category: item.category || '' };
}

export async function deleteTrashedAssetPermanently(rootPath, trashId) {
  if (!/^trash-[a-zA-Z0-9-]+$/.test(String(trashId || ''))) {
    throw new Error('Invalid trash ID');
  }
  const index = await readTrashIndex(rootPath);
  const pos = index.findIndex((x) => x.id === trashId);
  if (pos === -1) return { deleted: false };
  const [item] = index.splice(pos, 1);
  const src = path.resolve(getTrashDir(rootPath), item.trashedFile);
  await fs.unlink(src).catch(() => {});
  await writeTrashIndex(rootPath, index);
  return { deleted: true, id: trashId };
}

// Design-to-Production Traceability Engine (local-first cross-module tag & wikilink index)
const HEX_COLOR_RE = /^[0-9a-f]{3}([0-9a-f]{3})?([0-9a-f]{2})?$/i;

export function extractTraceTags(text) {
  const raw = String(text || '');
  const found = new Map();

  const add = (label) => {
    const clean = String(label || '').trim();
    if (!clean || clean.length < 2 || clean.length > 48) return;
    if (HEX_COLOR_RE.test(clean)) return;
    const id = clean.toLowerCase().replace(/\s+/g, '-');
    if (!found.has(id)) found.set(id, clean);
  };

  for (const m of raw.matchAll(/\[\[([^\[\]\r\n]{2,48})\]\]/g)) {
    add(m[1]);
  }
  for (const m of raw.matchAll(/(?:^|[\s([{"'«])#([\p{L}\p{N}_-]{2,40})/gu)) {
    add(m[1]);
  }

  return Array.from(found.entries()).map(([id, label]) => ({ id, label }));
}

export async function buildProjectTraceability(rootPath) {
  const [gddMd, ideasMd, taskMd, devlogMd, balance, board, playtest] = await Promise.all([
    readTextIfExists(path.join(rootPath, 'GDD.md')),
    readTextIfExists(path.join(rootPath, 'IDEAS.md')),
    readTextIfExists(path.join(rootPath, 'TASK_BOARD.md')),
    readTextIfExists(path.join(rootPath, 'DEVLOG.md')),
    readBalanceData(rootPath),
    readBoardData(rootPath),
    readPlaytestData(rootPath),
  ]);

  const map = new Map();
  const ensure = (id, label) => {
    if (!map.has(id)) {
      map.set(id, {
        id,
        label,
        gdd: [],
        ideas: [],
        tasks: { open: [], done: [] },
        balance: [],
        board: [],
        bugs: [],
        devlog: [],
      });
    }
    return map.get(id);
  };

  if (gddMd) {
    let section = 'GDD';
    const lines = gddMd.split(/\r?\n/);
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      const h = line.match(/^#{1,4}\s+(.+)$/);
      if (h) section = h[1].trim();
      for (const t of extractTraceTags(line)) {
        const entry = ensure(t.id, t.label);
        if (!entry.gdd.some((g) => g.line === i + 1)) {
          entry.gdd.push({ section, line: i + 1, snippet: line.trim().slice(0, 120) });
        }
      }
    }
  }

  for (const idea of parseIdeas(ideasMd)) {
    for (const t of extractTraceTags(`${idea.title || ''}\n${idea.notes || ''}`)) {
      ensure(t.id, t.label).ideas.push({
        id: idea.id,
        title: idea.title,
        category: idea.category,
      });
    }
  }

  const taskBoard = parseTaskBoard(taskMd);
  for (const col of taskBoard.columns) {
    const isDone = /done|complete|finished/i.test(col.name);
    for (const item of col.items) {
      for (const t of extractTraceTags(item.title)) {
        const bucket = ensure(t.id, t.label).tasks;
        (isDone ? bucket.done : bucket.open).push({ title: item.title, column: col.name });
      }
    }
  }

  for (const table of balance.tables || []) {
    for (const row of table.rows || []) {
      const joined = Object.values(row || {}).join(' ');
      for (const t of extractTraceTags(joined)) {
        ensure(t.id, t.label).balance.push({
          table: table.name,
          rowName: row.Name || row.ID || Object.values(row)[0] || 'Row',
        });
      }
    }
  }

  for (const item of board.items || []) {
    const mechText = Array.isArray(item.mechanics)
      ? item.mechanics.map((m) => (String(m).startsWith('#') ? m : `#${m}`)).join(' ')
      : '';
    for (const t of extractTraceTags(`${item.title || ''}\n${item.text || ''}\n${mechText}`)) {
      ensure(t.id, t.label).board.push({
        id: item.id,
        title: item.title || 'Untitled',
        type: item.type || 'room',
      });
    }
  }

  for (const bug of playtest.bugs || []) {
    for (const t of extractTraceTags(`${bug.title || ''}\n${bug.notes || ''}`)) {
      ensure(t.id, t.label).bugs.push({
        id: bug.id,
        title: bug.title,
        severity: bug.severity,
        status: bug.status,
      });
    }
  }

  for (const entry of parseDevlog(devlogMd)) {
    for (const t of extractTraceTags(`${entry.title}\n${entry.body}`)) {
      ensure(t.id, t.label).devlog.push({
        date: entry.date,
        tag: entry.tag,
        title: entry.title,
      });
    }
  }

  const concepts = Array.from(map.values())
    .map((c) => {
      const moduleCount = [
        c.gdd.length > 0,
        c.ideas.length > 0,
        c.tasks.open.length + c.tasks.done.length > 0,
        c.balance.length > 0,
        c.board.length > 0,
        c.bugs.length > 0,
        c.devlog.length > 0,
      ].filter(Boolean).length;
      const totalRefs =
        c.gdd.length +
        c.ideas.length +
        c.tasks.open.length +
        c.tasks.done.length +
        c.balance.length +
        c.board.length +
        c.bugs.length +
        c.devlog.length;
      return { ...c, moduleCount, totalRefs };
    })
    .sort((a, b) => b.moduleCount - a.moduleCount || b.totalRefs - a.totalRefs || a.id.localeCompare(b.id));

  return {
    concepts,
    summary: {
      totalConcepts: concepts.length,
      linkedAcrossModules: concepts.filter((c) => c.moduleCount >= 2).length,
    },
  };
}

// Comprehensive Project Doctor static analysis
export async function runProjectDoctor(rootPath) {
  const [gddMd, stateMd, taskMd, devlogMd, meta, balance, dialogue, board, playtest, git] =
    await Promise.all([
      readTextIfExists(path.join(rootPath, 'GDD.md')),
      readTextIfExists(path.join(rootPath, 'PROJECT_STATE.md')),
      readTextIfExists(path.join(rootPath, 'TASK_BOARD.md')),
      readTextIfExists(path.join(rootPath, 'DEVLOG.md')),
      readProjectMeta(rootPath),
      readBalanceData(rootPath),
      readDialogueData(rootPath),
      readBoardData(rootPath),
      readPlaytestData(rootPath),
      getGitSummary(rootPath),
    ]);

  const findings = [];
  const addFinding = (item) => findings.push(item);

  // 1. GDD Completeness, Missing Design Sections & TBD/TODOs
  const combinedDesign = `${gddMd}\n${stateMd}`.trim();
  const gddWords = gddMd.trim() ? gddMd.trim().split(/\s+/).length : 0;
  const tbdMatches = combinedDesign.match(/\b(TBD|TODO|FIXME)\b/gi) || [];
  const gddLines = gddMd.split(/\r?\n/);
  const emptyHeadings = [];
  for (let i = 0; i < gddLines.length; i += 1) {
    const cur = gddLines[i].trim();
    if (/^#{1,4}\s+/.test(cur)) {
      let j = i + 1;
      while (j < gddLines.length && gddLines[j].trim() === '') j += 1;
      if (j >= gddLines.length || /^#{1,4}\s+/.test(gddLines[j].trim())) {
        emptyHeadings.push(cur.replace(/^#+\s+/, ''));
      }
    }
  }
  const coreSections = [
    { label: 'Core Loop', re: /core\s*(gameplay)?\s*loop/i },
    { label: 'Mechanics', re: /mechanic|system/i },
    { label: 'Art / Audio', re: /art|audio|sfx|sound|visual/i },
  ];
  const missingSections = gddMd
    ? coreSections.filter((s) => !s.re.test(gddMd)).map((s) => s.label)
    : coreSections.map((s) => s.label);

  if (!gddMd.trim() || gddWords < 40) {
    addFinding({
      id: 'gdd-completeness',
      category: 'Design',
      status: 'fail',
      title: 'GDD.md is missing or sparse',
      detail: `${gddWords} words in GDD.md. Add High Concept, Core Loop, and Mechanics.`,
      targetView: 'docs',
      actionLabel: 'Edit GDD',
    });
  } else if (missingSections.length > 0 || emptyHeadings.length > 0) {
    const parts = [];
    if (missingSections.length > 0) parts.push(`Missing sections: ${missingSections.join(', ')}`);
    if (emptyHeadings.length > 0) parts.push(`${emptyHeadings.length} empty heading(s)`);
    addFinding({
      id: 'gdd-completeness',
      category: 'Design',
      status: 'warn',
      title: 'GDD has incomplete sections',
      detail: `${gddWords} words · ${parts.join(' · ')}`,
      targetView: 'docs',
      actionLabel: 'Review GDD',
    });
  } else {
    addFinding({
      id: 'gdd-completeness',
      category: 'Design',
      status: 'pass',
      title: 'GDD core structure complete',
      detail: `${gddWords} words across core design sections.`,
      targetView: 'docs',
      actionLabel: 'Open GDD',
    });
  }

  if (tbdMatches.length > 0) {
    addFinding({
      id: 'gdd-tbd',
      category: 'Design',
      status: tbdMatches.length >= 5 ? 'warn' : 'warn',
      title: `${tbdMatches.length} unresolved TBD/TODO item${tbdMatches.length > 1 ? 's' : ''}`,
      detail: 'Resolve placeholders in GDD.md and PROJECT_STATE.md before locking scope.',
      targetView: 'docs',
      actionLabel: 'Resolve',
    });
  }

  // 2. Sprint Status & Task Distribution
  const taskBoard = parseTaskBoard(taskMd);
  let totalTasks = 0;
  let doneTasks = 0;
  let inProgressTasks = 0;
  for (const col of taskBoard.columns) {
    totalTasks += col.items.length;
    if (/done|complete|finished/i.test(col.name)) doneTasks += col.items.length;
    else if (/progress|doing|active/i.test(col.name)) inProgressTasks += col.items.length;
  }
  const openTasks = Math.max(0, totalTasks - doneTasks);

  const todayStr = new Date().toISOString().slice(0, 10);
  const sprint = meta.sprint || { name: '', goal: '', startDate: '', endDate: '' };
  if (!sprint.name?.trim()) {
    addFinding({
      id: 'sprint-status',
      category: 'Production',
      status: 'warn',
      title: 'No active sprint configured',
      detail: 'Set a sprint name and end date to track milestone deadlines.',
      targetView: 'kanban',
      actionLabel: 'Set Sprint',
    });
  } else if (sprint.endDate && sprint.endDate < todayStr && openTasks > 0) {
    addFinding({
      id: 'sprint-status',
      category: 'Production',
      status: 'fail',
      title: `Sprint "${sprint.name}" is overdue`,
      detail: `Ended ${sprint.endDate} with ${openTasks} open task${openTasks > 1 ? 's' : ''} remaining.`,
      targetView: 'kanban',
      actionLabel: 'Review Sprint',
    });
  } else {
    addFinding({
      id: 'sprint-status',
      category: 'Production',
      status: 'pass',
      title: `Active sprint: ${sprint.name}`,
      detail: sprint.endDate ? `Ends ${sprint.endDate} · ${doneTasks}/${totalTasks} done` : `${doneTasks}/${totalTasks} done`,
      targetView: 'kanban',
      actionLabel: 'Open Board',
    });
  }

  if (totalTasks === 0) {
    addFinding({
      id: 'task-distribution',
      category: 'Production',
      status: 'warn',
      title: 'Kanban board has no tasks',
      detail: 'Break down your GDD into actionable tasks in TASK_BOARD.md.',
      targetView: 'kanban',
      actionLabel: 'Add Tasks',
    });
  } else if (inProgressTasks > 5) {
    addFinding({
      id: 'task-distribution',
      category: 'Production',
      status: 'warn',
      title: `High WIP: ${inProgressTasks} tasks In Progress`,
      detail: `${openTasks} open, ${doneTasks} done. Consider limiting simultaneous WIP.`,
      targetView: 'kanban',
      actionLabel: 'Triage',
    });
  } else {
    addFinding({
      id: 'task-distribution',
      category: 'Production',
      status: 'pass',
      title: `Task distribution healthy (${doneTasks}/${totalTasks} done)`,
      detail: `${inProgressTasks} in progress · ${Math.max(0, openTasks - inProgressTasks)} queued.`,
      targetView: 'kanban',
      actionLabel: 'Board',
    });
  }

  // 3. Git Hygiene
  if (!git.isRepo) {
    addFinding({
      id: 'git-status',
      category: 'Version Control',
      status: 'warn',
      title: 'Git repository not initialized',
      detail: 'Initialize Git to protect GDD, balance tables, and assets with version history.',
      targetView: 'git',
      actionLabel: 'Init Git',
    });
  } else if (git.dirtyCount > 0 || git.ahead > 0) {
    const parts = [];
    if (git.dirtyCount > 0) parts.push(`${git.dirtyCount} uncommitted change${git.dirtyCount > 1 ? 's' : ''}`);
    if (git.ahead > 0) parts.push(`${git.ahead} unpushed commit${git.ahead > 1 ? 's' : ''}`);
    addFinding({
      id: 'git-status',
      category: 'Version Control',
      status: git.dirtyCount >= 15 ? 'fail' : 'warn',
      title: `Git workspace has pending work (${git.branch})`,
      detail: parts.join(' · '),
      targetView: 'git',
      actionLabel: 'Commit / Sync',
    });
  } else {
    addFinding({
      id: 'git-status',
      category: 'Version Control',
      status: 'pass',
      title: `Git clean on ${git.branch}`,
      detail: git.remote ? 'Synced with remote.' : 'Local commits clean (no remote configured).',
      targetView: 'git',
      actionLabel: 'Git Panel',
    });
  }

  // 4. Missing or Broken Asset References
  const referencedAssets = new Set();
  if (meta.coverImage) referencedAssets.add(meta.coverImage);
  for (const p of Object.values(meta.ideaImages || {})) if (p) referencedAssets.add(p);
  for (const p of Object.values(meta.taskImages || {})) if (p) referencedAssets.add(p);
  for (const item of board.items || []) {
    if (item.imagePath) referencedAssets.add(item.imagePath);
    if (item.audioPath) referencedAssets.add(item.audioPath);
    if (item.linkedAsset) referencedAssets.add(item.linkedAsset);
    if (item.linkedSfx) referencedAssets.add(item.linkedSfx);
  }
  const brokenAssets = [];
  for (const rel of referencedAssets) {
    if (/^https?:\/\//i.test(rel)) continue;
    try {
      const full = resolveSafePath(rootPath, rel);
      if (!(await pathExists(full))) brokenAssets.push(rel);
    } catch {
      brokenAssets.push(rel);
    }
  }
  if (brokenAssets.length > 0) {
    addFinding({
      id: 'asset-refs',
      category: 'Assets',
      status: 'fail',
      title: `${brokenAssets.length} broken asset reference${brokenAssets.length > 1 ? 's' : ''}`,
      detail: `Missing on disk: ${brokenAssets.slice(0, 3).join(', ')}${brokenAssets.length > 3 ? '…' : ''}`,
      targetView: 'art',
      actionLabel: 'Inspect Assets',
    });
  }

  // 5. Dialogue Graph Validation
  const dialogueIssues = [];
  for (const g of dialogue.graphs || []) {
    const nodes = Array.isArray(g.nodes) ? g.nodes : [];
    const nodeIds = new Set(nodes.map((n) => n.id));
    if (nodes.length > 0 && (!g.startNodeId || !nodeIds.has(g.startNodeId))) {
      dialogueIssues.push(`${g.name}: invalid start node`);
    }
    const reachable = new Set();
    if (g.startNodeId && nodeIds.has(g.startNodeId)) {
      const queue = [g.startNodeId];
      while (queue.length > 0) {
        const curId = queue.shift();
        if (reachable.has(curId)) continue;
        reachable.add(curId);
        const node = nodes.find((n) => n.id === curId);
        for (const ch of node?.choices || []) {
          if (ch.nextNodeId && nodeIds.has(ch.nextNodeId) && !reachable.has(ch.nextNodeId)) {
            queue.push(ch.nextNodeId);
          }
        }
      }
    }
    for (const node of nodes) {
      if (!String(node.text || '').trim()) {
        dialogueIssues.push(`${g.name}: empty text on node ${node.id}`);
      }
      if (reachable.size > 0 && !reachable.has(node.id)) {
        dialogueIssues.push(`${g.name}: unreachable node "${node.speaker || node.id}"`);
      }
      for (const ch of node.choices || []) {
        if (ch.nextNodeId && !nodeIds.has(ch.nextNodeId)) {
          dialogueIssues.push(`${g.name}: broken link "${ch.label}" -> ${ch.nextNodeId}`);
        }
      }
    }
  }
  if (dialogueIssues.length > 0) {
    addFinding({
      id: 'dialogue-validation',
      category: 'Design',
      status: 'warn',
      title: `${dialogueIssues.length} dialogue graph issue${dialogueIssues.length > 1 ? 's' : ''}`,
      detail: dialogueIssues.slice(0, 2).join(' · '),
      targetView: 'dialogue',
      actionLabel: 'Fix Graph',
    });
  }

  // 6. Balance Configuration Warnings
  const balanceIssues = [];
  const nonNegRe = /(^|[\s_-])(hp|health|damage|dmg|dps|speed|cost|price|cooldown|cd|armor|defense|mana|stamina|weight|xp|level)($|[\s_-])/i;
  const pctRe = /(chance|rate|drop|crit|percent|%)/i;
  for (const tbl of balance.tables || []) {
    if (!tbl.rows || tbl.rows.length === 0) {
      balanceIssues.push(`Empty table "${tbl.name}"`);
      continue;
    }
    const seenIds = new Set();
    for (const row of tbl.rows) {
      const idVal = String(row.ID || '').trim();
      if (idVal) {
        if (seenIds.has(idVal)) balanceIssues.push(`${tbl.name}: duplicate ID "${idVal}"`);
        seenIds.add(idVal);
      }
      for (const col of tbl.columns || []) {
        const raw = String(row[col] || '').trim();
        if (!raw) continue;
        const num = Number(raw.replace(/%$/, ''));
        if (Number.isNaN(num)) continue;
        if (nonNegRe.test(col) && num < 0) {
          balanceIssues.push(`${tbl.name}: negative ${col} (${num})`);
        } else if (pctRe.test(col) && (num < 0 || num > 100)) {
          balanceIssues.push(`${tbl.name}: ${col} out of 0–100 (${num})`);
        }
      }
    }
  }
  if (balanceIssues.length > 0) {
    addFinding({
      id: 'balance-warnings',
      category: 'Systems',
      status: 'warn',
      title: `${balanceIssues.length} balance warning${balanceIssues.length > 1 ? 's' : ''}`,
      detail: balanceIssues.slice(0, 2).join(' · '),
      targetView: 'balance',
      actionLabel: 'Review Balance',
    });
  }

  // 7. Playtest Issues
  const openBugs = (playtest.bugs || []).filter((b) => b.status === 'Open');
  const criticalBugs = openBugs.filter((b) => b.severity === 'Critical' || b.severity === 'High');
  if (criticalBugs.length > 0) {
    addFinding({
      id: 'playtest-bugs',
      category: 'Validation',
      status: 'fail',
      title: `${criticalBugs.length} open Critical/High playtest bug${criticalBugs.length > 1 ? 's' : ''}`,
      detail: `${openBugs.length} total open bugs in PLAYTEST.json.`,
      targetView: 'playtest',
      actionLabel: 'Inspect Bugs',
    });
  } else if (openBugs.length > 0) {
    addFinding({
      id: 'playtest-bugs',
      category: 'Validation',
      status: 'warn',
      title: `${openBugs.length} open playtest bug${openBugs.length > 1 ? 's' : ''}`,
      detail: 'No Critical/High blockers open.',
      targetView: 'playtest',
      actionLabel: 'View Bugs',
    });
  } else {
    addFinding({
      id: 'playtest-bugs',
      category: 'Validation',
      status: 'pass',
      title: 'Zero open playtest bugs',
      detail: `${(playtest.builds || []).length} build(s) logged.`,
      targetView: 'playtest',
      actionLabel: 'Playtest',
    });
  }

  // 8. Recent Development Activity
  const devlogEntries = parseDevlog(devlogMd);
  const latestDevlogDate = devlogEntries[0]?.date || '';
  if (devlogEntries.length === 0) {
    addFinding({
      id: 'recent-activity',
      category: 'Activity',
      status: 'warn',
      title: 'No devlog entries recorded',
      detail: 'Log progress milestones in DEVLOG.md to track development momentum.',
      targetView: 'devlog',
      actionLabel: 'Write Devlog',
    });
  } else {
    const daysAgo = latestDevlogDate
      ? Math.max(0, Math.floor((Date.now() - Date.parse(latestDevlogDate)) / 86400000))
      : 0;
    addFinding({
      id: 'recent-activity',
      category: 'Activity',
      status: daysAgo > 14 ? 'warn' : 'pass',
      title:
        daysAgo > 14
          ? `Last devlog entry was ${daysAgo} days ago`
          : `Recent devlog activity (${latestDevlogDate})`,
      detail: `${devlogEntries.length} total devlog entries.`,
      targetView: 'devlog',
      actionLabel: 'Devlog',
    });
  }

  // Honest weighted score: pass = 100%, warn = 50%, fail = 0%
  const totalChecks = findings.length || 1;
  const points = findings.reduce(
    (sum, f) => sum + (f.status === 'pass' ? 1 : f.status === 'warn' ? 0.5 : 0),
    0
  );
  const score = Math.round((points / totalChecks) * 100);
  const summary = {
    score,
    passCount: findings.filter((f) => f.status === 'pass').length,
    warnCount: findings.filter((f) => f.status === 'warn').length,
    failCount: findings.filter((f) => f.status === 'fail').length,
    totalChecks: findings.length,
    tbdCount: tbdMatches.length,
    brokenAssetCount: brokenAssets.length,
    dialogueIssueCount: dialogueIssues.length,
    balanceWarningCount: balanceIssues.length,
    openBugCount: openBugs.length,
  };

  return { summary, findings, checkedAt: new Date().toISOString() };
}
