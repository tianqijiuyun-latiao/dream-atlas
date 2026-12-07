// ============================================================================
// Dream Atlas 领域模型与 IPC 契约类型定义
// 严格对齐 docs/04-detailed-design.md
// ============================================================================

export type DateType = 'exact' | 'fuzzy';
export type DreamType = 'normal' | 'vivid' | 'lucid' | 'nightmare' | 'recurring';
export type DreamStatus = 'draft' | 'organized';
export type SensoryKey = 'tactile' | 'gustatory' | 'olfactory' | 'auditory' | 'weightless' | 'pain';
export type TransitionType = '自然过渡' | '场景突跳' | '感官骤变' | '清醒觉醒';
export type EntityType = 'person' | 'location' | 'symbol'; // symbol 涵盖意象与物品
export type LinkStatus = 'confirmed' | 'pending' | 'rejected';
export type AiMode = 'offline' | 'cloud' | 'local';
export type AiPerspective = 'psychology' | 'continuity' | 'folklore';
export type ThemeId = 'starlight' | 'dreamcore' | 'morning';
export type DreamRecallState = 'dreamed' | 'vague' | 'none';

export interface RealityLogDto {
  logDate: string;
  dreamRecallState: DreamRecallState;
  sleepQuality: 1 | 2 | 3 | 4 | 5 | null;
  stressLevel: 1 | 2 | 3 | 4 | 5 | null;
  physioTags: string[];
  notes: string;
}

export const SLEEP_QUALITY_OPTIONS: Array<{
  score: 1 | 2 | 3 | 4 | 5;
  icon: string;
  label: string;
}> = [
  { score: 1, icon: '😫', label: '很差' },
  { score: 2, icon: '😪', label: '浅睡' },
  { score: 3, icon: '😌', label: '一般' },
  { score: 4, icon: '😊', label: '踏实' },
  { score: 5, icon: '✨', label: '深沉' }
];

export const LIGHT_SLEEP_TAGS = [
  '熬夜',
  '午睡',
  '多梦易醒',
  '高压焦虑',
  '微醺/咖啡',
  '运动放松'
] as const;

export type SensoryMap = Partial<Record<SensoryKey, 1 | 2 | 3 | 4 | 5>>;

export interface AppErrorPayload {
  code: string;
  message: string;
  recoverable: boolean;
  fallbackAction?: 'switch_local_ai' | 'switch_offline' | 'blind_typing' | 'manual_export' | 'unlock_vault';
  details?: Record<string, unknown>;
}

export interface IpcEnvelope<T> {
  ok: boolean;
  data?: T;
  error?: AppErrorPayload;
}

export interface DreamActDto {
  id: string;
  dreamId: string;
  actOrder: number;
  title: string;
  transitionType: TransitionType;
  content: string;
}

export interface AiCandidateDto {
  name: string;
  type: EntityType;
  typeLabel: string;
  confidence: number;
}

export interface AiChatMessage {
  role: 'user' | 'ai';
  text: string;
  perspective?: AiPerspective;
  ts: string;
}

export interface NovelChapterDto {
  id: string;
  title: string;
  body: string;
  createdAt: string;
}

export interface DreamRecordDto {
  id: string;
  title: string;
  rawContent: string;
  acts: DreamActDto[];
  dateType: DateType;
  dreamDate: string | null;
  fuzzyEra: string;
  eraOrder: number;
  eraLabel: string;
  dreamType: DreamType;
  lucidityScore: 1 | 2 | 3 | 4 | 5;
  sensoryIntensities: SensoryMap;
  emotionTags: string[];
  realityAnchor: string;
  status: DreamStatus;
  sourceLabel: string;
  audioPath: string | null;
  seriesId: string | null;
  isPublic: boolean;
  publicPostId: string | null;
  confirmedEntityIds: string[];
  aiSuggestions: AiCandidateDto[];
  aiChat: AiChatMessage[];
  novelChapters: NovelChapterDto[];
  createdAt: string;
  updatedAt: string;
}

export interface EntityDto {
  id: string;
  entityType: EntityType;
  name: string;
  normalizedName: string;
  aliases: string[];
  isRealWorld: boolean;
  description: string;
}

export interface DreamSeriesDto {
  id: string;
  name: string;
  worldSetting: string;
}

export interface DesensitizeRuleDto {
  id: string;
  findText: string;
  replaceText: string;
  isRegex: boolean;
  priority: number;
  enabled: boolean;
}

export interface DiffSegment {
  text: string;
  replaced: boolean;
  ruleId?: string;
  originalText?: string;
}

