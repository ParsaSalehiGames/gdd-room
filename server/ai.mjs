import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { exec, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readEnvMap } from './env.mjs';
import { readProjectFile, resolveSafePath } from './project.mjs';

const execAsync = promisify(exec);
const execFileAsync = promisify(execFile);

async function getApiKey(name) {
  const map = await readEnvMap();
  return (map[name] || process.env[name] || '').trim();
}

export async function testProviderKey(provider) {
  try {
    if (provider === 'gemini') {
      const key = await getApiKey('GEMINI_API_KEY');
      if (!key) return { ok: false, message: 'GEMINI_API_KEY is not set in .env' };
      const url = `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(key)}`;
      const res = await fetch(url);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        return { ok: false, message: data?.error?.message || `HTTP ${res.status}` };
      }
      const count = Array.isArray(data.models) ? data.models.length : 0;
      return { ok: true, message: `Connected (${count} Gemini models available)` };
    }

    if (provider === 'openai') {
      const key = await getApiKey('OPENAI_API_KEY');
      if (!key) return { ok: false, message: 'OPENAI_API_KEY is not set in .env' };
      const res = await fetch('https://api.openai.com/v1/models', {
        headers: { Authorization: `Bearer ${key}` },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        return { ok: false, message: data?.error?.message || `HTTP ${res.status}` };
      }
      const count = Array.isArray(data.data) ? data.data.length : 0;
      return { ok: true, message: `Connected (${count} OpenAI models available)` };
    }

    if (provider === 'anthropic') {
      const key = await getApiKey('ANTHROPIC_API_KEY');
      if (!key) return { ok: false, message: 'ANTHROPIC_API_KEY is not set in .env' };
      const res = await fetch('https://api.anthropic.com/v1/models', {
        headers: {
          'x-api-key': key,
          'anthropic-version': '2023-06-01',
        },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        return { ok: false, message: data?.error?.message || `HTTP ${res.status}` };
      }
      const count = Array.isArray(data.data) ? data.data.length : 0;
      return { ok: true, message: `Connected (${count} Claude models available)` };
    }

    if (provider === 'openrouter') {
      const key = await getApiKey('OPENROUTER_API_KEY');
      if (!key) return { ok: false, message: 'OPENROUTER_API_KEY is not set in .env' };
      const res = await fetch('https://openrouter.ai/api/v1/auth/key', {
        headers: { Authorization: `Bearer ${key}` },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        return { ok: false, message: data?.error?.message || `HTTP ${res.status}` };
      }
      return { ok: true, message: 'Connected to OpenRouter' };
    }

    if (provider === 'ollama') {
      const base = ((await getApiKey('OLLAMA_BASE_URL')) || 'http://127.0.0.1:11434').replace(/\/+$/, '');
      const res = await fetch(`${base}/api/tags`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        return { ok: false, message: data?.error || `HTTP ${res.status}` };
      }
      const count = Array.isArray(data.models) ? data.models.length : 0;
      return { ok: true, message: `Connected to Ollama (${count} local models)` };
    }

    if (provider === 'custom') {
      const base = (await getApiKey('CUSTOM_AI_BASE_URL')).replace(/\/+$/, '');
      if (!base) return { ok: false, message: 'CUSTOM_AI_BASE_URL is not set in .env' };
      const key = await getApiKey('CUSTOM_AI_API_KEY');
      const headers = key ? { Authorization: `Bearer ${key}` } : {};
      const res = await fetch(`${base}/models`, { headers });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        return { ok: false, message: data?.error?.message || `HTTP ${res.status}` };
      }
      const count = Array.isArray(data.data)
        ? data.data.length
        : Array.isArray(data.models)
        ? data.models.length
        : 0;
      return {
        ok: true,
        message: count ? `Connected (${count} models available)` : 'Connected to Custom AI endpoint',
      };
    }

    return { ok: false, message: `Unknown provider: ${provider}` };
  } catch (err) {
    return { ok: false, message: err?.message || 'Connection failed' };
  }
}

function buildSystemPrompt(projectName, engine, contextFiles, rolePrompt) {
  const parts = [
    `You are GDD Room AI Assistant helping a game developer work on "${projectName}" (${engine}).`,
    'Be concrete, direct, and concise.',
  ];

  if (rolePrompt && String(rolePrompt).trim()) {
    parts.push('', '=== ACTIVE ROLE ===', String(rolePrompt).trim());
  }

  parts.push(
    '',
    'When you want to propose creating or updating a file in the project, output a fenced code block in this exact format:',
    '```studiolite-edit path="relative/path/to/file.md"',
    '<full updated file content here>',
    '```',
    '',
    'When you want to suggest running a local shell command in the project folder, output:',
    '```studiolite-cmd',
    '<single command here>',
    '```',
    '',
    'Only include edit/cmd blocks when the user asks for edits, GDD updates, tasks, or commands.',
  );

  if (contextFiles.length > 0) {
    parts.push('', '=== ATTACHED PROJECT FILES ===');
    for (const file of contextFiles) {
      const clipped =
        file.content.length > 24000
          ? file.content.slice(0, 24000) + '\n... [truncated]'
          : file.content;
      parts.push(`\n--- FILE: ${file.path} ---\n${clipped}`);
    }
  }

  return parts.join('\n');
}

export async function parseProposals(rootPath, text) {
  const proposals = [];

  const editRegex = /```studiolite-edit\s+path="([^"]+)"\s*\r?\n([\s\S]*?)```/g;
  let match;
  while ((match = editRegex.exec(text)) !== null) {
    const relPath = match[1].trim();
    const newContent = match[2];
    let oldContent = '';
    let baseRevision = '';
    let isNew = false;
    try {
      const existing = await readProjectFile(rootPath, relPath);
      oldContent = existing.content;
      baseRevision = existing.revision || '';
    } catch {
      isNew = true;
    }
    proposals.push({
      id: `edit-${proposals.length}-${Date.now()}`,
      type: 'edit',
      path: relPath,
      oldContent,
      newContent,
      baseRevision,
      isNew,
    });
  }

  const cmdRegex = /```studiolite-cmd\s*\r?\n([\s\S]*?)```/g;
  while ((match = cmdRegex.exec(text)) !== null) {
    const command = match[1].trim();
    if (command) {
      proposals.push({
        id: `cmd-${proposals.length}-${Date.now()}`,
        type: 'cmd',
        command,
      });
    }
  }

  const cleanText = text
    .replace(editRegex, (_, p) => `*(Proposed edit for \`${p}\` below)*`)
    .replace(cmdRegex, (_, c) => `*(Proposed command \`${c.trim()}\` below)*`)
    .trim();

  return { cleanText, proposals };
}

export async function runAiChat({
  provider,
  model,
  messages,
  contextPaths,
  rolePrompt,
  project,
}) {
  const contextFiles = [];
  for (const relPath of contextPaths || []) {
    try {
      const file = await readProjectFile(project.folderPath, relPath);
      contextFiles.push(file);
    } catch {
      // skip missing files
    }
  }

  const systemPrompt = buildSystemPrompt(
    project.name,
    project.engine || 'Game',
    contextFiles,
    rolePrompt
  );
  let replyText = '';

  if (provider === 'gemini') {
    const key = await getApiKey('GEMINI_API_KEY');
    if (!key) throw new Error('GEMINI_API_KEY is missing. Add it in API Keys (.env).');
    const rawModel = model || 'gemini-3.5-flash-lite';
    const DEPRECATED_GEMINI_ALIASES = {
      'gemini-2.5-flash': 'gemini-3.5-flash-lite',
      'gemini-2.5-flash-lite': 'gemini-3.5-flash-lite',
      'gemini-2.5-pro': 'gemini-3.8-flash',
    };
    const chosenModel = DEPRECATED_GEMINI_ALIASES[rawModel] || rawModel;
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      chosenModel
    )}:generateContent?key=${encodeURIComponent(key)}`;

    const contents = (messages || []).map((m) => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: m.content }],
    }));

    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        system_instruction: { parts: [{ text: systemPrompt }] },
        contents,
      }),
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data?.error?.message || `Gemini API error (${res.status})`);
    }
    const parts = data?.candidates?.[0]?.content?.parts || [];
    replyText = parts.map((p) => p.text || '').join('').trim();
  } else if (provider === 'openai') {
    const key = await getApiKey('OPENAI_API_KEY');
    if (!key) throw new Error('OPENAI_API_KEY is missing. Add it in API Keys (.env).');
    const chosenModel = model || 'gpt-4o-mini';

    const openaiMessages = [
      { role: 'system', content: systemPrompt },
      ...(messages || []).map((m) => ({
        role: m.role === 'assistant' ? 'assistant' : 'user',
        content: m.content,
      })),
    ];

    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${key}`,
      },
      body: JSON.stringify({
        model: chosenModel,
        messages: openaiMessages,
      }),
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data?.error?.message || `OpenAI API error (${res.status})`);
    }
    replyText = data?.choices?.[0]?.message?.content?.trim() || '';
  } else if (provider === 'anthropic') {
    const key = await getApiKey('ANTHROPIC_API_KEY');
    if (!key) throw new Error('ANTHROPIC_API_KEY is missing. Add it in Settings → AI & APIs.');
    const chosenModel = model || 'claude-3-5-sonnet-latest';

    const claudeMessages = (messages || []).map((m) => ({
      role: m.role === 'assistant' ? 'assistant' : 'user',
      content: m.content,
    }));

    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': key,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: chosenModel,
        max_tokens: 4096,
        system: systemPrompt,
        messages: claudeMessages,
      }),
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data?.error?.message || `Anthropic API error (${res.status})`);
    }
    const blocks = Array.isArray(data?.content) ? data.content : [];
    replyText = blocks
      .filter((b) => b.type === 'text')
      .map((b) => b.text || '')
      .join('')
      .trim();
  } else if (provider === 'openrouter') {
    const key = await getApiKey('OPENROUTER_API_KEY');
    if (!key) throw new Error('OPENROUTER_API_KEY is missing. Add it in Settings → AI & APIs.');
    const chosenModel = model || 'openai/gpt-4o-mini';

    const orMessages = [
      { role: 'system', content: systemPrompt },
      ...(messages || []).map((m) => ({
        role: m.role === 'assistant' ? 'assistant' : 'user',
        content: m.content,
      })),
    ];

    const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${key}`,
        'HTTP-Referer': 'https://studiolite.local',
        'X-Title': 'GDD Room',
      },
      body: JSON.stringify({
        model: chosenModel,
        messages: orMessages,
      }),
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data?.error?.message || `OpenRouter API error (${res.status})`);
    }
    replyText = data?.choices?.[0]?.message?.content?.trim() || '';
  } else if (provider === 'ollama') {
    const base = ((await getApiKey('OLLAMA_BASE_URL')) || 'http://127.0.0.1:11434').replace(/\/+$/, '');
    const chosenModel = model || 'llama3.1';

    const ollamaMessages = [
      { role: 'system', content: systemPrompt },
      ...(messages || []).map((m) => ({
        role: m.role === 'assistant' ? 'assistant' : 'user',
        content: m.content,
      })),
    ];

    const res = await fetch(`${base}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: chosenModel,
        messages: ollamaMessages,
      }),
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data?.error?.message || data?.error || `Ollama API error (${res.status})`);
    }
    replyText = data?.choices?.[0]?.message?.content?.trim() || '';
  } else if (provider === 'custom') {
    const base = (await getApiKey('CUSTOM_AI_BASE_URL')).replace(/\/+$/, '');
    if (!base) throw new Error('CUSTOM_AI_BASE_URL is missing. Add it in Settings → AI & APIs.');
    const key = await getApiKey('CUSTOM_AI_API_KEY');
    const chosenModel = model || (await getApiKey('CUSTOM_AI_MODEL')) || 'gpt-4o-mini';

    const customMessages = [
      { role: 'system', content: systemPrompt },
      ...(messages || []).map((m) => ({
        role: m.role === 'assistant' ? 'assistant' : 'user',
        content: m.content,
      })),
    ];

    const headers = { 'Content-Type': 'application/json' };
    if (key) headers.Authorization = `Bearer ${key}`;

    const res = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: chosenModel,
        messages: customMessages,
      }),
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data?.error?.message || `Custom AI API error (${res.status})`);
    }
    replyText = data?.choices?.[0]?.message?.content?.trim() || '';
  } else {
    throw new Error(`Unsupported provider: ${provider}`);
  }

  const { cleanText, proposals } = await parseProposals(project.folderPath, replyText);
  return {
    reply: cleanText || replyText,
    raw: replyText,
    proposals,
    contextCount: contextFiles.length,
  };
}

