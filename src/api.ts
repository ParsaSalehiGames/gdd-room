import type {
  AiConversation,
  AiConversationSummary,
  AiModelDiscoveryResult,
  AiProposal,
  AiProvider,
  AntigravityConversation,
  AntigravityStatus,
  AudioAsset,
  AuthState,
  AuthUser,
  BalanceData,
  BoardData,
  BoardItem,
  BoardLink,
  BoardNoteComment,
  CommandResult,
  ConceptArtAsset,
  DevlogEntry,
  DialogueData,
  EnvStatus,
  FileNode,
  FileSnapshot,
  GitActionResult,
  GitSummary,
  IdeaItem,
  PlaytestData,
  ProjectDoctorReport,
  ProjectMeta,
  ProjectSummary,
  ProjectVisibility,
  SearchMatch,
  TaskBoard,
  TraceabilityReport,
  TrashedAsset,
} from './types';

export interface ApiError extends Error {
  status?: number;
  data?: Record<string, unknown>;
}

async function request<T>(url: string, options?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(options?.headers || {}) },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err: ApiError = new Error(data.error || `Request failed (${res.status})`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data as T;
}

export const api = {
  getAuthMe: () => request<AuthState>('/api/auth/me'),
  register: (payload: { username: string; password: string; displayName: string }) =>
    request<{ user: AuthUser }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  login: (payload: { username: string; password: string }) =>
    request<{ user: AuthUser }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  logout: () => request<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),
  listUsers: () => request<AuthUser[]>('/api/auth/users'),

  getEnv: () => request<EnvStatus>('/api/env'),
  saveEnv: (updates: Partial<Record<keyof EnvStatus, string>>) =>
    request<EnvStatus>('/api/env', { method: 'PUT', body: JSON.stringify(updates) }),
  testEnv: (provider: AiProvider) =>
    request<{ ok: boolean; message: string }>('/api/env/test', {
      method: 'POST',
      body: JSON.stringify({ provider }),
    }),

  listProjects: () => request<ProjectSummary[]>('/api/projects'),
  openProject: (payload: { folderPath: string; name?: string }) =>
    request<ProjectSummary>('/api/projects/open', { method: 'POST', body: JSON.stringify(payload) }),
  createProject: (payload: {
    name: string;
    folderPath: string;
    engine: string;
    pitch?: string;
    visibility?: ProjectVisibility;
  }) =>
    request<ProjectSummary>('/api/projects/create', { method: 'POST', body: JSON.stringify(payload) }),
  removeProject: (id: string) =>
    request<{ removed: boolean }>(`/api/projects/${id}`, { method: 'DELETE' }),
  setProjectVisibility: (id: string, visibility: ProjectVisibility) =>
    request<ProjectSummary>(`/api/projects/${id}/visibility`, {
      method: 'PUT',
      body: JSON.stringify({ visibility }),
    }),
  addProjectMember: (
    id: string,
    payload: { username: string; role: 'owner' | 'editor' | 'viewer' }
  ) =>
    request<ProjectSummary>(`/api/projects/${id}/members`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  removeProjectMember: (id: string, userId: string) =>
    request<ProjectSummary>(`/api/projects/${id}/members/${userId}`, { method: 'DELETE' }),

  getProjectSummary: (id: string) => request<ProjectSummary>(`/api/projects/${id}/summary`),
  getTraceability: (id: string) => request<TraceabilityReport>(`/api/projects/${id}/traceability`),
  getProjectDoctor: (id: string) => request<ProjectDoctorReport>(`/api/projects/${id}/doctor`),
  getFileTree: (id: string) => request<FileNode[]>(`/api/projects/${id}/tree`),
  readFile: (id: string, filePath: string) =>
    request<{ path: string; content: string; revision?: string }>(
      `/api/projects/${id}/file?path=${encodeURIComponent(filePath)}`
    ),
  writeFile: (id: string, filePath: string, content: string, baseRevision?: string) =>
    request<{ path: string; saved: boolean; revision?: string }>(`/api/projects/${id}/file`, {
      method: 'PUT',
      body: JSON.stringify(
        baseRevision ? { path: filePath, content, baseRevision } : { path: filePath, content }
      ),
    }),

  getTasks: (id: string) => request<TaskBoard>(`/api/projects/${id}/tasks`),
  saveTasks: (id: string, board: TaskBoard) =>
    request<{ saved: boolean; board: TaskBoard }>(`/api/projects/${id}/tasks`, {
      method: 'PUT',
      body: JSON.stringify(board),
    }),

  getIdeas: (id: string) => request<IdeaItem[]>(`/api/projects/${id}/ideas`),
  saveIdeas: (id: string, ideas: IdeaItem[]) =>
    request<{ saved: boolean; ideas: IdeaItem[] }>(`/api/projects/${id}/ideas`, {
      method: 'PUT',
      body: JSON.stringify(ideas),
    }),

  getGit: (id: string) => request<GitSummary>(`/api/projects/${id}/git`),
  gitInit: (id: string) => request<GitActionResult>(`/api/projects/${id}/git/init`, { method: 'POST' }),
  gitSetRemote: (id: string, url: string) =>
    request<GitActionResult>(`/api/projects/${id}/git/remote`, {
      method: 'POST',
      body: JSON.stringify({ url }),
    }),
  gitCommit: (id: string, message: string) =>
    request<GitActionResult>(`/api/projects/${id}/git/commit`, {
      method: 'POST',
      body: JSON.stringify({ message }),
    }),
  gitSuggestCommit: (id: string) =>
    request<{ message: string; source: string }>(`/api/projects/${id}/git/suggest-commit`, {
      method: 'POST',
    }),
  gitPull: (id: string) => request<GitActionResult>(`/api/projects/${id}/git/pull`, { method: 'POST' }),
  gitPush: (id: string) => request<GitActionResult>(`/api/projects/${id}/git/push`, { method: 'POST' }),
  gitBranch: (id: string, name: string, create = false) =>
    request<GitActionResult>(`/api/projects/${id}/git/branch`, {
      method: 'POST',
      body: JSON.stringify({ name, create }),
    }),

  listAiModels: (provider: AiProvider, refresh = false) =>
    request<AiModelDiscoveryResult>(
      `/api/ai/models?provider=${encodeURIComponent(provider)}${refresh ? '&refresh=1' : ''}`
    ),

  listAiConversations: (id: string) =>
    request<AiConversationSummary[]>(`/api/projects/${id}/ai/conversations`),

  getAiConversation: (id: string, convId: string) =>
    request<AiConversation>(`/api/projects/${id}/ai/conversations/${encodeURIComponent(convId)}`),

  saveAiConversation: (
    id: string,
    payload: {
      id?: string;
      title?: string;
      provider: AiProvider;
      model: string;
      roleId?: string;
      contextPaths?: string[];
      messages: Array<{
        id: string;
        role: 'user' | 'assistant';
        content: string;
        provider?: AiProvider;
        model?: string;
        proposals?: AiProposal[];
      }>;
    }
  ) =>
    request<AiConversation>(`/api/projects/${id}/ai/conversations`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateAiConversation: (
    id: string,
    convId: string,
    updates: { title?: string; provider?: AiProvider; model?: string }
  ) =>
    request<AiConversation>(
      `/api/projects/${id}/ai/conversations/${encodeURIComponent(convId)}`,
      { method: 'PATCH', body: JSON.stringify(updates) }
    ),

  deleteAiConversation: (id: string, convId: string) =>
    request<{ deleted: boolean; id: string }>(
      `/api/projects/${id}/ai/conversations/${encodeURIComponent(convId)}`,
      { method: 'DELETE' }
    ),

  aiChat: (
    id: string,
    payload: {
      provider: AiProvider;
      model: string;
      messages: Array<{ role: 'user' | 'assistant'; content: string }>;
      contextPaths: string[];
      rolePrompt?: string;
    }
  ) =>
    request<{ reply: string; raw: string; proposals: AiProposal[]; contextCount: number }>(
      `/api/projects/${id}/ai/chat`,
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  listSnapshots: (id: string) => request<FileSnapshot[]>(`/api/projects/${id}/snapshots`),

  applyAiEdit: (
    id: string,
    payload: { path: string; content: string; label?: string; baseRevision?: string }
  ) =>
    request<{ path: string; saved: boolean; revision?: string; snapshot: FileSnapshot }>(
      `/api/projects/${id}/ai/apply-edit`,
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  restoreSnapshot: (id: string, snapId: string) =>
    request<{ restored: boolean; path: string; deleted: boolean; snapshot: FileSnapshot }>(
      `/api/projects/${id}/snapshots/${encodeURIComponent(snapId)}/restore`,
      { method: 'POST' }
    ),

  runCommand: (id: string, command: string) =>
    request<CommandResult>(`/api/projects/${id}/run-cmd`, {
      method: 'POST',
      body: JSON.stringify({ command }),
    }),

  generateImage: (
    id: string,
    payload: { prompt: string; model: string; style: string; referencePaths?: string[] }
  ) =>
    request<{ path: string; mimeType: string; model: string; caption: string }>(
      `/api/projects/${id}/ai/image`,
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  importLatestDownload: (id: string) =>
    request<{ path: string; originalName: string }>(`/api/projects/${id}/assets/import-download`, {
      method: 'POST',
    }),

  openWebApp: (target: 'gemini' | 'aistudio' | 'chatgpt') =>
    request<{ ok: boolean; url: string }>('/api/open-web-app', {
      method: 'POST',
      body: JSON.stringify({ target }),
    }),

  getMeta: (id: string) => request<ProjectMeta>(`/api/projects/${id}/meta`),
  saveMeta: (id: string, updates: Partial<ProjectMeta>) =>
    request<ProjectMeta>(`/api/projects/${id}/meta`, {
      method: 'PUT',
      body: JSON.stringify(updates),
    }),

  listAssets: (id: string) => request<ConceptArtAsset[]>(`/api/projects/${id}/assets`),
  uploadAsset: (id: string, filename: string, dataUrl: string) =>
    request<{ path: string; saved: boolean }>(`/api/projects/${id}/assets/upload`, {
      method: 'POST',
      body: JSON.stringify({ filename, dataUrl }),
    }),
  deleteAsset: (id: string, relPath: string, category = '') =>
    request<{ deleted: boolean; path: string; trashItem: TrashedAsset }>(
      `/api/projects/${id}/assets?path=${encodeURIComponent(relPath)}&category=${encodeURIComponent(category)}`,
      { method: 'DELETE' }
    ),

  listTrashedAssets: (id: string) => request<TrashedAsset[]>(`/api/projects/${id}/assets/trash`),

  restoreTrashedAsset: (id: string, trashId: string) =>
    request<{ restored: boolean; path: string; category: string }>(
      `/api/projects/${id}/assets/trash/${encodeURIComponent(trashId)}/restore`,
      { method: 'POST' }
    ),

  permanentlyDeleteTrashItem: (id: string, trashId: string) =>
    request<{ deleted: boolean; id?: string }>(
      `/api/projects/${id}/assets/trash/${encodeURIComponent(trashId)}`,
      { method: 'DELETE' }
    ),

  getSyncState: (id: string, activeFile?: string) =>
    request<{ mtimes: Record<string, number> }>(
      `/api/projects/${id}/sync-state${activeFile ? `?file=${encodeURIComponent(activeFile)}` : ''}`
    ),

  getAntigravityStatus: () => request<AntigravityStatus>('/api/antigravity/status'),

  listAntigravityConversations: () => request<AntigravityConversation[]>('/api/antigravity/conversations'),

  createAntigravityConversation: (id: string, prompt: string, model = 'flash') =>
    request<{ ok: boolean; conversation: AntigravityConversation }>(
      `/api/projects/${id}/antigravity/conversation`,
      { method: 'POST', body: JSON.stringify({ prompt, model }) }
    ),

  runAntigravity: (id: string, prompt: string) =>
    request<{ ok: boolean; installed: boolean; stdout: string; stderr: string }>(
      `/api/projects/${id}/antigravity/run`,
      { method: 'POST', body: JSON.stringify({ prompt }) }
    ),

  searchProject: (id: string, q: string) =>
    request<SearchMatch[]>(`/api/projects/${id}/search?q=${encodeURIComponent(q)}`),

  launchProject: (id: string, target: 'explorer' | 'vscode' | 'engine') =>
    request<{ ok: boolean; message: string }>(`/api/projects/${id}/launch`, {
      method: 'POST',
      body: JSON.stringify({ target }),
    }),

  getBalance: (id: string) => request<BalanceData>(`/api/projects/${id}/balance`),
  saveBalance: (id: string, data: BalanceData) =>
    request<BalanceData>(`/api/projects/${id}/balance`, {
      method: 'PUT',
      body: JSON.stringify(data),
    }),

  getDevlog: (id: string) => request<DevlogEntry[]>(`/api/projects/${id}/devlog`),
  saveDevlog: (id: string, entries: DevlogEntry[]) =>
    request<{ saved: boolean; entries: DevlogEntry[] }>(`/api/projects/${id}/devlog`, {
      method: 'PUT',
      body: JSON.stringify(entries),
    }),

  listSfx: (id: string) => request<AudioAsset[]>(`/api/projects/${id}/sfx`),
  uploadSfx: (id: string, filename: string, dataUrl: string) =>
    request<{ path: string; saved: boolean }>(`/api/projects/${id}/sfx/upload`, {
      method: 'POST',
      body: JSON.stringify({ filename, dataUrl }),
    }),

  getDialogue: (id: string) => request<DialogueData>(`/api/projects/${id}/dialogue`),
  saveDialogue: (id: string, data: DialogueData) =>
    request<DialogueData>(`/api/projects/${id}/dialogue`, {
      method: 'PUT',
      body: JSON.stringify(data),
    }),

  getBoard: (id: string) => request<BoardData>(`/api/projects/${id}/board`),
  saveBoard: (id: string, data: BoardData) =>
    request<BoardData>(`/api/projects/${id}/board`, {
      method: 'PUT',
      body: JSON.stringify(data),
    }),
  createBoardItem: (id: string, item: Partial<BoardItem>) =>
    request<{ item: BoardItem; board: BoardData }>(`/api/projects/${id}/board/items`, {
      method: 'POST',
      body: JSON.stringify(item),
    }),
  updateBoardItem: (id: string, itemId: string, patch: Partial<BoardItem>) =>
    request<{ item: BoardItem; board: BoardData }>(
      `/api/projects/${id}/board/items/${encodeURIComponent(itemId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(patch),
      }
    ),
  deleteBoardItem: (id: string, itemId: string) =>
    request<{ deleted: boolean; itemId: string; board: BoardData }>(
      `/api/projects/${id}/board/items/${encodeURIComponent(itemId)}`,
      { method: 'DELETE' }
    ),
  addBoardItemComment: (id: string, itemId: string, text: string) =>
    request<{ comment: BoardNoteComment; item: BoardItem; board: BoardData }>(
      `/api/projects/${id}/board/items/${encodeURIComponent(itemId)}/comments`,
      {
        method: 'POST',
        body: JSON.stringify({ text }),
      }
    ),
  deleteBoardItemComment: (id: string, itemId: string, commentId: string) =>
    request<{ deleted: boolean; itemId: string; commentId: string; item: BoardItem; board: BoardData }>(
      `/api/projects/${id}/board/items/${encodeURIComponent(itemId)}/comments/${encodeURIComponent(commentId)}`,
      { method: 'DELETE' }
    ),
  createBoardLink: (id: string, link: { from: string; to: string; label?: string }) =>
    request<{ link: BoardLink; board: BoardData }>(`/api/projects/${id}/board/links`, {
      method: 'POST',
      body: JSON.stringify(link),
    }),
  deleteBoardLink: (id: string, linkId: string) =>
    request<{ deleted: boolean; linkId: string; board: BoardData }>(
      `/api/projects/${id}/board/links/${encodeURIComponent(linkId)}`,
      { method: 'DELETE' }
    ),

  getPlaytest: (id: string) => request<PlaytestData>(`/api/projects/${id}/playtest`),
  savePlaytest: (id: string, data: PlaytestData) =>
    request<PlaytestData>(`/api/projects/${id}/playtest`, {
      method: 'PUT',
      body: JSON.stringify(data),
    }),
};