export interface SquareCommentDto {
  id: string;
  user: string;
  text: string;
  createdAt: string;
}

export interface SquarePostDto {
  id: string;
  author: string;
  timeLabel: string;
  title: string;
  excerpt: string;
  tags: string[];
  sensoryKeys: SensoryKey[];
  motifs: string[];
  lucidity: number;
  likes: number;
  comments: SquareCommentDto[];
}

export interface SimilarDreamMatch {
  dream: DreamRecordDto;
  score: number;
  sharedNames: string[];
}

export interface ResonanceMatchDto {
  post: SquarePostDto;
  score: number;
  sharedSensory: SensoryKey[];
  sharedMotifs: string[];
}

export interface StoryBranchNode {
  text: string;
  choices: Array<{
    label: string;
    next: string;
  }>;
}

export interface StoryBranchTree {
  startNode: string;
  nodes: Record<string, StoryBranchNode>;
}

export interface DreamRelationDto {
  id: string;
  sourceDreamId: string;
  targetDreamId: string;
  relationType: 'sequel' | 'same_location' | 'same_person' | 'similar_vibe' | 'shared_sensory' | string;
  similarityScore: number;
  source: string;
  status: string;
  createdAt: string;
}

export interface VaultState {
  theme: ThemeId;
  aiMode: AiMode;
  heroCollapsed: boolean;
  celebrationEnabled: boolean;
  dreams: DreamRecordDto[];
  entities: EntityDto[];
  series: DreamSeriesDto[];
  dreamRelations?: DreamRelationDto[];
  desensitizeRules: DesensitizeRuleDto[];
  squarePosts: SquarePostDto[];
  realityLogs: RealityLogDto[];
  celebratedMilestones: number[];
}

export interface AiConfigDto {
  mode: AiMode;
  cloudBaseUrl: string;
  cloudModel: string;
  hasCloudApiKey: boolean;
  localOllamaUrl: string;
  localModel: string;
  localEmbedModel: string;
}

export interface AiSaveConfigInput {
  mode: AiMode;
  cloudBaseUrl: string;
  cloudModel: string;
  cloudApiKey?: string;
  clearCloudApiKey?: boolean;
  localOllamaUrl: string;
  localModel: string;
  localEmbedModel: string;
}

export interface RuntimeProgressEvent {
  taskId: string;
  component: string;
  stage: string;
  message: string;
  downloadedBytes: number;
  totalBytes?: number | null;
  percent: number;
}

export interface RuntimeStatusDto {
  whisperCliReady: boolean;
  whisperModelReady: boolean;
  whisperReady: boolean;
  whisperCliPath: string;
  whisperModelPath: string;
  whisperModelName: string;
  whisperApiModel: string;
  whisperManagedBytes: number;
  ollamaInstalled: boolean;
  ollamaBinaryPath: string;
  ollamaRunning: boolean;
  ollamaModels: string[];
  aiMode: string;
  activeProviderName: string;
  activeProviderProtocol: string;
  activeEmbedModel: string;
}

export interface EmbedProbeResultDto {
  supported: boolean;
  providerName: string;
  protocol: string;
  currentEmbedModel: string;
  availableModels: string[];
  testedModel: string;
  dim?: number | null;
  message: string;
}

export interface SearchResultDto {
  dreams: DreamRecordDto[];
  entities: EntityDto[];
  query: string;
  elapsedMs: number;
}

export interface AtlasNodePosDto {
  nodeKey: string;
  x: number;
  y: number;
  pinned: boolean;
}

export interface VaultStatusDto {
  dbPath: string;
  backupDir: string;
  dreamCount: number;
  entityCount: number;
  watchDir: string | null;
  watching: boolean;
  hasPinLock: boolean;
  sqliteVecEnabled: boolean;
}

export interface BackupResultDto {
  snapshotPath: string;
  createdAt: string;
  prunedCount: number;
}

export interface InboxSyncLogDto {
  id: string;
  sourceChannel: string;
  filePath: string;
  fileName: string;
  contentSha256: string;
  fileSize: number;
  dreamId: string | null;
  importStatus: string;
  errorMessage: string;
  importedAt: string;
}

export interface ImportSummaryDto {
  importedCount: number;
  skippedDuplicateCount: number;
  failedCount: number;
  dreamIds: string[];
  logs: InboxSyncLogDto[];
}

export interface EntityMutationDto {
  dreamId: string;
  entity: EntityDto;
  confirmedEntityIds: string[];
}