export async function runLocalCommand(rootPath, command) {
  const clean = String(command || '').trim();
  if (!clean) throw new Error('Command is required');
  try {
    const { stdout, stderr } = await execAsync(clean, {
      cwd: rootPath,
      timeout: 30000,
      maxBuffer: 2 * 1024 * 1024,
      windowsHide: true,
    });
    return { ok: true, exitCode: 0, stdout: stdout.trim(), stderr: stderr.trim() };
  } catch (err) {
    return {
      ok: false,
      exitCode: typeof err.code === 'number' ? err.code : 1,
      stdout: (err.stdout || '').trim(),
      stderr: (err.stderr || err.message || 'Command failed').trim(),
    };
  }
}

function slugify(str) {
  return (
    String(str || 'concept')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 36) || 'concept'
  );
}

export async function generateNanoBananaImage({ rootPath, prompt, model, style, referencePaths }) {
  const key = await getApiKey('GEMINI_API_KEY');
  if (!key) throw new Error('GEMINI_API_KEY is missing. Add it in API Keys (.env).');

  const cleanPrompt = String(prompt || '').trim();
  if (!cleanPrompt) throw new Error('Image prompt is required');

  const chosenModel = model || 'gemini-2.5-flash-image';
  const fullPrompt = style && style !== 'None' ? `${cleanPrompt}. Art style: ${style}.` : cleanPrompt;

  const requestParts = [];
  const refs = Array.isArray(referencePaths) ? referencePaths.slice(0, 4) : [];
  for (const rel of refs) {
    try {
      const fullRef = resolveSafePath(rootPath, String(rel));
      const buf = await fs.readFile(fullRef);
      const ext = path.extname(fullRef).toLowerCase();
      const mimeType =
        ext === '.jpg' || ext === '.jpeg'
          ? 'image/jpeg'
          : ext === '.webp'
          ? 'image/webp'
          : 'image/png';
      requestParts.push({
        inline_data: {
          mime_type: mimeType,
          data: buf.toString('base64'),
        },
      });
    } catch {
      // skip missing reference
    }
  }
  requestParts.push({ text: fullPrompt });

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    chosenModel
  )}:generateContent?key=${encodeURIComponent(key)}`;

  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts: requestParts }],
      generationConfig: { responseModalities: ['IMAGE', 'TEXT'] },
    }),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error?.message || `Nano Banana API error (${res.status})`);
  }

  const parts = data?.candidates?.[0]?.content?.parts || [];
  const imgPart = parts.find((p) => p.inlineData?.data || p.inline_data?.data);
  if (!imgPart) {
    const textReply = parts.map((p) => p.text || '').join(' ').trim();
    throw new Error(textReply || 'Model returned no image data. Try a more visual prompt.');
  }

  const inline = imgPart.inlineData || imgPart.inline_data;
  const mime = inline.mimeType || inline.mime_type || 'image/png';
  const ext = mime.includes('jpeg') || mime.includes('jpg') ? 'jpg' : mime.includes('webp') ? 'webp' : 'png';
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const relPath = `assets/concept-art/${slugify(cleanPrompt)}-${stamp}.${ext}`;
  const fullPath = resolveSafePath(rootPath, relPath);

  await fs.mkdir(path.dirname(fullPath), { recursive: true });
  await fs.writeFile(fullPath, Buffer.from(inline.data, 'base64'));

  return {
    path: relPath,
    mimeType: mime,
    model: chosenModel,
    caption: parts.map((p) => p.text || '').join(' ').trim(),
  };
}

export async function listConceptArt(rootPath) {
  const dir = resolveSafePath(rootPath, 'assets/concept-art');
  try {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    const files = [];
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      if (!/\.(png|jpg|jpeg|webp)$/i.test(entry.name)) continue;
      const full = path.join(dir, entry.name);
      const stat = await fs.stat(full);
      files.push({
        name: entry.name,
        path: `assets/concept-art/${entry.name}`,
        size: stat.size,
        mtimeMs: stat.mtimeMs,
      });
    }
    files.sort((a, b) => b.mtimeMs - a.mtimeMs);
    return files;
  } catch {
    return [];
  }
}

export async function getSyncState(rootPath, extraRelPath) {
  const targets = ['PROJECT_STATE.md', 'GDD.md', 'TASK_BOARD.md', 'IDEAS.md', 'ANTIGRAVITY_HANDOFF.md'];
  if (extraRelPath && !targets.includes(extraRelPath)) targets.push(extraRelPath);
  const mtimes = {};
  for (const rel of targets) {
    try {
      const full = resolveSafePath(rootPath, rel);
      const stat = await fs.stat(full);
      mtimes[rel] = stat.mtimeMs;
    } catch {
      mtimes[rel] = 0;
    }
  }
  return { mtimes };
}

export async function getAntigravityStatus() {
  let installed = false;
  let version = '';
  try {
    const { stdout } = await execFileAsync('agy', ['--version'], {
      windowsHide: true,
      timeout: 5000,
    });
    installed = true;
    version = stdout.trim() || 'installed';
  } catch {
    // agy not on PATH
  }
  const lsAddress = await getApiKey('ANTIGRAVITY_LS_ADDRESS');
  const csrfToken = await getApiKey('ANTIGRAVITY_CSRF_TOKEN');
  return {
    installed,
    version,
    apiConnected: Boolean(lsAddress && csrfToken),
    lsAddress: lsAddress || '',
  };
}

async function callAntigravityApi(method, body) {
  const lsAddress = await getApiKey('ANTIGRAVITY_LS_ADDRESS');
  const csrfToken = await getApiKey('ANTIGRAVITY_CSRF_TOKEN');
  if (!lsAddress || !csrfToken) {
    throw new Error('ANTIGRAVITY_LS_ADDRESS and ANTIGRAVITY_CSRF_TOKEN are not configured.');
  }
  const base = lsAddress.startsWith('http') ? lsAddress : `http://${lsAddress}`;
  const res = await fetch(`${base}/product.v1.ConversationService/${method}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Connect-Protocol-Version': '1',
      'x-antigravity-csrf-token': csrfToken,
    },
    body: JSON.stringify(body || {}),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.message || `Antigravity API error (${res.status})`);
  }
  return data;
}

export async function listAntigravityConversations() {
  const data = await callAntigravityApi('ListConversations', {
    pageSize: 10,
    includeArchived: false,
  });
  return Array.isArray(data.conversations) ? data.conversations : [];
}

export async function createAntigravityConversation({ projectName, folderPath, prompt, model }) {
  const cleanPrompt = String(prompt || '').trim();
  if (!cleanPrompt) throw new Error('Prompt is required');
  const fullPrompt = `Project "${projectName}" at local folder: ${folderPath}\n\n${cleanPrompt}`;
  const data = await callAntigravityApi('CreateConversation', {
    title: `${projectName}: ${cleanPrompt.slice(0, 48)}`,
    model: model || 'flash',
    tags: ['studiolite'],
    prompt: [{ text: fullPrompt }],
  });
  return data.conversation || data;
}

const SEARCHABLE_EXTS = new Set(['.md', '.txt', '.json', '.gd', '.cs', '.ts', '.tsx', '.js', '.mjs', '.cfg', '.tscn']);

export async function searchProjectFiles(rootPath, query) {
  const q = String(query || '').trim().toLowerCase();
  if (!q || q.length < 2) return [];
  const results = [];

  async function walk(dir, depth) {
    if (depth > 4 || results.length >= 30) return;
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (results.length >= 30) break;
      if (entry.isDirectory()) {
        if (
          entry.name.startsWith('.') ||
          ['node_modules', 'Library', 'Temp', 'Binaries', 'Intermediate', 'dist'].includes(entry.name)
        )
          continue;
        await walk(path.join(dir, entry.name), depth + 1);
      } else {
        const ext = path.extname(entry.name).toLowerCase();
        if (!SEARCHABLE_EXTS.has(ext)) continue;
        const full = path.join(dir, entry.name);
        try {
          const stat = await fs.stat(full);
          if (stat.size > 512 * 1024) continue;
          const content = await fs.readFile(full, 'utf8');
          const lines = content.split(/\r?\n/);
          for (let i = 0; i < lines.length; i++) {
            if (lines[i].toLowerCase().includes(q)) {
              results.push({
                path: path.relative(rootPath, full).replace(/\\/g, '/'),
                line: i + 1,
                snippet: lines[i].trim().slice(0, 140),
              });
              break;
            }
          }
        } catch {
          // ignore unreadable file
        }
      }
    }
  }

  await walk(rootPath, 0);
  return results;
}

export async function runAntigravityCli(rootPath, prompt) {
  const clean = String(prompt || '').trim();
  if (!clean) throw new Error('Prompt is required');
  const status = await getAntigravityStatus();
  if (!status.installed) {
    return {
      ok: false,
      installed: false,
      stdout: '',
      stderr: 'Antigravity CLI (agy) is not installed on PATH. Use Direct Workspace Sync or Write Handoff instead.',
    };
  }
  try {
    const { stdout, stderr } = await execFileAsync('agy', [clean], {
      cwd: rootPath,
      windowsHide: true,
      timeout: 60000,
      maxBuffer: 2 * 1024 * 1024,
    });
    return { ok: true, installed: true, stdout: stdout.trim(), stderr: stderr.trim() };
  } catch (err) {
    return {
      ok: false,
      installed: true,
      stdout: (err.stdout || '').trim(),
      stderr: (err.stderr || err.message || 'agy execution failed').trim(),
    };
  }
}

export async function importLatestDownloadImage(rootPath) {
  const downloadsDir = path.join(os.homedir(), 'Downloads');
  const entries = await fs.readdir(downloadsDir, { withFileTypes: true });
  let newest = null;
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    if (!/\.(png|jpe?g|webp|gif)$/i.test(entry.name)) continue;
    const full = path.join(downloadsDir, entry.name);
    const stat = await fs.stat(full);
    if (!newest || stat.mtimeMs > newest.mtimeMs) {
      newest = { name: entry.name, full, mtimeMs: stat.mtimeMs };
    }
  }
  if (!newest) {
    throw new Error('No image files found in your Windows Downloads folder.');
  }
  const safeName = newest.name.replace(/[^a-zA-Z0-9._-]/g, '-');
  const relPath = `assets/concept-art/${Date.now()}-${safeName}`;
  const dest = resolveSafePath(rootPath, relPath);
  await fs.mkdir(path.dirname(dest), { recursive: true });
  await fs.copyFile(newest.full, dest);
  return { path: relPath, originalName: newest.name };
}

export async function suggestGitCommitMessage(rootPath, gitSummary, diffStat) {
  const files = (gitSummary?.changes || []).map((c) => `${c.status} ${c.file}`);
  if (files.length === 0) return { message: 'chore: sync workspace', source: 'local' };

  const prompt = [
    'Write a concise, clear, single-line Git commit message (max 72 chars, conventional commit style like feat:, fix:, docs:, art:, chore:) summarizing these changes. Output ONLY the commit message text, nothing else.',
    '',
    'Changed files:',
    files.slice(0, 40).join('\n'),
    diffStat ? `\nDiff stat:\n${diffStat.slice(0, 1500)}` : '',
  ].join('\n');

  // Try Gemini first if key is set
  const geminiKey = await getApiKey('GEMINI_API_KEY');
  if (geminiKey) {
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${encodeURIComponent(
        geminiKey
      )}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] }),
      });
      const data = await res.json().catch(() => ({}));
      const text = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('').trim();
      if (res.ok && text) {
        return { message: text.replace(/^["'`]+|["'`]+$/g, '').split(/\r?\n/)[0].trim(), source: 'gemini' };
      }
    } catch {
      // fall through
    }
  }

  // Try OpenAI if key is set
  const openaiKey = await getApiKey('OPENAI_API_KEY');
  if (openaiKey) {
    try {
      const res = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${openaiKey}` },
        body: JSON.stringify({
          model: 'gpt-4o-mini',
          messages: [{ role: 'user', content: prompt }],
          max_tokens: 60,
        }),
      });
      const data = await res.json().catch(() => ({}));
      const text = data?.choices?.[0]?.message?.content?.trim();
      if (res.ok && text) {
        return { message: text.replace(/^["'`]+|["'`]+$/g, '').split(/\r?\n/)[0].trim(), source: 'openai' };
      }
    } catch {
      // fall through
    }
  }

  // Deterministic smart local summary (works 100% offline with zero API key!)
  const names = (gitSummary?.changes || []).map((c) => c.file);
  const hasDocs = names.some((f) => f.toLowerCase().endsWith('.md'));
  const hasArt = names.some((f) => /\.(png|jpe?g|webp|svg|aseprite)$/i.test(f));
  const hasCode = names.some((f) => /\.(gd|cs|ts|tsx|js|cpp|h|tscn|unity)$/i.test(f));
  const prefix = hasCode ? 'feat' : hasArt ? 'art' : hasDocs ? 'docs' : 'chore';
  const topNames = names
    .slice(0, 3)
    .map((f) => path.basename(f))
    .join(', ');
  const extra = names.length > 3 ? ` (+${names.length - 3} more)` : '';
  return { message: `${prefix}: update ${topNames}${extra}`, source: 'local' };
}

