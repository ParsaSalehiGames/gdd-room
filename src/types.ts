export interface GitChange {
  status: string;
  file: string;
}

export interface GitSummary {
  isRepo: boolean;
  branch: string;
  remote: string;
  dirtyCount: number;
  ahead: number;
  behind: number;
  changes: GitChange[];
  branches: string[];
}

export interface TaskStats {
  todo: number;
  inProgress: number;
  done: number;
  total: number;
}

export type ProjectVisibility = 'personal' | 'team';

export interface ProjectMember {
  userId: string;
  username: string;
  role: 'owner' | 'editor' | 'viewer';
}

export interface ProjectSummary {
  id: string;
  name: string;
  folderPath: string;
  engine: string;
  createdAt: string;
  exists: boolean;
  coverImage?: string;
  icon?: string;
  visibility?: ProjectVisibility;
  ownerId?: string;
  members?: ProjectMember[];
  git: GitSummary;
  taskStats: TaskStats;
  ideasCount: number;
}

export interface SprintConfig {
  name: string;
  goal: string;
  startDate: string;
  endDate: string;
}

export interface ProjectMeta {
  ideaCategories: string[];
  artCategories: string[];
  sfxCategories: string[];
  coverImage: string;
  icon: string;
  ideaImages: Record<string, string>;
  taskImages: Record<string, string>;
  taskAssignees: Record<string, string>;
  sprint: SprintConfig;
  assetCategories: Record<string, string>;
  sfxTags: Record<string, string>;
}

export interface FileNode {
  name: string;
  type: 'dir' | 'file';
  children?: FileNode[];
}

export interface TaskItem {
  id: string;
  title: string;
}

export interface TaskColumn {
  id: string;
  name: string;
  items: TaskItem[];
}

export interface TaskBoard {
  columns: TaskColumn[];
}

export interface IdeaItem {
  id: string;
  category: string;
  title: string;
  createdAt: string;
  notes: string;
}

export interface EnvKeyStatus {
  isSet: boolean;
  preview: string;
  value?: string;
}

export interface EnvStatus {
  GEMINI_API_KEY: EnvKeyStatus;
  OPENAI_API_KEY: EnvKeyStatus;
  ANTHROPIC_API_KEY: EnvKeyStatus;
  OPENROUTER_API_KEY: EnvKeyStatus;
  OLLAMA_BASE_URL: EnvKeyStatus;
  CUSTOM_AI_BASE_URL: EnvKeyStatus;
  CUSTOM_AI_API_KEY: EnvKeyStatus;
  CUSTOM_AI_MODEL: EnvKeyStatus;
  GITHUB_TOKEN: EnvKeyStatus;
  ANTIGRAVITY_LS_ADDRESS?: EnvKeyStatus;
  ANTIGRAVITY_CSRF_TOKEN?: EnvKeyStatus;
}

export interface AuthUser {
  id: string;
  username: string;
  displayName: string;
  role: string;
}

export interface AuthState {
  vpsMode: boolean;
  required: boolean;
  user: AuthUser | null;
  hasUsers: boolean;
  registrationOpen?: boolean;
}

export interface GitActionResult {
  ok: boolean;
  stdout: string;
  stderr: string;
  git: GitSummary;
}

export type AiProvider = 'gemini' | 'openai' | 'anthropic' | 'openrouter' | 'ollama' | 'custom';

export interface AiEditProposal {
  id: string;
  type: 'edit';
  path: string;
  oldContent: string;
  newContent: string;
  baseRevision?: string;
  isNew: boolean;
  status?: 'pending' | 'approved' | 'rejected' | 'rolled_back';
  snapshotId?: string;
}

export interface FileSnapshot {
  id: string;
  createdAt: string;
  path: string;
  isNew: boolean;
  label: string;
  restoredAt?: string;
  prevSize: number;
  newSize: number;
}

export interface AiCmdProposal {
  id: string;
  type: 'cmd';
  command: string;
  status?: 'pending' | 'ran' | 'rejected';
  output?: { ok: boolean; exitCode: number; stdout: string; stderr: string };
}

export type AiProposal = AiEditProposal | AiCmdProposal;

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  provider?: AiProvider;
  model?: string;
  proposals?: AiProposal[];
}

export interface CommandResult {
  ok: boolean;
  timedOut?: boolean;
  exitCode: number;
  stdout: string;
  stderr: string;
}

