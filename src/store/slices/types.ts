import { StateCreator } from 'zustand';
import { StreakMilestone } from '../../core/streak';
import type { NavPage } from '../../components/Sidebar';
import {
  AgentActionSuggestionDto,
  AgentMessageDto,
  AgentSessionDto,
  AgentSkillDto,
  AgentSkillMode,
  AgentSkillSaveInput,
  AiConfigDto,
  AiMode,
  AiPerspective,
  AiProviderDto,
  AiProviderSaveInput,
  AiSaveConfigInput,
  DesktopPrefsDto,
  DreamRecordDto,
  EntityType,
  LucidPrefsDto,
  ProbeModelsInput,
  ProviderModelItemDto,
  ProviderTestResultDto,
  RealityLogDto,
  SensoryMap,
  ThemeId,
  UpdateChannel,
  UpdateCheckResultDto,
  UpdateConfigDto,
  UpdateDownloadResultDto,
  UpdateProgressEvent,
  VaultState,
  VaultStatusDto
} from '../../types/domain';

export type SettingsTab = 'appearance' | 'ai' | 'backup' | 'desktop' | 'updater';

export interface ToastItem {
  id: number;
  msg: string;
}

export interface QuickDraftState {
  open: boolean;
  presetDate?: string;
  forceFuzzy?: boolean;
}

export interface VaultSlice {
  ready: boolean;
  vault: VaultState;
  dreamMetaVersion: number;
  status: VaultStatusDto | null;
  locked: boolean;
  page: NavPage;
  activeDreamId: string;
  atlasFocusNode: string | null;
  aiBusy: boolean;
  zenOpen: boolean;
  quickDraftState: QuickDraftState;
  importOpen: boolean;
  searchOpen: boolean;
  settingsOpen: boolean;
  settingsInitialTab: SettingsTab;
  publishDreamId: string | null;
  posterDreamId: string | null;
  exportMode: 'counselor' | 'markdown' | null;
  activeCelebrationMilestone: StreakMilestone | null;
  toasts: ToastItem[];

  initApp: () => Promise<() => void>;
  refreshVault: () => Promise<void>;
  refreshStatusAndAiConfig: () => Promise<void>;
  toast: (msg: string) => void;
  unlockVault: (pin: string) => Promise<boolean>;

  setPage: (page: NavPage) => void;
  setActiveDreamId: (id: string) => void;
  setAtlasFocusNode: (nodeKey: string | null) => void;
  setZenOpen: (open: boolean) => void;
  setQuickDraftState: (state: QuickDraftState) => void;
  setImportOpen: (open: boolean) => void;
  setSearchOpen: (open: boolean) => void;
  setSettingsOpen: (open: boolean, initialTab?: SettingsTab) => void;
  setPublishDreamId: (id: string | null) => void;
  setPosterDreamId: (id: string | null) => void;
  setExportMode: (mode: 'counselor' | 'markdown' | null) => void;

  setTheme: (theme: ThemeId) => Promise<void>;
  toggleHeroCollapsed: () => Promise<void>;
  setCelebrationEnabled: (enabled: boolean) => Promise<void>;
  upsertRealityLog: (log: RealityLogDto) => Promise<void>;
  quickCheckInNoDream: (dateIso?: string) => Promise<void>;
  dismissCelebration: () => void;
  replayCelebration: (days: number) => void;
  checkAndTriggerStreakCelebration: () => Promise<void>;

  updateEntity: (
    entityId: string,
    name: string,
    entityType: EntityType,
    aliases: string[],
    isRealWorld: boolean,
    description: string
  ) => Promise<void>;
  mergeEntities: (sourceId: string, targetId: string) => Promise<void>;
  addDreamRelation: (
    sourceDreamId: string,
    targetDreamId: string,
    relationType: string
  ) => Promise<void>;
  deleteDreamRelation: (relationId: string) => Promise<void>;

  updateDream: (updated: DreamRecordDto, syncEntities?: boolean) => void;
  flushPendingDreamSaves: () => Promise<void>;
  deleteDream: (dreamId: string) => Promise<void>;
  saveZenDream: (
    content: string,
    sensory: SensoryMap,
    openWorkbench: boolean,
    audioPath?: string | null
  ) => Promise<void>;
  saveQuickDraft: (input: {
    title: string;
    content: string;
    dateType: 'exact' | 'fuzzy';
    dreamDate: string;
    fuzzyEra: string;
    dreamType: DreamRecordDto['dreamType'];
    lucidityScore: 1 | 2 | 3 | 4 | 5;
    sensory: SensoryMap;
    status: DreamRecordDto['status'];
    openWorkbench: boolean;
  }) => Promise<void>;

  addManualEntity: (dreamId: string, entityType: EntityType, name: string) => Promise<void>;
  unlinkEntity: (dreamId: string, entityId: string) => Promise<void>;
  runAiExtract: (dreamId: string) => Promise<void>;
  reviewAiCandidate: (dreamId: string, idx: number, accept: boolean) => Promise<void>;
  sendAiChat: (dreamId: string, perspective: AiPerspective, text: string) => Promise<void>;
  createSeriesForDream: (dreamId: string, seriesName: string) => Promise<void>;

