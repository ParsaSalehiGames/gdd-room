import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { marked } from 'marked';
import { diffLines } from 'diff';
import {
  Send,
  Paperclip,
  Check,
  X,
  Terminal,
  Trash2,
  KeyRound,
  Sparkles,
  Play,
  History,
  RotateCcw,
  Pin,
  MessageSquarePlus,
  MessageSquare,
  Pencil,
  RefreshCw,
  AlertTriangle,
} from 'lucide-react';
import { api } from '../api';
import { sanitizeHtml } from '../utils/sanitize';
import type {
  AiCmdProposal,
  AiConversationSummary,
  AiEditProposal,
  AiProposal,
  AiProvider,
  ChatMessage,
  CommandResult,
  EnvStatus,
  FileNode,
  FileSnapshot,
} from '../types';

interface Props {
  projectId: string;
  activeFile: string;
  tree: FileNode[];
  envStatus: EnvStatus | null;
  vpsMode?: boolean;
  onOpenSettings: () => void;
  onFileApplied: (relPath: string) => Promise<void>;
}

const DESTRUCTIVE_CMD_RE =
  /\b(rm\s+-|rm\s+|del\s+|rmdir|remove-item|format\s+|mkfs|dd\s+if=|git\s+reset\s+--hard|git\s+clean\s+-[a-z]*f|chmod\s+-R|chown\s+-R|shutdown|reboot|taskkill|kill\s+-9)\b|>\s*\/dev\/|curl\b[^|\n]*\|\s*(sh|bash|powershell)/i;

function isDestructiveCommand(cmd: string): boolean {
  return DESTRUCTIVE_CMD_RE.test(cmd);
}

const PROVIDER_META: Record<
  AiProvider,
  { label: string; models: string[]; supportsCustomModel?: boolean }
> = {
  gemini: {
    label: 'Gemini',
    models: ['gemini-3.5-flash-lite', 'gemini-3.8-flash'],
    supportsCustomModel: true,
  },
  openai: {
    label: 'ChatGPT',
    models: ['gpt-4o-mini', 'gpt-4o', 'o3-mini'],
  },
  anthropic: {
    label: 'Claude',
    models: ['claude-sonnet-4-20250514', 'claude-3-7-sonnet-latest', 'claude-3-5-haiku-latest'],
  },
  openrouter: {
    label: 'OpenRouter',
    models: [
      'anthropic/claude-sonnet-4',
      'openai/gpt-4o-mini',
      'google/gemini-3.5-flash-lite',
      'deepseek/deepseek-chat-v3-0324',
    ],
    supportsCustomModel: true,
  },
  ollama: {
    label: 'Ollama Local',
    models: ['llama3.2', 'qwen2.5-coder:7b', 'mistral', 'gemma3'],
    supportsCustomModel: true,
  },
  custom: {
    label: 'Custom API',
    models: ['gpt-4o-mini', 'deepseek-chat', 'llama-3.3-70b-versatile'],
    supportsCustomModel: true,
  },
};

const PROVIDER_ORDER: AiProvider[] = [
  'gemini',
  'openai',
  'anthropic',
  'openrouter',
  'ollama',
  'custom',
];

type AiRoleId = 'general' | 'designer' | 'reviewer' | 'lore' | 'balance';

const AI_ROLES: Array<{ id: AiRoleId; label: string; badge: string; prompt: string }> = [
  {
    id: 'general',
    label: 'General',
    badge: 'Assistant',
    prompt: '',
  },
  {
    id: 'designer',
    label: 'Game Designer',
    badge: 'Planner',
    prompt:
      'Act as a senior Game Designer (Planner role). Focus on core gameplay loops, player agency, level pacing, risk/reward, and concrete GDD updates. Break ideas into testable tasks.',
  },
  {
    id: 'reviewer',
    label: 'Code Reviewer',
    badge: 'Reviewer',
    prompt:
      'Act as a strict Code & Architecture Reviewer (Judge role). Inspect scripts for bugs, edge cases, performance bottlenecks, null safety, and engine-specific pitfalls (Godot/Unity/Unreal). Give prioritized concrete fixes.',
  },
  {
    id: 'lore',
    label: 'Lore Writer',
    badge: 'Writer',
    prompt:
      'Act as a Narrative & Dialogue Designer. Write crisp, grounded worldbuilding, branching choices, and distinct character voices. Avoid generic clichés and purple prose.',
  },
  {
    id: 'balance',
    label: 'Balance Critic',
    badge: 'Judge',
    prompt:
      'Act as a Game Systems & Economy Balancer (Critic role). Check TTK, DPS, resource sinks/faucets, dominant strategies, and progression curves using explicit math. Flag arbitrary numbers.',
  },
];

function flattenFiles(nodes: FileNode[], prefix = ''): string[] {
  const out: string[] = [];
  for (const n of nodes) {
    const full = prefix ? `${prefix}/${n.name}` : n.name;
    if (n.type === 'dir' && n.children) {
      out.push(...flattenFiles(n.children, full));
    } else if (n.type === 'file') {
      out.push(full);
    }
  }
  return out;
}