export type AiProtocol = 'openai_compat' | 'anthropic' | 'gemini' | 'ollama';

export interface AiProviderDto {
  id: string;
  name: string;
  vendorPreset: string;
  protocol: AiProtocol;
  baseUrl: string;
  model: string;
  embedModel: string;
  selectedModels: string[];
  isActive: boolean;
  enabled: boolean;
  hasApiKey: boolean;
  lastLatencyMs: number | null;
  lastTestOk: boolean | null;
  sortOrder: number;
}

export interface AiProviderSaveInput {
  id?: string;
  name: string;
  vendorPreset: string;
  protocol: AiProtocol;
  baseUrl: string;
  model: string;
  embedModel?: string;
  selectedModels?: string[];
  apiKey?: string;
  clearApiKey?: boolean;
  activate?: boolean;
}

export interface ProbeModelsInput {
  providerId?: string;
  protocol: AiProtocol;
  baseUrl: string;
  apiKey?: string;
}

export interface ProviderModelItemDto {
  id: string;
  ownedBy: string;
  contextWindow?: number | null;
  tags: string[];
}

export interface ProviderTestResultDto {
  providerId: string;
  ok: boolean;
  latencyMs: number;
  message: string;
  models: string[];
}

export type AgentSkillMode = string;

export interface AgentSkillDto {
  id: string;
  slug: string;
  name: string;
  icon: string;
  description: string;
  systemPrompt: string;
  starters: string[];
  includeSeries: boolean;
  includeSleep: boolean;
  allowActions: boolean;
  allowEntities: boolean;
  isBuiltin: boolean;
  isCustomized: boolean;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

export interface AgentSkillSaveInput {
  id?: string;
  slug?: string;
  name: string;
  icon: string;
  description: string;
  systemPrompt: string;
  starters: string[];
  includeSeries: boolean;
  includeSleep: boolean;
  allowActions: boolean;
  allowEntities: boolean;
}

export interface AgentToolTraceDto {
  tool: string;
  summary: string;
  hitCount: number;
}

export interface AgentActionSuggestionDto {
  id: string;
  actionType: 'create_series' | 'assign_series' | 'add_tags' | 'set_reality_anchor' | string;
  title: string;
  summary: string;
  dreamIds: string[];
  payload: Record<string, unknown>;
}

export interface AgentMessageDto {
  id: string;
  sessionId: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  skillMode: AgentSkillMode;
  providerName: string;
  modelName: string;
  toolTrace: AgentToolTraceDto[];
  citedDreamIds: string[];
  suggestedEntities: AiCandidateDto[];
  suggestedActions?: AgentActionSuggestionDto[];
  createdAt: string;
}

export interface AgentSessionDto {
  id: string;
  title: string;
  skillMode: AgentSkillMode;
  linkedDreamId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AgentSendInput {
  sessionId: string;
  skillMode: AgentSkillMode;
  content: string;
  linkedDreamId?: string | null;
  linkedDreamIds?: string[];
  streamId?: string;
}

export interface AgentReplyDto {
  session: AgentSessionDto;
  userMessage: AgentMessageDto;
  assistantMessage: AgentMessageDto;
}

export interface StoryBranchInput {
  dreamId: string;
  historyBeats: string[];
  chosenAction?: string | null;
}

export interface StoryBranchResultDto {
  beat: string;
  choices: string[];
  isEnding: boolean;
  providerName: string;
}

export interface StoryboardPanelDto {
  panelNo: number;
  shot: string;
  visualPrompt: string;
  narration: string;
  mood: string;
}

export interface StoryboardResultDto {
  title: string;
  source: string;
  panels: StoryboardPanelDto[];
  markdown: string;
}

export interface SimilarDreamDto {
  dreamId: string;
  score: number;
  matchKind: 'hybrid' | 'semantic' | 'entity' | string;
  sharedNames: string[];
}

export interface VectorIndexStatusDto {
  totalDreams: number;
  indexedCount: number;
  modelName: string;
  sqliteVecEnabled: boolean;
}

export interface WhisperConfigDto {
  cliPath: string;
  modelPath: string;
  apiModel: string;
}

export interface AudioTranscribeResultDto {
  text: string;
  engine: 'whisper_cpp' | 'cloud_api' | 'none' | string;
  message: string;
}

export interface AiVendorPreset {
  preset: string;
  name: string;
  protocol: AiProtocol;
  baseUrl: string;
  defaultModel: string;
  suggestedModels: string[];
  needsKey: boolean;
  badge: string;
}

export const AI_VENDOR_PRESETS: AiVendorPreset[] = [
  {
    preset: 'deepseek',
    name: 'DeepSeek 官方',
    protocol: 'openai_compat',
    baseUrl: 'https://api.deepseek.com/v1',
    defaultModel: 'deepseek-chat',
    suggestedModels: ['deepseek-chat', 'deepseek-reasoner'],
    needsKey: true,
    badge: '高性价比'
  },
  {
    preset: 'openai',
    name: 'OpenAI',
    protocol: 'openai_compat',
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini',
    suggestedModels: ['gpt-4o-mini', 'gpt-4o', 'o3-mini'],
    needsKey: true,
    badge: 'OpenAI'
  },
  {
    preset: 'anthropic',
    name: 'Anthropic Claude',
    protocol: 'anthropic',
    baseUrl: 'https://api.anthropic.com',
    defaultModel: 'claude-3-5-sonnet-latest',
    suggestedModels: ['claude-3-5-sonnet-latest', 'claude-3-7-sonnet-latest', 'claude-3-5-haiku-latest'],
    needsKey: true,
    badge: 'Claude'
  },
  {
    preset: 'gemini',
    name: 'Google Gemini',
    protocol: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    defaultModel: 'gemini-2.5-flash',
    suggestedModels: ['gemini-2.5-flash', 'gemini-2.5-pro'],
    needsKey: true,
    badge: 'Gemini'
  },
  {
    preset: 'qwen',
    name: '通义千问 (DashScope)',
    protocol: 'openai_compat',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    defaultModel: 'qwen-plus',
    suggestedModels: ['qwen-plus', 'qwen-max', 'qwen-turbo'],
    needsKey: true,
    badge: '阿里云'
  },
  {
    preset: 'kimi',
    name: '月之暗面 Kimi',
    protocol: 'openai_compat',
    baseUrl: 'https://api.moonshot.cn/v1',
    defaultModel: 'moonshot-v1-8k',
    suggestedModels: ['moonshot-v1-8k', 'moonshot-v1-32k', 'kimi-latest'],
    needsKey: true,
    badge: '长文本'
  },
  {
    preset: 'glm',
    name: '智谱 GLM',
    protocol: 'openai_compat',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    defaultModel: 'glm-4-flash',
    suggestedModels: ['glm-4-flash', 'glm-4-plus'],
    needsKey: true,
    badge: '智谱'
  },
  {
    preset: 'siliconflow',
    name: '硅基流动 SiliconFlow',
    protocol: 'openai_compat',
    baseUrl: 'https://api.siliconflow.cn/v1',
    defaultModel: 'Qwen/Qwen2.5-72B-Instruct',
    suggestedModels: ['Qwen/Qwen2.5-72B-Instruct', 'deepseek-ai/DeepSeek-V3'],
    needsKey: true,
    badge: '聚合'
  },
  {
    preset: 'openrouter',
    name: 'OpenRouter',
    protocol: 'openai_compat',
    baseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'openai/gpt-4o-mini',
    suggestedModels: ['openai/gpt-4o-mini', 'anthropic/claude-3.5-sonnet'],
    needsKey: true,
    badge: '全球路由'
  },
  {
    preset: 'ollama',
    name: '本地 Ollama (隐私离线)',
    protocol: 'ollama',
    baseUrl: 'http://127.0.0.1:11434',
    defaultModel: 'qwen2.5:7b',
    suggestedModels: ['qwen2.5:7b', 'llama3.1:8b', 'deepseek-r1:8b'],
    needsKey: false,
    badge: '100% 本地'
  },
  {
    preset: 'custom',
    name: '自定义兼容端点 (中转站)',
    protocol: 'openai_compat',
    baseUrl: 'https://your-endpoint.example.com/v1',
    defaultModel: 'gpt-4o-mini',
    suggestedModels: ['gpt-4o-mini'],
    needsKey: true,
    badge: '自定义'
  }
];

export const DREAM_TYPES: Record<DreamType, { label: string; cls: string }> = {
  vivid: { label: '高拟真梦', cls: '' },
  lucid: { label: '清醒梦', cls: 'lucid' },
  recurring: { label: '连续梦', cls: 'recurring' },
  nightmare: { label: '噩梦', cls: 'nightmare' },
  normal: { label: '普通梦', cls: '' }
};

export const SENSORY_LIST: Array<{ key: SensoryKey; label: string; icon: string }> = [
  { key: 'tactile', label: '触觉', icon: '🖐️' },
  { key: 'gustatory', label: '味觉', icon: '👅' },
  { key: 'olfactory', label: '嗅觉', icon: '👃' },
  { key: 'auditory', label: '听觉', icon: '👂' },
  { key: 'weightless', label: '失重/飞行', icon: '🎈' },
  { key: 'pain', label: '痛感/压迫', icon: '⚡' }
];

export const TRANSITION_LABELS: TransitionType[] = [
  '自然过渡',
  '场景突跳',
  '感官骤变',
  '清醒觉醒'
];

export function getSensoryMeta(key: SensoryKey) {
  return SENSORY_LIST.find(s => s.key === key) ?? { key, label: key, icon: '✦' };
}

export function getDreamDisplayTitle(d: Pick<DreamRecordDto, 'title' | 'rawContent'>): {
  text: string;
  untitled: boolean;
} {
  if (d.title && d.title.trim()) {
    return { text: d.title.trim(), untitled: false };
  }
  const firstLine = (d.rawContent || '').split('\n')[0].trim();
  const snippet = firstLine.length > 26 ? `${firstLine.slice(0, 26)}...` : (firstLine || '未命名梦境碎片');
  return { text: snippet, untitled: true };
}

export type UpdateChannel = 'dev' | 'stable';

export interface UpdateConfigDto {
  channel: UpdateChannel;
  autoCheck: boolean;
  currentVersion: string;
  currentSha: string;
  buildChannel: string;
  currentExePath: string;
  currentExeDir: string;
  canInPlaceUpdate: boolean;
}

export interface UpdateAssetDto {
  name: string;
  platform: string;
  arch: string;
  kind: string;
  size: number;
  sha256: string;
  downloadUrl: string;
}

export interface UpdateCheckResultDto {
  hasUpdate: boolean;
  channel: UpdateChannel;
  currentVersion: string;
  currentSha: string;
  latestVersion: string;
  latestSha: string;
  tag: string;
  publishedAt: string;
  releaseNotes: string;
  htmlUrl: string;
  asset: UpdateAssetDto | null;
  canInPlaceUpdate: boolean;
  installDir: string;
  message: string;
}

export interface UpdateDownloadResultDto {
  stagedPath: string;
  sha256: string;
  size: number;
  assetName: string;
  assetKind: string;
}

export interface UpdateProgressEvent {
  stage: string;
  message: string;
  downloadedBytes: number;
  totalBytes?: number | null;
  percent: number;
}

export interface BackupSnapshotInfoDto {
  fileName: string;
  path: string;
  sizeBytes: number;
  createdAt: string;
  kind: 'auto' | 'manual' | 'pre_restore' | string;
}

export interface WebDavConfigDto {
  enabled: boolean;
  endpoint: string;
  username: string;
  remotePath: string;
  hasPassword: boolean;
  hasPassphrase: boolean;
  lastSyncAt?: string | null;
  lastSyncStatus?: string | null;
  includeMedia?: boolean;
  lastRemoteEtag?: string | null;
}

export interface WebDavSyncResultDto {
  ok: boolean;
  direction: 'push' | 'pull' | string;
  message: string;
  syncedAt: string;
  remoteSizeBytes?: number | null;
}

export interface DesktopPrefsDto {
  closeToTray: boolean;
  zenHotkey: string;
  autostart: boolean;
}

export interface LanDropStatusDto {
  running: boolean;
  url: string;
  pin: string;
  port: number;
  receivedCount: number;
  localIps?: string[];
}

export interface DreamMediaDto {
  id: string;
  dreamId: string;
  kind: 'cover' | 'storyboard' | string;
  panelNo?: number | null;
  prompt: string;
  relPath: string;
  providerName: string;
  modelName: string;
  createdAt: string;
}

export type SeriesBibleCategory = 'world_rule' | 'foreshadow' | 'character' | 'location';
export type SeriesBibleStatus = 'open' | 'resolved';

export interface SeriesBibleEntryDto {
  id: string;
  seriesId: string;
  category: SeriesBibleCategory;
  title: string;
  content: string;
  status: SeriesBibleStatus;
  linkedDreamIds: string[];
  createdAt: string;
  updatedAt: string;
}

export interface SeriesBibleUpsertInput {
  id?: string;
  seriesId: string;
  category: SeriesBibleCategory;
  title: string;
  content: string;
  status: SeriesBibleStatus;
  linkedDreamIds: string[];
}

export interface LucidPrefsDto {
  enabled: boolean;
  intervalMinutes: number;
  startHour: number;
  endHour: number;
  pinnedSigns: string[];
}