  batchPasteImport: (rawText: string) => Promise<void>;
  importDraftText: (content: string, sourceLabel: string) => Promise<void>;
  importNativeFiles: (paths: string[]) => Promise<void>;
  setWatchDir: (dir: string | null) => Promise<void>;
  scanInboxNow: () => Promise<void>;

  addDesensitizeRule: (findText: string, replaceText: string) => Promise<void>;
  removeDesensitizeRule: (ruleId: string) => Promise<void>;
  confirmPublish: (dreamId: string) => Promise<void>;
  likePost: (postId: string) => Promise<void>;
  addComment: (postId: string, text: string) => Promise<void>;

  backupSnapshot: () => Promise<void>;
  setPinLock: (pin: string | null) => Promise<void>;
  resetDemo: () => Promise<void>;
}

export interface AgentSlice {
  aiConfig: AiConfigDto | null;
  providers: AiProviderDto[];
  agentSkills: AgentSkillDto[];
  agentSessions: AgentSessionDto[];
  activeAgentSessionId: string | null;
  agentMessages: AgentMessageDto[];
  agentBusy: boolean;
  agentStreamingText: string;
  agentStreamId: string | null;
  agentPendingUserMessage: string | null;
  agentStreamingSessionId: string | null;

  setAiMode: (mode: AiMode) => Promise<void>;
  saveAiConfig: (input: AiSaveConfigInput) => Promise<boolean>;
  testAiConnection: () => Promise<void>;

  refreshProviders: () => Promise<void>;
  upsertProvider: (input: AiProviderSaveInput) => Promise<boolean>;
  deleteProvider: (providerId: string) => Promise<void>;
  activateProvider: (providerId: string, enableOnlineMode?: boolean) => Promise<void>;
  testProvider: (providerId: string) => Promise<ProviderTestResultDto | null>;
  fetchProviderModels: (providerId: string) => Promise<string[]>;
  probeProviderModels: (
    input: ProbeModelsInput
  ) => Promise<{ models: ProviderModelItemDto[]; error?: string }>;
  switchToLocalOllama: () => Promise<void>;

  loadAgentSkills: () => Promise<void>;
  upsertAgentSkill: (input: AgentSkillSaveInput) => Promise<AgentSkillDto | null>;
  deleteAgentSkill: (skillId: string) => Promise<boolean>;
  resetAgentSkill: (skillId: string) => Promise<AgentSkillDto | null>;

  loadAgentSessions: () => Promise<void>;
  createAgentSession: (
    title?: string,
    skillMode?: AgentSkillMode,
    linkedDreamId?: string | null
  ) => Promise<AgentSessionDto | null>;
  selectAgentSession: (sessionId: string) => Promise<void>;
  deleteAgentSession: (sessionId: string) => Promise<void>;
  sendAgentMessage: (
    userMessage: string,
    skillMode: AgentSkillMode,
    linkedDreamId?: string | null,
    linkedDreamIds?: string[]
  ) => Promise<{ errorCode?: string; errorMessage?: string }>;
  appendAgentStreamDelta: (streamId: string, delta: string) => void;
  cancelAgentStream: () => Promise<void>;
  applyAgentAction: (action: AgentActionSuggestionDto) => Promise<boolean>;
}

export interface UpdaterSlice {
  updateConfig: UpdateConfigDto | null;
  updateCheck: UpdateCheckResultDto | null;
  updateModalOpen: boolean;
  updateChecking: boolean;
  updateDownloading: boolean;
  updateProgress: UpdateProgressEvent | null;
  updateStaged: UpdateDownloadResultDto | null;
  updateError: string | null;

  lanDropOpen: boolean;
  lanDropRunning: boolean;
  storyBibleSeriesId: string | null;
  lucidPrefs: LucidPrefsDto;
  desktopPrefs: DesktopPrefsDto;

  loadUpdateConfig: () => Promise<void>;
  saveUpdateConfig: (channel: UpdateChannel, autoCheck: boolean) => Promise<void>;
  checkForUpdates: (silent?: boolean, overrideChannel?: UpdateChannel) => Promise<void>;
  setUpdateModalOpen: (open: boolean) => void;
  downloadLatestUpdate: () => Promise<void>;
  cancelUpdateDownload: () => Promise<void>;
  applyDownloadedUpdate: () => Promise<void>;
  skipLatestUpdateVersion: () => Promise<void>;

  setLanDropOpen: (open: boolean) => void;
  setLanDropRunning: (running: boolean) => void;
  setStoryBibleSeriesId: (seriesId: string | null) => void;
  setDesktopPrefs: (prefs: DesktopPrefsDto) => void;
  saveLucidPrefs: (prefs: LucidPrefsDto) => void;
  togglePinnedDreamSign: (label: string) => void;
}

export type VaultStoreState = VaultSlice & AgentSlice & UpdaterSlice;

export type AppSliceCreator<T> = StateCreator<VaultStoreState, [], [], T>;