function DiffView({ oldContent, newContent }: { oldContent: string; newContent: string }) {
  const parts = useMemo(() => diffLines(oldContent || '', newContent || ''), [oldContent, newContent]);
  return (
    <div className="diff-box">
      {parts.map((part, idx) => {
        const cls = part.added ? 'diff-add' : part.removed ? 'diff-del' : 'diff-same';
        const prefix = part.added ? '+ ' : part.removed ? '- ' : '  ';
        const lines = part.value.replace(/\r?\n$/, '').split(/\r?\n/);
        if (!part.added && !part.removed && lines.length > 6) {
          return (
            <div key={idx} className="diff-fold">
              ... {lines.length} unchanged lines ...
            </div>
          );
        }
        return (
          <div key={idx} className={cls}>
            {lines.map((line, i) => (
              <div key={i} className="diff-line">
                {prefix}
                {line}
              </div>
            ))}
          </div>
        );
      })}
    </div>
  );
}

const ROLE_MODELS_KEY = 'studiolite.aiRoleModels.v1';

interface RoleModelPin {
  provider: AiProvider;
  model: string;
  customModel?: string;
}

const DEPRECATED_GEMINI_MAP: Record<string, string> = {
  'gemini-2.5-flash': 'gemini-3.5-flash-lite',
  'gemini-2.5-flash-lite': 'gemini-3.5-flash-lite',
  'gemini-2.5-pro': 'gemini-3.8-flash',
};