export interface AiConversationSummary {
  id: string;
  title: string;
  provider: AiProvider;
  model: string;
  roleId: string;
  messageCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface AiConversation extends AiConversationSummary {
  contextPaths: string[];
  messages: ChatMessage[];
}

export interface AiModelDiscoveryResult {
  provider: AiProvider;
  models: string[];
  source: 'live' | 'fallback';
  note?: string;
  cached?: boolean;
}

export interface DoctorFinding {
  id: string;
  category: string;
  status: 'pass' | 'warn' | 'fail';
  title: string;
  detail: string;
  targetView: 'docs' | 'kanban' | 'ideas' | 'art' | 'git' | 'ai' | 'balance' | 'board' | 'playtest' | 'devlog' | 'dialogue';
  actionLabel: string;
}

export interface ProjectDoctorReport {
  summary: {
    score: number;
    passCount: number;
    warnCount: number;
    failCount: number;
    totalChecks: number;
    tbdCount: number;
    brokenAssetCount: number;
    dialogueIssueCount: number;
    balanceWarningCount: number;
    openBugCount: number;
  };
  findings: DoctorFinding[];
  checkedAt: string;
}

export interface ConceptArtAsset {
  name: string;
  path: string;
  size: number;
  mtimeMs: number;
}

export interface TrashedAsset {
  id: string;
  originalPath: string;
  trashedFile: string;
  name: string;
  size: number;
  deletedAt: string;
  category: string;
}

export interface AntigravityStatus {
  installed: boolean;
  version: string;
  apiConnected?: boolean;
  lsAddress?: string;
}

export interface AntigravityConversation {
  id: string;
  annotations?: { title?: string };
  state?: { summary?: string; runState?: string; updateTime?: string };
}

export interface SearchMatch {
  path: string;
  line: number;
  snippet: string;
}

export type ThemeId =
  | 'terracotta'
  | 'midnight'
  | 'emerald'
  | 'amber'
  | 'nord'
  | 'rose'
  | 'ocean'
  | 'violet'
  | 'light'
  | 'snow'
  | 'mint'
  | 'lavender'
  | 'peach'
  | 'sky'
  | 'cream'
  | 'sage'
  | 'custom';

export interface CustomThemeConfig {
  base: 'dark' | 'light';
  accent: string;
}

export interface TypographyConfig {
  fontFamily: string;
  fontSize: number;
}

export interface BalanceTable {
  id: string;
  name: string;
  columns: string[];
  rows: Array<Record<string, string>>;
}

export interface BalanceData {
  tables: BalanceTable[];
}

export interface DevlogEntry {
  id: string;
  date: string;
  tag: string;
  title: string;
  image: string;
  body: string;
}

export interface AudioAsset {
  name: string;
  path: string;
  ext: string;
  size: number;
  mtimeMs: number;
}

export interface DialogueChoice {
  id: string;
  label: string;
  nextNodeId: string;
  condition: string;
}

export interface DialogueNode {
  id: string;
  speaker: string;
  text: string;
  x: number;
  y: number;
  tag: string;
  choices: DialogueChoice[];
}

export interface DialogueGraph {
  id: string;
  name: string;
  startNodeId: string;
  nodes: DialogueNode[];
}

export interface DialogueData {
  graphs: DialogueGraph[];
}

export interface BoardNoteComment {
  id: string;
  authorId: string;
  authorName: string;
  text: string;
  createdAt: string;
  updatedAt?: string;
}

export interface BoardItem {
  id: string;
  type: 'room' | 'note' | 'image' | 'sfx';
  x: number;
  y: number;
  w: number;
  h: number;
  title: string;
  text: string;
  color: string;
  imagePath?: string;
  audioPath?: string;
  mechanics?: string[];
  linkedSfx?: string;
  linkedAsset?: string;
  linkedDoc?: string;
  linkedTaskId?: string;
  authorId?: string;
  authorName?: string;
  createdAt?: string;
  updatedAt?: string;
  updatedBy?: string;
  pinned?: boolean;
  zIndex?: number;
  comments?: BoardNoteComment[];
}

export interface BoardLink {
  id: string;
  from: string;
  to: string;
  label: string;
}

export interface BoardData {
  items: BoardItem[];
  links: BoardLink[];
}

export interface PlaytestBuild {
  id: string;
  version: string;
  date: string;
  notes: string;
}

export interface PlaytestBug {
  id: string;
  title: string;
  severity: 'Critical' | 'High' | 'Medium' | 'Low';
  status: 'Open' | 'Fixed';
  build: string;
  notes: string;
  image: string;
  date: string;
}

export interface PlaytestCheckItem {
  id: string;
  text: string;
  done: boolean;
}

export interface PlaytestData {
  totalSeconds: number;
  builds: PlaytestBuild[];
  bugs: PlaytestBug[];
  checklist: PlaytestCheckItem[];
}

export interface TraceabilityConcept {
  id: string;
  label: string;
  moduleCount: number;
  totalRefs: number;
  gdd: { section: string; line: number; snippet: string }[];
  ideas: { id: string; title: string; category: string }[];
  tasks: {
    open: { title: string; column: string }[];
    done: { title: string; column: string }[];
  };
  balance: { table: string; rowName: string }[];
  board: { id: string; title: string; type: string }[];
  bugs: { id: string; title: string; severity: string; status: string }[];
  devlog: { date: string; tag: string; title: string }[];
}

export interface TraceabilityReport {
  concepts: TraceabilityConcept[];
  summary: {
    totalConcepts: number;
    linkedAcrossModules: number;
  };
}

export type CollabConnectionStatus = 'connecting' | 'connected' | 'reconnecting' | 'offline';

export interface PresenceCursor {
  start: number;
  end: number;
  line: number;
  col: number;
}

export interface PresenceMember {
  clientId: string;
  userId: string;
  displayName: string;
  initials: string;
  color: string;
  role: 'owner' | 'editor' | 'viewer' | string;
  status: 'online' | 'offline';
  view: string;
  mode: 'viewing' | 'editing';
  itemId?: string;
  itemTitle?: string;
  field?: string;
  isTyping?: boolean;
  cursor?: PresenceCursor | null;
  lastActiveAt: number;
}

export interface CollabSyncEvent {
  projectId: string;
  resource: string;
  byUser?: string;
  byUserId?: string;
  action?: string;
  payload?: unknown;
  ts: number;
}