function loadRoleModels(): Partial<Record<AiRoleId, RoleModelPin>> {
  try {
    const raw = localStorage.getItem(ROLE_MODELS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Partial<Record<AiRoleId, RoleModelPin>>;
    for (const pin of Object.values(parsed)) {
      if (pin && pin.provider === 'gemini') {
        if (DEPRECATED_GEMINI_MAP[pin.model]) pin.model = DEPRECATED_GEMINI_MAP[pin.model];
        if (pin.customModel && DEPRECATED_GEMINI_MAP[pin.customModel]) {
          pin.customModel = DEPRECATED_GEMINI_MAP[pin.customModel];
        }
      }
    }
    return parsed;
  } catch {
    return {};
  }
}

export function AiHub({
  projectId,
  activeFile,
  tree,
  envStatus,
  vpsMode = false,
  onOpenSettings,
  onFileApplied,
}: Props) {
  const [provider, setProvider] = useState<AiProvider>('gemini');
  const [roleId, setRoleId] = useState<AiRoleId>('general');
  const [model, setModel] = useState<string>(PROVIDER_META.gemini.models[0]);
  const [customModelInput, setCustomModelInput] = useState<string>('');
  const [discoveredModels, setDiscoveredModels] = useState<
    Partial<Record<AiProvider, { models: string[]; source: 'live' | 'fallback'; note?: string }>>
  >({});
  const [loadingModels, setLoadingModels] = useState(false);

  const [roleModels, setRoleModels] = useState<Partial<Record<AiRoleId, RoleModelPin>>>(() => loadRoleModels());
  const [conversations, setConversations] = useState<AiConversationSummary[]>([]);
  const [activeConvId, setActiveConvId] = useState<string>('');
  const [activeConvTitle, setActiveConvTitle] = useState<string>('');
  const [showConversations, setShowConversations] = useState<boolean>(true);
  const [renamingConv, setRenamingConv] = useState<{ id: string; value: string } | null>(null);

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [retryPayload, setRetryPayload] = useState<ChatMessage[] | null>(null);

  const allFiles = useMemo(() => flattenFiles(tree), [tree]);
  const [selectedContext, setSelectedContext] = useState<string[]>(['GDD.md', 'PROJECT_STATE.md']);
  const [showContextPicker, setShowContextPicker] = useState(false);
  const [contextFilter, setContextFilter] = useState('');

  const [showSnapshots, setShowSnapshots] = useState(false);
  const [snapshots, setSnapshots] = useState<FileSnapshot[]>([]);
  const [restoringSnapId, setRestoringSnapId] = useState('');

  const [showCmdBar, setShowCmdBar] = useState(false);
  const [manualCmd, setManualCmd] = useState('');
  const [manualCmdOut, setManualCmdOut] = useState<CommandResult | null>(null);
  const [runningManualCmd, setRunningManualCmd] = useState(false);
  const [pendingCmdConfirm, setPendingCmdConfirm] = useState<{
    command: string;
    destructive: boolean;
    onConfirm: () => Promise<void>;
  } | null>(null);

  const refreshSnapshots = useCallback(async () => {
    try {
      setSnapshots(await api.listSnapshots(projectId));
    } catch {
      // ignore initial empty
    }
  }, [projectId]);

  const refreshConversations = useCallback(async () => {
    try {
      const list = await api.listAiConversations(projectId);
      setConversations(list);
    } catch {
      setConversations([]);
    }
  }, [projectId]);

  const fetchModelsForProvider = useCallback(async (target: AiProvider, forceRefresh = false) => {
    setLoadingModels(true);
    try {
      const res = await api.listAiModels(target, forceRefresh);
      setDiscoveredModels((prev) => ({
        ...prev,
        [target]: { models: res.models, source: res.source, note: res.note },
      }));
    } catch {
      // fallback to static list
    } finally {
      setLoadingModels(false);
    }
  }, []);

  useEffect(() => {
    setActiveConvId('');
    setActiveConvTitle('');
    setMessages([]);
    setError('');
    setRetryPayload(null);
    void refreshSnapshots();
    void refreshConversations();
  }, [projectId, refreshSnapshots, refreshConversations]);

  useEffect(() => {
    if (!discoveredModels[provider]) {
      void fetchModelsForProvider(provider, false);
    }
  }, [provider, discoveredModels, fetchModelsForProvider]);

  useEffect(() => {
    if (!pendingCmdConfirm) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPendingCmdConfirm(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [pendingCmdConfirm]);

  const activeContext = useMemo(
    () => selectedContext.filter((p) => allFiles.includes(p)),
    [selectedContext, allFiles]
  );

  const providerInfo = PROVIDER_META[provider];
  const providerModels = useMemo(() => {
    const live = discoveredModels[provider]?.models;
    const base = live && live.length > 0 ? live : providerInfo.models;
    return base.includes(model) ? base : [model, ...base];
  }, [discoveredModels, provider, providerInfo.models, model]);
  const modelDiscoverySource = discoveredModels[provider]?.source || 'fallback';
  const effectiveModel =
    providerInfo.supportsCustomModel && customModelInput.trim()
      ? customModelInput.trim()
      : model;

  const isKeySet = (() => {
    switch (provider) {
      case 'gemini':
        return Boolean(envStatus?.GEMINI_API_KEY?.isSet);
      case 'openai':
        return Boolean(envStatus?.OPENAI_API_KEY?.isSet);
      case 'anthropic':
        return Boolean(envStatus?.ANTHROPIC_API_KEY?.isSet);
      case 'openrouter':
        return Boolean(envStatus?.OPENROUTER_API_KEY?.isSet);
      case 'ollama':
        return true;
      case 'custom':
        return Boolean(envStatus?.CUSTOM_AI_BASE_URL?.isSet);
    }
  })();

  const switchProvider = (next: AiProvider) => {
    setProvider(next);
    const defaultCustom =
      next === 'custom' && envStatus?.CUSTOM_AI_MODEL?.value
        ? envStatus.CUSTOM_AI_MODEL.value
        : '';
    setModel(PROVIDER_META[next].models[0]);
    setCustomModelInput(defaultCustom);
    setError('');
  };

  const selectRole = (nextRole: AiRoleId) => {
    setRoleId(nextRole);
    const pinned = roleModels[nextRole];
    if (pinned && PROVIDER_META[pinned.provider]) {
      setProvider(pinned.provider);
      setModel(pinned.model || PROVIDER_META[pinned.provider].models[0]);
      setCustomModelInput(pinned.customModel || '');
    }
  };

  const currentPin = roleModels[roleId];
  const isCurrentPinned =
    Boolean(currentPin) &&
    currentPin?.provider === provider &&
    currentPin?.model === model &&
    (currentPin?.customModel || '') === customModelInput.trim();

  const togglePinRoleModel = () => {
    const next = { ...roleModels };
    if (isCurrentPinned) {
      delete next[roleId];
    } else {
      next[roleId] = {
        provider,
        model,
        customModel: customModelInput.trim() || undefined,
      };
    }
    setRoleModels(next);
    try {
      localStorage.setItem(ROLE_MODELS_KEY, JSON.stringify(next));
    } catch {
      // ignore storage quota
    }
  };

  const [contextSizes, setContextSizes] = useState<Record<string, number>>({});

  const toggleContext = (filePath: string) => {
    setSelectedContext((prev) =>
      prev.includes(filePath) ? prev.filter((p) => p !== filePath) : [...prev, filePath]
    );
  };

  useEffect(() => {
    let active = true;
    const missing = selectedContext.filter((p) => contextSizes[p] === undefined);
    if (missing.length === 0) return;
    Promise.all(
      missing.map(async (p) => {
        try {
          const f = await api.readFile(projectId, p);
          return [p, f.content.length] as const;
        } catch {
          return [p, 0] as const;
        }
      })
    ).then((pairs) => {
      if (!active) return;
      setContextSizes((prev) => {
        const next = { ...prev };
        for (const [p, len] of pairs) next[p] = len;
        return next;
      });
    });
    return () => {
      active = false;
    };
  }, [projectId, selectedContext, contextSizes]);

  const updateProposal = (msgId: string, propId: string, updater: (p: AiProposal) => AiProposal) => {
    setMessages((prev) =>
      prev.map((m) =>
        m.id !== msgId
          ? m
          : {
              ...m,
              proposals: m.proposals?.map((p) => (p.id === propId ? updater(p) : p)),
            }
      )
    );
  };

  const handleApproveEdit = async (msgId: string, prop: AiEditProposal, force = false) => {
    try {
      const roleLabel = AI_ROLES.find((r) => r.id === roleId)?.label || 'AI';
      const res = await api.applyAiEdit(projectId, {
        path: prop.path,
        content: prop.newContent,
        label: `${roleLabel}: ${prop.path.split('/').pop()}`,
        baseRevision: force ? undefined : prop.baseRevision || undefined,
      });
      updateProposal(msgId, prop.id, (p) =>
        p.type === 'edit' ? { ...p, status: 'approved', snapshotId: res.snapshot.id } : p
      );
      await onFileApplied(prop.path);
      await refreshSnapshots();
    } catch (err) {
      const apiErr = err as { status?: number; message?: string };
      if (!force && apiErr.status === 409) {
        const proceed = window.confirm(
          `Conflict detected on "${prop.path}": this file changed on disk after AI generated this edit.\n\nClick OK to force-apply anyway (a backup snapshot will still be saved), or Cancel to abort.`
        );
        if (proceed) {
          await handleApproveEdit(msgId, prop, true);
        }
        return;
      }
      setError((err as Error).message);
    }
  };

  const handleApplyAllEdits = async (msgId: string, edits: AiEditProposal[]) => {
    for (const prop of edits) {
      if (prop.status === 'pending') {
        await handleApproveEdit(msgId, prop);
      }
    }
  };

  const handleRestoreSnapshot = async (snapId: string, msgId?: string, propId?: string) => {
    setRestoringSnapId(snapId);
    setError('');
    try {
      const res = await api.restoreSnapshot(projectId, snapId);
      if (msgId && propId) {
        updateProposal(msgId, propId, (p) =>
          p.type === 'edit' ? { ...p, status: 'rolled_back' } : p
        );
      }
      await onFileApplied(res.path);
      await refreshSnapshots();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setRestoringSnapId('');
    }
  };

  const handleRejectProposal = (msgId: string, propId: string) => {
    updateProposal(msgId, propId, (p) => ({ ...p, status: 'rejected' }));
  };

  const persistConversation = useCallback(
    async (nextMessages: ChatMessage[], convIdOverride?: string) => {
      try {
        const saved = await api.saveAiConversation(projectId, {
          id: convIdOverride || activeConvId || undefined,
          title: activeConvTitle || undefined,
          provider,
          model: effectiveModel,
          roleId,
          contextPaths: activeContext,
          messages: nextMessages,
        });
        setActiveConvId(saved.id);
        setActiveConvTitle(saved.title);
        await refreshConversations();
      } catch {
        // non-blocking persistence error
      }
    },
    [projectId, activeConvId, activeConvTitle, provider, effectiveModel, roleId, activeContext, refreshConversations]
  );

  const handleOpenConversation = async (convId: string) => {
    setError('');
    setRetryPayload(null);
    try {
      const conv = await api.getAiConversation(projectId, convId);
      setActiveConvId(conv.id);
      setActiveConvTitle(conv.title);
      setMessages(Array.isArray(conv.messages) ? conv.messages : []);
      if (conv.provider && PROVIDER_META[conv.provider]) {
        setProvider(conv.provider);
        setModel(conv.model || PROVIDER_META[conv.provider].models[0]);
        setCustomModelInput('');
      }
      if (conv.roleId && AI_ROLES.some((r) => r.id === conv.roleId)) {
        setRoleId(conv.roleId as AiRoleId);
      }
      if (Array.isArray(conv.contextPaths) && conv.contextPaths.length > 0) {
        setSelectedContext(conv.contextPaths);
      }
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const handleNewConversation = () => {
    setActiveConvId('');
    setActiveConvTitle('');
    setMessages([]);
    setError('');
    setRetryPayload(null);
  };

  const handleRenameConversation = async () => {
    if (!renamingConv) return;
    const clean = renamingConv.value.trim();
    const { id } = renamingConv;
    setRenamingConv(null);
    if (!clean) return;
    try {
      const updated = await api.updateAiConversation(projectId, id, { title: clean });
      if (activeConvId === id) setActiveConvTitle(updated.title);
      await refreshConversations();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const handleDeleteConversation = async (convId: string) => {
    try {
      await api.deleteAiConversation(projectId, convId);
      if (activeConvId === convId) {
        handleNewConversation();
      }
      await refreshConversations();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const handleRunProposalCmd = (msgId: string, prop: AiCmdProposal) => {
    if (vpsMode) {
      setError('Local shell command execution is disabled in VPS mode for security.');
      return;
    }
    const destructive = isDestructiveCommand(prop.command);
    setPendingCmdConfirm({
      command: prop.command,
      destructive,
      onConfirm: async () => {
        try {
          const output = await api.runCommand(projectId, prop.command);
          updateProposal(msgId, prop.id, (p) =>
            p.type === 'cmd' ? { ...p, status: 'ran', output } : p
          );
        } catch (err) {
          setError((err as Error).message);
        }
      },
    });
  };

  const sendHistoryToAi = async (historyToSend: ChatMessage[]) => {
    setError('');
    setRetryPayload(null);
    setSending(true);
    try {
      const activeRole = AI_ROLES.find((r) => r.id === roleId);
      const res = await api.aiChat(projectId, {
        provider,
        model: effectiveModel,
        messages: historyToSend.map((m) => ({ role: m.role, content: m.content })),
        contextPaths: activeContext,
        rolePrompt: activeRole?.prompt || undefined,
      });
      const assistantMsg: ChatMessage = {
        id: `a-${Date.now()}`,
        role: 'assistant',
        content: res.reply,
        provider,
        model: effectiveModel,
        proposals: res.proposals.map((p) => ({ ...p, status: 'pending' })),
      };
      const completed = [...historyToSend, assistantMsg];
      setMessages(completed);
      await persistConversation(completed);
    } catch (err) {
      setError((err as Error).message);
      setRetryPayload(historyToSend);
    } finally {
      setSending(false);
    }
  };

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    const prompt = input.trim();
    if (!prompt || sending) return;
    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      content: prompt,
    };
    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);
    setInput('');
    await sendHistoryToAi(nextHistory);
  };

  const handleRunManualCmd = (e: React.FormEvent) => {
    e.preventDefault();
    if (vpsMode) {
      setManualCmdOut({
        ok: false,
        exitCode: 403,
        stdout: '',
        stderr: 'Local shell command execution is disabled in VPS mode for security.',
      });
      return;
    }
    const cmd = manualCmd.trim();
    if (!cmd || runningManualCmd) return;
    const destructive = isDestructiveCommand(cmd);
    setPendingCmdConfirm({
      command: cmd,
      destructive,
      onConfirm: async () => {
        setRunningManualCmd(true);
        try {
          const res = await api.runCommand(projectId, cmd);
          setManualCmdOut(res);
        } catch (err) {
          setManualCmdOut({ ok: false, exitCode: 1, stdout: '', stderr: (err as Error).message });
        } finally {
          setRunningManualCmd(false);
        }
      },
    });
  };

  return (
    <div className="ai-studio-wrap">
      <div className="ai-toolbar">
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {PROVIDER_ORDER.map((p) => (
            <button
              key={p}
              className={`btn sm ${provider === p ? 'primary' : ''}`}
              onClick={() => switchProvider(p)}
            >
              {p === 'gemini' && <Sparkles size={13} />}
              {PROVIDER_META[p].label}
            </button>
          ))}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <button
            type="button"
            className={`btn sm ${showConversations ? 'primary' : 'ghost'}`}
            aria-label="Toggle conversation history"
            title="Toggle conversation history"
            onClick={() => setShowConversations((v) => !v)}
          >
            <MessageSquare size={13} /> Chats ({conversations.length})
          </button>
          <button
            type="button"
            className="btn sm"
            title="Start a new conversation"
            onClick={handleNewConversation}
          >
            <MessageSquarePlus size={13} /> New
          </button>
          <select
            className="select"
            aria-label="Select AI model"
            style={{ padding: '5px 8px', fontSize: 12, width: 195 }}
            value={model}
            onChange={(e) => {
              setModel(e.target.value);
              setCustomModelInput('');
            }}
          >
            {providerModels.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="btn ghost sm"
            aria-label="Refresh available models"
            title={
              modelDiscoverySource === 'live'
                ? 'Live models discovered from provider (click to refresh)'
                : 'Using fallback model list (click to retry discovery)'
            }
            disabled={loadingModels}
            onClick={() => void fetchModelsForProvider(provider, true)}
          >
            <RefreshCw size={12} />
          </button>
          {providerInfo.supportsCustomModel && (
            <input
              className="input"
              aria-label="Custom model ID"
              style={{ padding: '5px 8px', fontSize: 12, width: 165 }}
              placeholder="Or custom model..."
              value={customModelInput}
              onChange={(e) => setCustomModelInput(e.target.value)}
              title="Override dropdown with any model ID"
            />
          )}
          {isKeySet ? (
            <span className="badge green">
              {provider === 'ollama'
                ? envStatus?.OLLAMA_BASE_URL?.isSet
                  ? 'Ollama Ready'
                  : 'Local Ollama'
                : modelDiscoverySource === 'live'
                ? 'Connected · Live'
                : 'Connected'}
            </span>
          ) : (
            <button type="button" className="btn sm" style={{ color: 'var(--amber)' }} onClick={onOpenSettings}>
              <KeyRound size={12} /> Configure
            </button>
          )}
          <button
            type="button"
            className={`btn sm ${isCurrentPinned ? 'primary' : 'ghost'}`}
            title={
              isCurrentPinned
                ? `Pinned ${providerInfo.label} (${effectiveModel}) to ${AI_ROLES.find((r) => r.id === roleId)?.label} (click to unpin)`
                : `Pin ${providerInfo.label} (${effectiveModel}) to ${AI_ROLES.find((r) => r.id === roleId)?.label}`
            }
            onClick={togglePinRoleModel}
          >
            <Pin size={12} /> {isCurrentPinned ? 'Pinned' : 'Pin'}
          </button>
          <button
            type="button"
            className={`btn sm ${showSnapshots ? 'primary' : 'ghost'}`}
            aria-label="AI Edit Snapshots and Rollback"
            title="AI Edit Snapshots & Rollback"
            onClick={() => {
              setShowSnapshots((v) => !v);
              void refreshSnapshots();
            }}
          >
            <History size={13} /> {snapshots.length > 0 ? snapshots.length : ''}
          </button>
          {!vpsMode && (
            <button
              type="button"
              className={`btn sm ${showCmdBar ? 'primary' : 'ghost'}`}
              aria-label="Local command runner"
              title="Local command runner"
              onClick={() => setShowCmdBar((v) => !v)}
            >
              <Terminal size={13} />
            </button>
          )}
          {messages.length > 0 && (
            <button
              type="button"
              className="btn ghost sm"
              aria-label="Clear current chat"
              title="Clear chat"
              onClick={handleNewConversation}
            >
              <Trash2 size={13} />
            </button>
          )}
        </div>
      </div>

      {showConversations && (
        <div className="panel-box ai-conv-strip" style={{ padding: 10, gap: 8 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <strong style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
              Saved Conversations ({conversations.length})
            </strong>
            <button type="button" className="btn ghost sm" onClick={handleNewConversation}>
              <MessageSquarePlus size={12} /> New Thread
            </button>
          </div>
          {conversations.length === 0 ? (
            <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
              Conversations are automatically saved per project in <code>.studiolite/ai-chats/</code>.
            </div>
          ) : (
            <div style={{ display: 'flex', gap: 8, overflowX: 'auto', paddingBottom: 4 }}>
              {conversations.map((c) => {
                const isActive = c.id === activeConvId;
                return (
                  <div
                    key={c.id}
                    style={{
                      minWidth: 210,
                      maxWidth: 260,
                      flexShrink: 0,
                      padding: '7px 10px',
                      borderRadius: 8,
                      border: `1px solid ${isActive ? 'var(--accent)' : 'var(--border)'}`,
                      background: isActive ? 'var(--accent-soft)' : 'var(--bg-elevated)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 4,
                      cursor: 'pointer',
                    }}
                    onClick={() => void handleOpenConversation(c.id)}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                      {renamingConv?.id === c.id ? (
                        <input
                          className="input"
                          style={{ padding: '2px 6px', fontSize: 12 }}
                          value={renamingConv.value}
                          onClick={(e) => e.stopPropagation()}
                          onChange={(e) => setRenamingConv({ id: c.id, value: e.target.value })}
                          onBlur={() => void handleRenameConversation()}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') void handleRenameConversation();
                            if (e.key === 'Escape') setRenamingConv(null);
                          }}
                          autoFocus
                        />
                      ) : (
                        <span
                          style={{
                            fontSize: 12.5,
                            fontWeight: 600,
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {c.title}
                        </span>
                      )}
                      <div style={{ display: 'flex', gap: 2, flexShrink: 0 }}>
                        <button
                          type="button"
                          className="btn ghost sm"
                          aria-label={`Rename ${c.title}`}
                          style={{ padding: 2 }}
                          onClick={(e) => {
                            e.stopPropagation();
                            setRenamingConv({ id: c.id, value: c.title });
                          }}
                        >
                          <Pencil size={11} />
                        </button>
                        <button
                          type="button"
                          className="btn ghost danger sm"
                          aria-label={`Delete ${c.title}`}
                          style={{ padding: 2 }}
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleDeleteConversation(c.id);
                          }}
                        >
                          <Trash2 size={11} />
                        </button>
                      </div>
                    </div>
                    <div style={{ fontSize: 10.5, color: 'var(--text-muted)', display: 'flex', justifyContent: 'space-between', gap: 6 }}>
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {PROVIDER_META[c.provider]?.label || c.provider} · {c.model || 'default'}
                      </span>
                      <span style={{ flexShrink: 0 }}>
                        {new Date(c.updatedAt).toLocaleDateString([], { month: 'short', day: 'numeric' })}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
        <span style={{ fontSize: 11.5, color: 'var(--text-muted)', marginRight: 2 }}>Role:</span>
        {AI_ROLES.map((role) => {
          const pinned = roleModels[role.id];
          return (
            <button
              key={role.id}
              className={`pill-filter ${roleId === role.id ? 'active' : ''}`}
              style={{ padding: '3px 10px', fontSize: 12 }}
              onClick={() => selectRole(role.id)}
              title={`${role.prompt || 'Balanced general assistant'}${pinned ? `\nPinned: ${PROVIDER_META[pinned.provider]?.label} (${pinned.customModel || pinned.model})` : ''}`}
            >
              {role.label}
              {role.id !== 'general' && (
                <span style={{ fontSize: 10, opacity: 0.65 }}>{role.badge}</span>
              )}
              {pinned && (
                <span style={{ fontSize: 9.5, opacity: 0.85, color: roleId === role.id ? 'inherit' : 'var(--accent)' }}>
                  · {PROVIDER_META[pinned.provider]?.label}
                </span>
              )}
            </button>
          );
        })}
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <button className="btn sm" onClick={() => setShowContextPicker((v) => !v)}>
          <Paperclip size={13} /> Project Context ({activeContext.length} files)
        </button>
        {activeContext.length > 0 && (() => {
          const totalChars = activeContext.reduce((acc, p) => acc + (contextSizes[p] || 0), 0);
          const estTokens = Math.ceil(totalChars / 4);
          const budgetClass = estTokens > 32000 ? 'red' : estTokens > 12000 ? 'amber' : 'green';
          const tokLabel = estTokens >= 1000 ? `~${(estTokens / 1000).toFixed(1)}k tok` : `~${estTokens} tok`;
          return (
            <span
              className={`badge ${budgetClass}`}
              title={`Context files (${totalChars.toLocaleString()} chars):\n${activeContext.join('\n')}`}
              style={{ fontSize: 11 }}
            >
              {tokLabel}
            </span>
          );
        })()}
        {activeFile && !activeContext.includes(activeFile) && (
          <button className="btn ghost sm" onClick={() => toggleContext(activeFile)}>
            + Attach {activeFile.split('/').pop()}
          </button>
        )}
      </div>

      {showContextPicker && (
        <div className="panel-box" style={{ padding: 10, gap: 8 }}>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <input
              className="input"
              aria-label="Filter project context files"
              style={{ flex: 1, minWidth: 160, padding: '4px 8px', fontSize: 12 }}
              placeholder="Filter files..."
              value={contextFilter}
              onChange={(e) => setContextFilter(e.target.value)}
            />
            <button
              type="button"
              className="btn ghost sm"
              onClick={() => setSelectedContext(['GDD.md', 'PROJECT_STATE.md'].filter((f) => allFiles.includes(f)))}
            >
              Core Docs
            </button>
            <button type="button" className="btn ghost sm" onClick={() => setSelectedContext([])}>
              Clear All
            </button>
          </div>
          <div className="ai-context-picker" style={{ border: 'none', padding: 0, background: 'transparent' }}>
            {allFiles.length === 0 ? (
              <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>No files in project.</div>
            ) : (
              allFiles
                .filter((f) => !contextFilter.trim() || f.toLowerCase().includes(contextFilter.trim().toLowerCase()))
                .slice(0, 60)
                .map((f) => (
                  <label key={f} className="context-item">
                    <input
                      type="checkbox"
                      checked={activeContext.includes(f)}
                      onChange={() => toggleContext(f)}
                    />
                    <span>{f}</span>
                  </label>
                ))
            )}
          </div>
        </div>
      )}

      {showSnapshots && (
        <div className="panel-box" style={{ padding: 12, gap: 8, maxHeight: 200, overflowY: 'auto' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <strong style={{ fontSize: 12.5, display: 'flex', alignItems: 'center', gap: 6 }}>
              <History size={13} /> AI Edit Snapshots ({snapshots.length})
            </strong>
            <button className="btn ghost sm" onClick={() => setShowSnapshots(false)}>
              <X size={13} />
            </button>
          </div>
          {snapshots.length === 0 ? (
            <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
              Snapshots are created automatically every time you approve an AI file edit.
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {snapshots.map((snap) => (
                <div
                  key={snap.id}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                    padding: '6px 8px',
                    borderRadius: 8,
                    background: 'var(--bg-subtle)',
                    fontSize: 12,
                  }}
                >
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontFamily: 'var(--font-mono)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {snap.isNew ? '[NEW] ' : ''}
                      {snap.path}
                    </div>
                    <div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                      {snap.label} · {new Date(snap.createdAt).toLocaleTimeString()}
                      {snap.restoredAt ? ' · Restored' : ''}
                    </div>
                  </div>
                  <button
                    className="btn ghost sm"
                    disabled={restoringSnapId === snap.id}
                    onClick={() => handleRestoreSnapshot(snap.id)}
                    title={snap.isNew ? 'Delete newly created file' : 'Restore previous file content'}
                  >
                    <RotateCcw size={12} /> {restoringSnapId === snap.id ? '...' : 'Restore'}
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {showCmdBar && (
        <div className="panel-box" style={{ padding: 12 }}>
          <form onSubmit={handleRunManualCmd} style={{ display: 'flex', gap: 6 }}>
            <input
              className="input"
              style={{ padding: '5px 8px', fontSize: 12, fontFamily: 'var(--font-mono)' }}
              placeholder="Run local command in project folder..."
              value={manualCmd}
              onChange={(e) => setManualCmd(e.target.value)}
            />
            <button className="btn primary sm" type="submit" disabled={runningManualCmd}>
              <Play size={12} />
            </button>
          </form>
          {manualCmdOut && (
            <pre className="git-output" style={{ margin: '6px 0 0 0', maxHeight: 110 }}>
              {`[exit ${manualCmdOut.exitCode}]\n${[manualCmdOut.stdout, manualCmdOut.stderr].filter(Boolean).join('\n') || '(no output)'}`}
            </pre>
          )}
        </div>
      )}

      <div className="ai-messages">
        {messages.length === 0 && (
          <div className="empty-state" style={{ padding: '28px 20px' }}>
            <p style={{ margin: '0 0 6px 0', color: 'var(--text-primary)', fontWeight: 600 }}>
              {providerInfo.label} Workspace Assistant
            </p>
            <p style={{ margin: 0, fontSize: 12.5 }}>
              Attach your GDD or scripts above and ask to review mechanics, generate tasks, or propose file edits with Approve/Reject Diff.
            </p>
          </div>
        )}

        {messages.map((msg) => (
          <div key={msg.id} className={`chat-msg ${msg.role}`}>
            <div className="chat-msg-meta">
              {msg.role === 'user'
                ? 'You'
                : `${msg.provider ? PROVIDER_META[msg.provider].label : 'AI'} · ${msg.model}`}
            </div>
            <div
              className="chat-msg-body"
              dangerouslySetInnerHTML={{
                __html: sanitizeHtml(marked.parse(msg.content || '', { async: false }) as string),
              }}
            />
            {msg.role === 'assistant' && !sending && (
              <div style={{ display: 'flex', gap: 6, marginTop: 8, flexWrap: 'wrap' }}>
                <button
                  className="btn ghost sm"
                  style={{ fontSize: 11, padding: '2px 7px' }}
                  onClick={() => {
                    selectRole('reviewer');
                    setInput(`Review this proposal strictly for bugs, edge cases, and architectural flaws:\n\n${msg.content.slice(0, 1200)}`);
                  }}
                >
                  Pass to Code Reviewer
                </button>
                <button
                  className="btn ghost sm"
                  style={{ fontSize: 11, padding: '2px 7px' }}
                  onClick={() => {
                    selectRole('balance');
                    setInput(`Critique this design for balance, dominant strategies, and player friction:\n\n${msg.content.slice(0, 1200)}`);
                  }}
                >
                  Critique with Balance Judge
                </button>
              </div>
            )}

            {(() => {
              const pendingEdits = (msg.proposals || []).filter(
                (p): p is AiEditProposal => p.type === 'edit' && p.status === 'pending'
              );
              if (pendingEdits.length < 2) return null;
              return (
                <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 8 }}>
                  <button
                    className="btn primary sm"
                    onClick={() => handleApplyAllEdits(msg.id, pendingEdits)}
                  >
                    <Check size={12} /> Apply All ({pendingEdits.length} edits with snapshots)
                  </button>
                </div>
              );
            })()}

            {msg.proposals?.map((prop) => {
              if (prop.type === 'edit') {
                return (
                  <div key={prop.id} className="proposal-card">
                    <div className="proposal-header">
                      <span style={{ fontFamily: 'var(--font-mono)', fontSize: 12 }}>
                        {prop.isNew ? 'NEW ' : 'EDIT '}
                        <strong>{prop.path}</strong>
                      </span>
                      {prop.status === 'pending' ? (
                        <div style={{ display: 'flex', gap: 4 }}>
                          <button
                            className="btn primary sm"
                            onClick={() => handleApproveEdit(msg.id, prop)}
                          >
                            <Check size={12} /> Approve
                          </button>
                          <button
                            className="btn ghost danger sm"
                            onClick={() => handleRejectProposal(msg.id, prop.id)}
                          >
                            <X size={12} /> Reject
                          </button>
                        </div>
                      ) : prop.status === 'approved' ? (
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                          <span className="badge green">Applied</span>
                          {prop.snapshotId && (
                            <button
                              className="btn ghost sm"
                              style={{ fontSize: 11, padding: '2px 7px' }}
                              disabled={restoringSnapId === prop.snapshotId}
                              onClick={() =>
                                handleRestoreSnapshot(prop.snapshotId!, msg.id, prop.id)
                              }
                              title="Rollback this file to before the AI edit"
                            >
                              <RotateCcw size={11} /> Rollback
                            </button>
                          )}
                        </div>
                      ) : prop.status === 'rolled_back' ? (
                        <span className="badge amber">Rolled back</span>
                      ) : (
                        <span className="badge red">Rejected</span>
                      )}
                    </div>
                    <DiffView oldContent={prop.oldContent} newContent={prop.newContent} />
                  </div>
                );
              }

              return (
                <div key={prop.id} className="proposal-card">
                  <div className="proposal-header">
                    <code style={{ fontSize: 12 }}>{prop.command}</code>
                    {prop.status === 'pending' ? (
                      <div style={{ display: 'flex', gap: 4 }}>
                        <button
                          className="btn primary sm"
                          onClick={() => handleRunProposalCmd(msg.id, prop)}
                        >
                          <Play size={12} /> Run
                        </button>
                        <button
                          className="btn ghost danger sm"
                          onClick={() => handleRejectProposal(msg.id, prop.id)}
                        >
                          <X size={12} />
                        </button>
                      </div>
                    ) : (
                      <span className={`badge ${prop.status === 'ran' ? 'green' : 'red'}`}>
                        {prop.status === 'ran' ? 'Executed' : 'Dismissed'}
                      </span>
                    )}
                  </div>
                  {prop.output && (
                    <pre className="git-output" style={{ margin: '6px 0 0 0', maxHeight: 120 }}>
                      {[prop.output.stdout, prop.output.stderr].filter(Boolean).join('\n') || '(no output)'}
                    </pre>
                  )}
                </div>
              );
            })}
          </div>
        ))}

        {error && (
          <div className="error-banner" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
            <span>{error}</span>
            {retryPayload && (
              <button
                type="button"
                className="btn sm"
                disabled={sending}
                onClick={() => void sendHistoryToAi(retryPayload)}
              >
                <RefreshCw size={12} /> Retry
              </button>
            )}
          </div>
        )}
      </div>

      <form className="ai-input-bar" onSubmit={handleSend}>
        <textarea
          className="textarea"
          dir="auto"
          rows={2}
          placeholder={`Ask ${providerInfo.label} (${effectiveModel}) about this game...`}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              handleSend(e);
            }
          }}
        />
        <button className="btn primary" type="submit" disabled={sending || !input.trim()}>
          <Send size={14} /> {sending ? '...' : 'Send'}
        </button>
      </form>

      {pendingCmdConfirm && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="cmd-confirm-title"
          onClick={() => setPendingCmdConfirm(null)}
        >
          <div className="modal-card" style={{ maxWidth: 520 }} onClick={(e) => e.stopPropagation()}>
            <h2 id="cmd-confirm-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              {pendingCmdConfirm.destructive ? (
                <AlertTriangle size={18} style={{ color: 'var(--red)' }} />
              ) : (
                <Terminal size={18} style={{ color: 'var(--accent)' }} />
              )}
              {pendingCmdConfirm.destructive ? 'Destructive Command Warning' : 'Confirm Local Command'}
            </h2>
            <p style={{ margin: 0, fontSize: 13, color: 'var(--text-secondary)' }}>
              {pendingCmdConfirm.destructive
                ? 'This command matches a potentially destructive pattern and may delete or overwrite files in your project folder. Review it carefully before executing.'
                : 'Review the exact shell command before running it inside your project directory:'}
            </p>
            <pre className="git-output" style={{ margin: 0, whiteSpace: 'pre-wrap', wordBreak: 'break-all' }}>
              {pendingCmdConfirm.command}
            </pre>
            <div className="modal-actions">
              <button type="button" className="btn" onClick={() => setPendingCmdConfirm(null)}>
                Cancel
              </button>
              <button
                type="button"
                className={`btn ${pendingCmdConfirm.destructive ? 'danger' : 'primary'}`}
                style={
                  pendingCmdConfirm.destructive
                    ? { background: 'var(--red)', color: '#fff', borderColor: 'transparent' }
                    : undefined
                }
                onClick={async () => {
                  const fn = pendingCmdConfirm.onConfirm;
                  setPendingCmdConfirm(null);
                  await fn();
                }}
              >
                <Play size={13} /> {pendingCmdConfirm.destructive ? 'I Understand — Run Anyway' : 'Run Command'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
