import { create } from 'zustand';
import { listen, UnlistenFn } from '@tauri-apps/api/event';
import {
  STREAK_MILESTONES,
  StreakMilestone,
  computeStreakSummary,
  getLocalIsoDate
} from '../core/streak';
import { DEFAULT_BUILTIN_SKILLS } from '../core/skillMarkdown';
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
} from '../types/domain';
import {
  bridge,
  buildDraftsFromPaste,
  buildSquarePostFromDream,
  createQuickEntity,
  isTauriRuntime,
  loadVaultStateLocal,
  saveVaultStateLocal,
  syncInlineEntitiesToVault
} from '../services/bridge';
import { createInitialVaultState } from '../services/seedData';
import type { NavPage } from '../components/Sidebar';

interface ToastItem {
  id: number;
  msg: string;
}

interface QuickDraftState {
  open: boolean;
  presetDate?: string;
  forceFuzzy?: boolean;
}

interface VaultStoreState {
  ready: boolean;
  vault: VaultState;
  status: VaultStatusDto | null;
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
  publishDreamId: string | null;
  posterDreamId: string | null;
  exportMode: 'counselor' | 'markdown' | null;
  activeCelebrationMilestone: StreakMilestone | null;
  toasts: ToastItem[];

  updateConfig: UpdateConfigDto | null;
  updateCheck: UpdateCheckResultDto | null;
  updateModalOpen: boolean;
  updateChecking: boolean;
  updateDownloading: boolean;
  updateProgress: UpdateProgressEvent | null;
  updateStaged: UpdateDownloadResultDto | null;
  updateError: string | null;

  lanDropOpen: boolean;
  storyBibleSeriesId: string | null;
  lucidPrefs: LucidPrefsDto;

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
  setSettingsOpen: (open: boolean) => void;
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

  loadUpdateConfig: () => Promise<void>;
  saveUpdateConfig: (channel: UpdateChannel, autoCheck: boolean) => Promise<void>;
  checkForUpdates: (silent?: boolean, overrideChannel?: UpdateChannel) => Promise<void>;
  setUpdateModalOpen: (open: boolean) => void;
  downloadLatestUpdate: () => Promise<void>;
  cancelUpdateDownload: () => Promise<void>;
  applyDownloadedUpdate: () => Promise<void>;
  skipLatestUpdateVersion: () => Promise<void>;

  setLanDropOpen: (open: boolean) => void;
  setStoryBibleSeriesId: (seriesId: string | null) => void;
  saveLucidPrefs: (prefs: LucidPrefsDto) => void;
  togglePinnedDreamSign: (label: string) => void;
}

const pendingSaveTimers = new Map<string, number>();
const pendingSavePayloads = new Map<string, { dream: DreamRecordDto; syncEntities: boolean }>();

const LUCID_PREFS_KEY = 'dream_atlas_lucid_prefs_v1';
const DEFAULT_LUCID_PREFS: LucidPrefsDto = {
  enabled: false,
  intervalMinutes: 90,
  startHour: 9,
  endHour: 22,
  pinnedSigns: []
};

function loadLucidPrefsLocal(): LucidPrefsDto {
  if (typeof window === 'undefined') return DEFAULT_LUCID_PREFS;
  try {
    const raw = window.localStorage.getItem(LUCID_PREFS_KEY);
    if (!raw) return DEFAULT_LUCID_PREFS;
    const parsed = JSON.parse(raw) as Partial<LucidPrefsDto>;
    return {
      enabled: Boolean(parsed.enabled),
      intervalMinutes: typeof parsed.intervalMinutes === 'number' && parsed.intervalMinutes >= 15 ? parsed.intervalMinutes : 90,
      startHour: typeof parsed.startHour === 'number' ? parsed.startHour : 9,
      endHour: typeof parsed.endHour === 'number' ? parsed.endHour : 22,
      pinnedSigns: Array.isArray(parsed.pinnedSigns) ? parsed.pinnedSigns : []
    };
  } catch {
    return DEFAULT_LUCID_PREFS;
  }
}

function saveLucidPrefsLocal(prefs: LucidPrefsDto) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LUCID_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // ignore storage quota errors
  }
}

function applyThemeAttr(theme: ThemeId) {
  if (typeof document !== 'undefined') {
    document.body.setAttribute('data-theme', theme || 'starlight');
  }
}

export const useVaultStore = create<VaultStoreState>((set, get) => ({
  ready: false,
  vault: isTauriRuntime() ? createInitialVaultState() : loadVaultStateLocal(),
  status: null,
  aiConfig: null,
  providers: [],
  agentSkills: DEFAULT_BUILTIN_SKILLS,
  agentSessions: [],
  activeAgentSessionId: null,
  agentMessages: [],
  agentBusy: false,
  agentStreamingText: '',
  agentStreamId: null,
  agentPendingUserMessage: null,
  agentStreamingSessionId: null,
  locked: false,
  page: 'timeline',
  activeDreamId: 'd1',
  atlasFocusNode: null,
  aiBusy: false,
  zenOpen: false,
  quickDraftState: { open: false },
  importOpen: false,
  searchOpen: false,
  settingsOpen: false,
  publishDreamId: null,
  posterDreamId: null,
  exportMode: null,
  activeCelebrationMilestone: null,
  toasts: [],

  updateConfig: null,
  updateCheck: null,
  updateModalOpen: false,
  updateChecking: false,
  updateDownloading: false,
  updateProgress: null,
  updateStaged: null,
  updateError: null,

  lanDropOpen: false,
  storyBibleSeriesId: null,
  lucidPrefs: loadLucidPrefsLocal(),

  toast: (msg: string) => {
    const id = Date.now() + Math.random();
    set(s => ({ toasts: [...s.toasts, { id, msg }] }));
    window.setTimeout(() => {
      set(s => ({ toasts: s.toasts.filter(t => t.id !== id) }));
    }, 3000);
  },

  initApp: async () => {
    const unlisteners: UnlistenFn[] = [];
    const [bootRes, statusRes, aiRes, provRes, updCfgRes] = await Promise.all([
      bridge.bootstrapVault(),
      bridge.getVaultStatus(),
      bridge.getAiConfig(),
      bridge.listProviders(),
      bridge.getUpdateConfig()
    ]);
    const loadedUpdCfg = updCfgRes.ok && updCfgRes.data ? updCfgRes.data : null;

    if (bootRes.ok && bootRes.data) {
      const normalizedBoot: VaultState = {
        ...bootRes.data,
        celebrationEnabled: bootRes.data.celebrationEnabled ?? true,
        realityLogs: bootRes.data.realityLogs ?? [],
        celebratedMilestones: bootRes.data.celebratedMilestones ?? []
      };
      applyThemeAttr(normalizedBoot.theme);
      set({
        vault: normalizedBoot,
        activeDreamId: normalizedBoot.dreams[0]?.id ?? 'd1',
        status: statusRes.ok && statusRes.data ? statusRes.data : null,
        aiConfig: aiRes.ok && aiRes.data ? aiRes.data : null,
        providers: provRes.ok && provRes.data ? provRes.data : [],
        updateConfig: loadedUpdCfg,
        locked: Boolean(statusRes.ok && statusRes.data?.hasPinLock),
        ready: true
      });
    } else {
      applyThemeAttr(get().vault.theme);
      set({
        providers: provRes.ok && provRes.data ? provRes.data : [],
        updateConfig: loadedUpdCfg,
        ready: true
      });
      get().toast(bootRes.error?.message ?? '初始化本地数据库失败');
    }

    let autoUpdateTimer: number | null = null;
    if (isTauriRuntime()) {
      const u1 = await listen<{ count: number; sourceChannel: string }>(
        'inbox://draft-ingested',
        async ev => {
          await get().refreshVault();
          get().toast(`同步收件箱自动收录了 ${ev.payload.count} 条梦境草稿`);
        }
      );
      const u2 = await listen('app://open-zen-capture', () => {
        set({ zenOpen: true });
      });
      const u3 = await listen<UpdateProgressEvent>('updater://progress', ev => {
        set({ updateProgress: ev.payload });
      });
      unlisteners.push(u1, u2, u3);

      if (loadedUpdCfg?.autoCheck !== false) {
        autoUpdateTimer = window.setTimeout(() => {
          void get().checkForUpdates(true);
        }, 3000);
      }
    }

    let lastRealityCheckAt = Date.now();
    const lucidCheckTimer = window.setInterval(() => {
      const prefs = get().lucidPrefs;
      if (!prefs.enabled) return;
      const now = new Date();
      const hour = now.getHours();
      const inWindow =
        prefs.startHour <= prefs.endHour
          ? hour >= prefs.startHour && hour <= prefs.endHour
          : hour >= prefs.startHour || hour <= prefs.endHour;
      if (!inWindow) return;
      const elapsedMin = (Date.now() - lastRealityCheckAt) / 60000;
      if (elapsedMin >= Math.max(15, prefs.intervalMinutes)) {
        lastRealityCheckAt = Date.now();
        const pinned = prefs.pinnedSigns[0];
        get().toast(
          pinned
            ? `🌀 现实检验提醒（关注梦兆：${pinned}）：环顾四周、数一数手指并确认当前是否在做梦`
            : '🌀 现实检验提醒：看看双手、重读一次文字，确认此刻是否处于梦境'
        );
      }
    }, 60_000);

    return () => {
      if (autoUpdateTimer !== null) {
        window.clearTimeout(autoUpdateTimer);
      }
      window.clearInterval(lucidCheckTimer);
      unlisteners.forEach(fn => fn());
    };
  },

  refreshVault: async () => {
    const [bootRes, statusRes] = await Promise.all([
      bridge.bootstrapVault(),
      bridge.getVaultStatus()
    ]);
    if (bootRes.ok && bootRes.data) {
      applyThemeAttr(bootRes.data.theme);
      set({
        vault: bootRes.data,
        status: statusRes.ok && statusRes.data ? statusRes.data : get().status
      });
    }
  },

  refreshStatusAndAiConfig: async () => {
    const [statusRes, aiRes] = await Promise.all([bridge.getVaultStatus(), bridge.getAiConfig()]);
    set({
      status: statusRes.ok && statusRes.data ? statusRes.data : get().status,
      aiConfig: aiRes.ok && aiRes.data ? aiRes.data : get().aiConfig
    });
  },

  unlockVault: async (pin: string) => {
    const res = await bridge.verifyPinLock(pin);
    if (res.ok && res.data) {
      set({ locked: false });
      return true;
    }
    get().toast('PIN 密码不正确');
    return false;
  },

  setPage: page => {
    void get().flushPendingDreamSaves();
    set({ page });
  },
  setActiveDreamId: activeDreamId => {
    void get().flushPendingDreamSaves();
    set({ activeDreamId });
  },
  setAtlasFocusNode: atlasFocusNode => set({ atlasFocusNode }),
  setZenOpen: zenOpen => set({ zenOpen }),
  setQuickDraftState: quickDraftState => set({ quickDraftState }),
  setImportOpen: importOpen => set({ importOpen }),
  setSearchOpen: searchOpen => set({ searchOpen }),
  setSettingsOpen: settingsOpen => {
    if (settingsOpen) void get().refreshStatusAndAiConfig();
    set({ settingsOpen });
  },
  setPublishDreamId: publishDreamId => set({ publishDreamId }),
  setPosterDreamId: posterDreamId => set({ posterDreamId }),
  setExportMode: exportMode => set({ exportMode }),

  setTheme: async theme => {
    applyThemeAttr(theme);
    set(s => {
      const next = { ...s.vault, theme };
      saveVaultStateLocal(next);
      return { vault: next };
    });
    await bridge.updateSettings({ theme });
  },

  toggleHeroCollapsed: async () => {
    const nextVal = !get().vault.heroCollapsed;
    set(s => {
      const next = { ...s.vault, heroCollapsed: nextVal };
      saveVaultStateLocal(next);
      return { vault: next };
    });
    await bridge.updateSettings({ heroCollapsed: nextVal });
  },

  setCelebrationEnabled: async enabled => {
    set(s => {
      const next = { ...s.vault, celebrationEnabled: enabled };
      saveVaultStateLocal(next);
      return { vault: next };
    });
    await bridge.updateSettings({ celebrationEnabled: enabled });
    get().toast(enabled ? '已开启星轨里程碑庆祝动效' : '已关闭星轨庆祝动效（仍保留徽章与连签统计）');
  },

  checkAndTriggerStreakCelebration: async () => {
    const { vault } = get();
    const summary = computeStreakSummary(
      vault.dreams,
      vault.realityLogs,
      vault.celebratedMilestones
    );
    const pending = summary.pendingCelebration;
    if (!pending) return;

    const newlyCelebrated = STREAK_MILESTONES.filter(
      m => m.days <= pending.days && !vault.celebratedMilestones.includes(m.days)
    ).map(m => m.days);
    const updatedMarks = Array.from(
      new Set([...vault.celebratedMilestones, ...newlyCelebrated])
    ).sort((a, b) => a - b);

    set(s => {
      const next = { ...s.vault, celebratedMilestones: updatedMarks };
      saveVaultStateLocal(next);
      return {
        vault: next,
        activeCelebrationMilestone: s.vault.celebrationEnabled ? pending : null
      };
    });

    if (isTauriRuntime()) {
      for (const days of newlyCelebrated) {
        await bridge.markMilestoneCelebrated(days);
      }
    }

    if (!vault.celebrationEnabled) {
      get().toast(`已达成连续 ${pending.days} 天「${pending.title}」星章！`);
    }
  },

  upsertRealityLog: async log => {
    if (log.logDate > getLocalIsoDate()) {
      get().toast('该日期尚未到来，不能提前签到打卡');
      return;
    }
    if (isTauriRuntime()) {
      const res = await bridge.upsertRealityLog(log);
      if (!res.ok || !res.data) {
        get().toast(res.error?.message ?? '保存每日状态失败');
        return;
      }
      log = res.data;
    }

    set(s => {
      const exists = s.vault.realityLogs.some(r => r.logDate === log.logDate);
      const nextLogs = exists
        ? s.vault.realityLogs.map(r => (r.logDate === log.logDate ? log : r))
        : [log, ...s.vault.realityLogs];
      const nextVault = { ...s.vault, realityLogs: nextLogs };
      saveVaultStateLocal(nextVault);
      return { vault: nextVault };
    });

    await get().checkAndTriggerStreakCelebration();
  },

  quickCheckInNoDream: async dateIso => {
    const todayIso = getLocalIsoDate();
    const targetDate = dateIso || todayIso;
    if (targetDate > todayIso) {
      get().toast('该日期尚未到来，不能提前签到打卡');
      return;
    }
    const existing = get().vault.realityLogs.find(r => r.logDate === targetDate);
    await get().upsertRealityLog({
      logDate: targetDate,
      dreamRecallState: existing?.dreamRecallState ?? 'none',
      sleepQuality: existing?.sleepQuality ?? 4,
      stressLevel: existing?.stressLevel ?? null,
      physioTags: existing?.physioTags ?? [],
      notes: existing?.notes ?? ''
    });
    get().toast(`已完成 ${targetDate} 星夜观测打卡`);
  },

  dismissCelebration: () => set({ activeCelebrationMilestone: null }),

  replayCelebration: days => {
    const found = STREAK_MILESTONES.find(m => m.days === days);
    if (found) set({ activeCelebrationMilestone: found });
  },

  setAiMode: async aiMode => {
    set(s => {
      const next = { ...s.vault, aiMode };
      saveVaultStateLocal(next);
      return {
        vault: next,
        aiConfig: s.aiConfig ? { ...s.aiConfig, mode: aiMode } : s.aiConfig
      };
    });
    await bridge.updateSettings({ aiMode });
    get().toast(
      aiMode === 'offline'
        ? '已切换至「本地离线模式」'
        : aiMode === 'local'
          ? '已切换至「本地 Ollama 私有模型」'
          : '已切换至「云端大模型 API」'
    );
  },

  saveAiConfig: async input => {
    if (!isTauriRuntime()) {
      await get().setAiMode(input.mode);
      return true;
    }
    const res = await bridge.saveAiConfig(input);
    if (!res.ok || !res.data) {
      get().toast(res.error?.message ?? '保存 AI 配置失败');
      return false;
    }
    set(s => ({
      aiConfig: res.data!,
      vault: { ...s.vault, aiMode: res.data!.mode }
    }));
    get().toast('AI 配置与密钥已安全保存');
    return true;
  },

  testAiConnection: async () => {
    if (!isTauriRuntime()) {
      get().toast('请在桌面端运行测试真实 AI 连通性');
      return;
    }
    const res = await bridge.testAiConnection();
    if (res.ok && res.data) {
      get().toast(res.data);
    } else {
      get().toast(res.error?.message ?? 'AI 连接检测失败');
    }
  },

  refreshProviders: async () => {
    const res = await bridge.listProviders();
    if (res.ok && res.data) {
      set({ providers: res.data });
    }
  },

  upsertProvider: async input => {
    const res = await bridge.upsertProvider(input);
    if (!res.ok || !res.data) {
      get().toast(res.error?.message ?? '保存供应商配置失败');
      return false;
    }
    set({ providers: res.data });
    if (input.activate) {
      const nextMode: AiMode = input.protocol === 'ollama' ? 'local' : 'cloud';
      if (get().vault.aiMode !== nextMode) {
        await get().setAiMode(nextMode);
      } else {
        await get().refreshStatusAndAiConfig();
      }
    } else {
      await get().refreshStatusAndAiConfig();
    }
    get().toast(`已保存供应商「${input.name}」${input.apiKey ? '（密钥已存入系统 Keyring）' : ''}`);
    return true;
  },

  deleteProvider: async providerId => {
    const target = get().providers.find(p => p.id === providerId);
    const res = await bridge.deleteProvider(providerId);
    if (!res.ok || !res.data) {
      get().toast(res.error?.message ?? '删除供应商失败');
      return;
    }
    set({ providers: res.data });
    get().toast(`已移除供应商「${target?.name ?? providerId}」`);
  },

  activateProvider: async (providerId, enableOnlineMode = true) => {
    const res = await bridge.activateProvider(providerId);
    if (!res.ok || !res.data) {
      get().toast(res.error?.message ?? '切换供应商失败');
      return;
    }
    set({ providers: res.data });
    const active = res.data.find(p => p.isActive);
    if (active && enableOnlineMode) {
      const nextMode: AiMode = active.protocol === 'ollama' ? 'local' : 'cloud';
      if (get().vault.aiMode !== nextMode) {
        await get().setAiMode(nextMode);
      } else {
        await get().refreshStatusAndAiConfig();
        get().toast(`已切换至「${active.name}」(${active.model})`);
      }
    } else if (active) {
      get().toast(`已预设默认供应商「${active.name}」`);
    }
  },

  testProvider: async providerId => {
    const res = await bridge.testProvider(providerId);
    if (!res.ok || !res.data) {
      get().toast(res.error?.message ?? '测速失败');
      return null;
    }
    await get().refreshProviders();
    get().toast(res.data.message);
    return res.data;
  },

  fetchProviderModels: async providerId => {
    const res = await bridge.fetchProviderModels(providerId);
    if (!res.ok || !res.data) {
      get().toast(res.error?.message ?? '拉取模型列表失败');
      return [];
    }
    get().toast(`已获取 ${res.data.length} 个可用模型`);
    return res.data;
  },

  probeProviderModels: async input => {
    const res = await bridge.probeProviderModels(input);
    if (!res.ok || !res.data) {
      return {
        models: [],
        error: res.error?.message ?? '拉取模型列表失败'
      };
    }
    return { models: res.data };
  },

  switchToLocalOllama: async () => {
    const ollama =
      get().providers.find(p => p.protocol === 'ollama') ??
      get().providers.find(p => p.vendorPreset === 'ollama');
    if (ollama) {
      await get().activateProvider(ollama.id, true);
    } else {
      await get().setAiMode('local');
    }
  },

  loadAgentSkills: async () => {
    const res = await bridge.listAgentSkills();
    if (res.ok && res.data && res.data.length > 0) {
      set({ agentSkills: res.data });
    }
  },

  upsertAgentSkill: async input => {
    const res = await bridge.upsertAgentSkill(input);
    if (!res.ok || !res.data) {
      get().toast(res.error?.message ?? '保存技能失败');
      return null;
    }
    const saved = res.data;
    const listRes = await bridge.listAgentSkills();
    if (listRes.ok && listRes.data) {
      set({ agentSkills: listRes.data });
    } else {
      set(s => {
        const exists = s.agentSkills.some(sk => sk.id === saved.id);
        return {
          agentSkills: exists
            ? s.agentSkills.map(sk => (sk.id === saved.id ? saved : sk))
            : [...s.agentSkills, saved]
        };
      });
    }
    get().toast(`已保存技能「${saved.icon} ${saved.name}」`);
    return saved;
  },

  deleteAgentSkill: async skillId => {
    const res = await bridge.deleteAgentSkill(skillId);
    if (!res.ok) {
      get().toast(res.error?.message ?? '删除技能失败');
      return false;
    }
    set(s => ({
      agentSkills: s.agentSkills.filter(sk => sk.id !== skillId)
    }));
    get().toast('已删除自定义技能');
    return true;
  },

  resetAgentSkill: async skillId => {
    const res = await bridge.resetAgentSkill(skillId);
    if (!res.ok || !res.data) {
      get().toast(res.error?.message ?? '恢复默认失败');
      return null;
    }
    const restored = res.data;
    set(s => ({
      agentSkills: s.agentSkills.map(sk => (sk.id === restored.id ? restored : sk))
    }));
    get().toast(`已将「${restored.icon} ${restored.name}」恢复为默认设定`);
    return restored;
  },

  loadAgentSessions: async () => {
    const res = await bridge.listAgentSessions();
    if (!res.ok || !res.data) return;
    const sessions = res.data;
    const currentId = get().activeAgentSessionId;
    const targetId =
      currentId && sessions.some(s => s.id === currentId) ? currentId : (sessions[0]?.id ?? null);
    set({ agentSessions: sessions, activeAgentSessionId: targetId });
    if (targetId) {
      const msgs = await bridge.getAgentMessages(targetId);
      if (msgs.ok && msgs.data) {
        set({ agentMessages: msgs.data });
      }
    } else {
      set({ agentMessages: [] });
    }
  },

  createAgentSession: async (title, skillMode = 'detective', linkedDreamId = null) => {
    const res = await bridge.createAgentSession(title, skillMode, linkedDreamId);
    if (!res.ok || !res.data) {
      get().toast(res.error?.message ?? '新建星梦会话失败');
      return null;
    }
    const created = res.data;
    set(s => ({
      agentSessions: [created, ...s.agentSessions],
      activeAgentSessionId: created.id,
      agentMessages: []
    }));
    return created;
  },

  selectAgentSession: async sessionId => {
    set({ activeAgentSessionId: sessionId });
    const res = await bridge.getAgentMessages(sessionId);
    if (res.ok && res.data) {
      set({ agentMessages: res.data });
    }
  },

  deleteAgentSession: async sessionId => {
    const res = await bridge.deleteAgentSession(sessionId);
    if (!res.ok) {
      get().toast(res.error?.message ?? '删除会话失败');
      return;
    }
    const remaining = get().agentSessions.filter(s => s.id !== sessionId);
    const nextId =
      get().activeAgentSessionId === sessionId
        ? (remaining[0]?.id ?? null)
        : get().activeAgentSessionId;
    set({ agentSessions: remaining, activeAgentSessionId: nextId });
    if (nextId) {
      const msgs = await bridge.getAgentMessages(nextId);
      set({ agentMessages: msgs.ok && msgs.data ? msgs.data : [] });
    } else {
      set({ agentMessages: [] });
    }
  },

  appendAgentStreamDelta: (streamId, delta) => {
    set(s => {
      if (s.agentStreamId !== streamId) return {};
      return { agentStreamingText: s.agentStreamingText + delta };
    });
  },

  cancelAgentStream: async () => {
    const sid = get().agentStreamId;
    if (!sid) return;
    await bridge.cancelAgentStream(sid);
    get().toast('正在停止生成并保留已输出内容…');
  },

  applyAgentAction: async action => {
    const { vault } = get();
    const targetDreamIds =
      action.dreamIds && action.dreamIds.length > 0
        ? action.dreamIds
        : vault.dreams[0]
          ? [vault.dreams[0].id]
          : [];
    if (targetDreamIds.length === 0) {
      get().toast('没有可关联的目标梦境');
      return false;
    }

    if (action.actionType === 'create_series') {
      const seriesName =
        String(action.payload?.seriesName || action.title || '').trim() || '新建连续梦系列';
      await get().createSeriesForDream(targetDreamIds[0], seriesName);
      if (targetDreamIds.length > 1) {
        const createdSeries = get().vault.series[get().vault.series.length - 1];
        if (createdSeries) {
          for (const did of targetDreamIds.slice(1)) {
            const d = get().vault.dreams.find(x => x.id === did);
            if (d) get().updateDream({ ...d, seriesId: createdSeries.id });
          }
        }
      }
      return true;
    }

    if (action.actionType === 'assign_series') {
      const seriesId = String(action.payload?.seriesId || '').trim();
      const seriesName = String(action.payload?.seriesName || '').trim();
      const matched =
        vault.series.find(s => s.id === seriesId) ??
        vault.series.find(s => s.name === seriesName);
      if (matched) {
        for (const did of targetDreamIds) {
          const d = get().vault.dreams.find(x => x.id === did);
          if (d) get().updateDream({ ...d, seriesId: matched.id });
        }
        get().toast(`已将 ${targetDreamIds.length} 场梦归入《${matched.name}》`);
        return true;
      }
      if (seriesName) {
        await get().createSeriesForDream(targetDreamIds[0], seriesName);
        return true;
      }
    }

    if (action.actionType === 'add_tags') {
      const rawTags = Array.isArray(action.payload?.tags)
        ? action.payload.tags.map(t => String(t).trim()).filter(Boolean)
        : [];
      if (rawTags.length > 0) {
        for (const did of targetDreamIds) {
          const d = get().vault.dreams.find(x => x.id === did);
          if (d) {
            const merged = Array.from(new Set([...d.emotionTags, ...rawTags]));
            get().updateDream({ ...d, emotionTags: merged });
          }
        }
        get().toast(`已为 ${targetDreamIds.length} 场梦添加标签：${rawTags.join('、')}`);
        return true;
      }
    }

    if (action.actionType === 'set_reality_anchor') {
      const anchor = String(action.payload?.realityAnchor || '').trim();
      if (anchor) {
        const d = get().vault.dreams.find(x => x.id === targetDreamIds[0]);
        if (d) {
          get().updateDream({ ...d, realityAnchor: anchor });
          get().toast('已更新梦境「现实锚点」');
          return true;
        }
      }
    }

    get().toast(`暂不支持该动作类型：${action.actionType}`);
    return false;
  },

  updateEntity: async (entityId, name, entityType, aliases, isRealWorld, description) => {
    const res = await bridge.updateEntity(
      entityId,
      name,
      entityType,
      aliases,
      isRealWorld,
      description
    );
    if (!res.ok || !res.data) {
      get().toast(res.error?.message ?? '更新实体档案失败');
      return;
    }
    set(s => {
      const nextVault = { ...s.vault, entities: res.data! };
      saveVaultStateLocal(nextVault);
      return { vault: nextVault };
    });
    get().toast(`已更新实体百科「${name.trim()}」`);
  },

  mergeEntities: async (sourceId, targetId) => {
    const res = await bridge.mergeEntities(sourceId, targetId);
    if (!res.ok || !res.data) {
      get().toast(res.error?.message ?? '合并实体失败');
      return;
    }
    set({ vault: res.data });
    saveVaultStateLocal(res.data);
    get().toast('已成功合并重复实体并迁移所有历史双链');
  },

  addDreamRelation: async (sourceDreamId, targetDreamId, relationType) => {
    const res = await bridge.addDreamRelation(sourceDreamId, targetDreamId, relationType);
    if (!res.ok || !res.data) {
      get().toast(res.error?.message ?? '建立跨梦关联失败');
      return;
    }
    set(s => {
      const nextVault = { ...s.vault, dreamRelations: res.data! };
      saveVaultStateLocal(nextVault);
      return { vault: nextVault };
    });
    get().toast('已建立手动跨梦关联');
  },

  deleteDreamRelation: async relationId => {
    const res = await bridge.deleteDreamRelation(relationId);
    if (!res.ok || !res.data) {
      get().toast(res.error?.message ?? '解除关联失败');
      return;
    }
    set(s => {
      const nextVault = { ...s.vault, dreamRelations: res.data! };
      saveVaultStateLocal(nextVault);
      return { vault: nextVault };
    });
    get().toast('已解除跨梦关联');
  },

  sendAgentMessage: async (userMessage, skillMode, linkedDreamId = null, linkedDreamIds = []) => {
    const trimmed = userMessage.trim();
    if (!trimmed) return {};
    const normalizedIds = Array.from(
      new Set([
        ...linkedDreamIds.filter(Boolean),
        ...(linkedDreamId ? [linkedDreamId] : [])
      ])
    );
    const primaryLinkedId = normalizedIds[0] ?? null;

    let sessionId = get().activeAgentSessionId;
    if (!sessionId) {
      const created = await get().createAgentSession(
        trimmed.slice(0, 18),
        skillMode,
        primaryLinkedId
      );
      if (!created) return { errorCode: 'ERR_SESSION_CREATE' };
      sessionId = created.id;
    }

    const streamId = `st_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    set({
      agentBusy: true,
      agentStreamingText: '',
      agentStreamId: streamId,
      agentPendingUserMessage: trimmed,
      agentStreamingSessionId: sessionId
    });
    try {
      const res = await bridge.sendAgentMessageStream(get().vault.aiMode, {
        sessionId,
        skillMode,
        content: trimmed,
        linkedDreamId: primaryLinkedId,
        linkedDreamIds: normalizedIds,
        streamId
      });
      if (!res.ok || !res.data) {
        return {
          errorCode: res.error?.code,
          errorMessage: res.error?.message ?? 'Agent 响应失败'
        };
      }
      const reply = res.data;
      set(s => ({
        agentMessages: [...s.agentMessages, reply.userMessage, reply.assistantMessage]
      }));
      const sessRes = await bridge.listAgentSessions();
      if (sessRes.ok && sessRes.data) {
        set({ agentSessions: sessRes.data });
      }
      return {};
    } finally {
      set({
        agentBusy: false,
        agentStreamingText: '',
        agentStreamId: null,
        agentPendingUserMessage: null,
        agentStreamingSessionId: null
      });
    }
  },

  updateDream: (updated, syncEntities = false) => {
    const now = new Date().toISOString();
    let nextDream: DreamRecordDto = { ...updated, updatedAt: now };
    set(s => {
      let nextEntities = s.vault.entities;
      if (syncEntities && !isTauriRuntime()) {
        const synced = syncInlineEntitiesToVault(nextDream, s.vault.entities);
        nextDream = synced.dream;
        nextEntities = synced.entities;
      }
      const nextVault: VaultState = {
        ...s.vault,
        entities: nextEntities,
        dreams: s.vault.dreams.map(d => (d.id === nextDream.id ? nextDream : d))
      };
      saveVaultStateLocal(nextVault);
      return { vault: nextVault };
    });

    if (isTauriRuntime()) {
      const prevTimer = pendingSaveTimers.get(nextDream.id);
      if (prevTimer) window.clearTimeout(prevTimer);
      pendingSavePayloads.set(nextDream.id, { dream: nextDream, syncEntities });
      const timer = window.setTimeout(async () => {
        pendingSaveTimers.delete(nextDream.id);
        const payload = pendingSavePayloads.get(nextDream.id);
        pendingSavePayloads.delete(nextDream.id);
        if (!payload) return;
        const res = await bridge.upsertDream(payload.dream, payload.syncEntities);
        if (res.ok && res.data) {
          const [savedDream, allEntities] = res.data;
          set(s => ({
            vault: {
              ...s.vault,
              entities: allEntities,
              dreams: s.vault.dreams.map(d =>
                d.id === savedDream.id
                  ? pendingSavePayloads.has(savedDream.id)
                    ? { ...d, confirmedEntityIds: savedDream.confirmedEntityIds }
                    : savedDream
                  : d
              )
            }
          }));
        }
      }, 350);
      pendingSaveTimers.set(nextDream.id, timer);
    }
  },

  flushPendingDreamSaves: async () => {
    if (!isTauriRuntime() || pendingSavePayloads.size === 0) return;
    const entries = Array.from(pendingSavePayloads.entries());
    pendingSavePayloads.clear();
    for (const [id, payload] of entries) {
      const t = pendingSaveTimers.get(id);
      if (t) {
        window.clearTimeout(t);
        pendingSaveTimers.delete(id);
      }
      await bridge.upsertDream(payload.dream, payload.syncEntities);
    }
  },

  deleteDream: async dreamId => {
    const t = pendingSaveTimers.get(dreamId);
    if (t) {
      window.clearTimeout(t);
      pendingSaveTimers.delete(dreamId);
    }
    pendingSavePayloads.delete(dreamId);

    if (isTauriRuntime()) {
      const res = await bridge.deleteDream(dreamId);
      if (!res.ok) {
        get().toast(res.error?.message ?? '删除失败');
        return;
      }
    }
    set(s => {
      const remaining = s.vault.dreams.filter(d => d.id !== dreamId);
      const nextVault = { ...s.vault, dreams: remaining };
      saveVaultStateLocal(nextVault);
      return {
        vault: nextVault,
        activeDreamId:
          s.activeDreamId === dreamId ? (remaining[0]?.id ?? '') : s.activeDreamId,
        page: s.page === 'workbench' && s.activeDreamId === dreamId ? 'timeline' : s.page
      };
    });
    get().toast('已删除梦境记录');
  },

  saveZenDream: async (content, sensory, openWorkbench, audioPath = null) => {
    const now = new Date().toISOString();
    const today = getLocalIsoDate();
    const newDream: DreamRecordDto = {
      id: `d_zen_${Date.now()}`,
      title: '',
      rawContent: content,
      acts: [],
      dateType: 'exact',
      dreamDate: today,
      fuzzyEra: '',
      eraOrder: get().vault.dreams.length + 2,
      eraLabel: today,
      dreamType: 'vivid',
      lucidityScore: 3,
      sensoryIntensities: sensory,
      emotionTags: [],
      realityAnchor: '清晨 60s 速记捕获',
      status: 'draft',
      sourceLabel: '晨间暗光速记',
      audioPath: audioPath ?? null,
      seriesId: null,
      isPublic: false,
      publicPostId: null,
      confirmedEntityIds: [],
      aiSuggestions: [],
      aiChat: [],
      novelChapters: [],
      createdAt: now,
      updatedAt: now
    };
    set({ zenOpen: false });

    if (isTauriRuntime()) {
      const res = await bridge.upsertDream(newDream, true);
      if (!res.ok || !res.data) {
        get().toast(res.error?.message ?? '保存速记失败');
        return;
      }
      const [saved, allEntities] = res.data;
      set(s => ({
        vault: {
          ...s.vault,
          entities: allEntities,
          dreams: [saved, ...s.vault.dreams]
        },
        activeDreamId: openWorkbench ? saved.id : s.activeDreamId,
        page: openWorkbench ? 'workbench' : 'timeline'
      }));
    } else {
      set(s => {
        const synced = syncInlineEntitiesToVault(newDream, s.vault.entities);
        const nextVault = {
          ...s.vault,
          entities: synced.entities,
          dreams: [synced.dream, ...s.vault.dreams]
        };
        saveVaultStateLocal(nextVault);
        return {
          vault: nextVault,
          activeDreamId: openWorkbench ? synced.dream.id : s.activeDreamId,
          page: openWorkbench ? 'workbench' : 'timeline'
        };
      });
    }
    if (!openWorkbench) {
      get().toast('已存入「待整理草稿」，安心再睡个回笼觉吧');
    }
    await get().checkAndTriggerStreakCelebration();
  },

  saveQuickDraft: async input => {
    if (input.dateType === 'exact' && input.dreamDate > getLocalIsoDate()) {
      get().toast('该日期尚未到来，不能提前记录梦境');
      return;
    }
    const now = new Date().toISOString();
    const newDream: DreamRecordDto = {
      id: `d_${Date.now()}`,
      title: input.title,
      rawContent: input.content,
      acts: [],
      dateType: input.dateType,
      dreamDate: input.dateType === 'exact' ? input.dreamDate : null,
      fuzzyEra: input.dateType === 'fuzzy' ? input.fuzzyEra : '',
      eraOrder: get().vault.dreams.length + 2,
      eraLabel: input.dateType === 'exact' ? input.dreamDate : '老梦补录',
      dreamType: input.dreamType,
      lucidityScore: input.lucidityScore,
      sensoryIntensities: input.sensory,
      emotionTags: [],
      realityAnchor: '',
      status: input.status,
      sourceLabel: '桌面端记录',
      audioPath: null,
      seriesId: null,
      isPublic: false,
      publicPostId: null,
      confirmedEntityIds: [],
      aiSuggestions: [],
      aiChat: [],
      novelChapters: [],
      createdAt: now,
      updatedAt: now
    };
    set({ quickDraftState: { open: false } });

    if (isTauriRuntime()) {
      const res = await bridge.upsertDream(newDream, true);
      if (!res.ok || !res.data) {
        get().toast(res.error?.message ?? '保存梦境失败');
        return;
      }
      const [saved, allEntities] = res.data;
      set(s => ({
        vault: {
          ...s.vault,
          entities: allEntities,
          dreams: [saved, ...s.vault.dreams]
        },
        activeDreamId: input.openWorkbench ? saved.id : s.activeDreamId,
        page: input.openWorkbench ? 'workbench' : 'timeline'
      }));
    } else {
      set(s => {
        const synced = syncInlineEntitiesToVault(newDream, s.vault.entities);
        const nextVault = {
          ...s.vault,
          entities: synced.entities,
          dreams: [synced.dream, ...s.vault.dreams]
        };
        saveVaultStateLocal(nextVault);
        return {
          vault: nextVault,
          activeDreamId: input.openWorkbench ? synced.dream.id : s.activeDreamId,
          page: input.openWorkbench ? 'workbench' : 'timeline'
        };
      });
    }
    if (!input.openWorkbench) {
      get().toast(input.status === 'draft' ? '已存为「待整理草稿」' : '梦境已保存并整理');
    }
    await get().checkAndTriggerStreakCelebration();
  },

  addManualEntity: async (dreamId, entityType, name) => {
    if (isTauriRuntime()) {
      await get().flushPendingDreamSaves();
      const res = await bridge.linkManualEntity(dreamId, entityType, name);
      if (!res.ok || !res.data) {
        get().toast(res.error?.message ?? '关联实体失败');
        return;
      }
      const { entity, confirmedEntityIds } = res.data;
      set(s => ({
        vault: {
          ...s.vault,
          entities: s.vault.entities.some(e => e.id === entity.id)
            ? s.vault.entities
            : [...s.vault.entities, entity],
          dreams: s.vault.dreams.map(d =>
            d.id === dreamId ? { ...d, confirmedEntityIds } : d
          )
        }
      }));
    } else {
      set(s => {
        let ent = s.vault.entities.find(e => e.normalizedName === name.toLowerCase());
        const nextEntities = [...s.vault.entities];
        if (!ent) {
          ent = createQuickEntity(entityType, name, '手动添加的档案实体');
          nextEntities.push(ent);
        }
        const nextVault = {
          ...s.vault,
          entities: nextEntities,
          dreams: s.vault.dreams.map(d =>
            d.id === dreamId && !d.confirmedEntityIds.includes(ent!.id)
              ? { ...d, confirmedEntityIds: [...d.confirmedEntityIds, ent!.id] }
              : d
          )
        };
        saveVaultStateLocal(nextVault);
        return { vault: nextVault };
      });
    }
    get().toast(`已关联实体「${name}」`);
  },

  unlinkEntity: async (dreamId, entityId) => {
    if (isTauriRuntime()) {
      await get().flushPendingDreamSaves();
      await bridge.unlinkEntity(dreamId, entityId);
    }
    set(s => {
      const nextVault = {
        ...s.vault,
        dreams: s.vault.dreams.map(d =>
          d.id === dreamId
            ? { ...d, confirmedEntityIds: d.confirmedEntityIds.filter(id => id !== entityId) }
            : d
        )
      };
      saveVaultStateLocal(nextVault);
      return { vault: nextVault };
    });
  },

  runAiExtract: async dreamId => {
    const target = get().vault.dreams.find(d => d.id === dreamId);
    if (!target) return;
    if (isTauriRuntime()) await get().flushPendingDreamSaves();

    set({ aiBusy: true });
    const res = await bridge.extractAiEntities(get().vault.aiMode, target);
    set({ aiBusy: false });

    if (!res.ok || !res.data) {
      get().toast(res.error?.message ?? 'AI 提取不可用');
      return;
    }
    const [candidates, allEntities] = res.data;
    set(s => {
      const nextVault = {
        ...s.vault,
        entities: allEntities.length > 0 ? allEntities : s.vault.entities,
        dreams: s.vault.dreams.map(d =>
          d.id === dreamId ? { ...d, aiSuggestions: candidates } : d
        )
      };
      saveVaultStateLocal(nextVault);
      return { vault: nextVault };
    });
    get().toast(`AI 提取了 ${candidates.length} 个候选实体，请人工确认`);
  },

  reviewAiCandidate: async (dreamId, idx, accept) => {
    const target = get().vault.dreams.find(d => d.id === dreamId);
    const sg = target?.aiSuggestions[idx];
    if (!target || !sg) return;

    if (isTauriRuntime()) {
      const res = await bridge.reviewAiCandidate(dreamId, sg.name, sg.type, accept);
      if (!res.ok || !res.data) {
        get().toast(res.error?.message ?? '审核候选实体失败');
        return;
      }
      const [updatedDream, allEntities] = res.data;
      set(s => ({
        vault: {
          ...s.vault,
          entities: allEntities,
          dreams: s.vault.dreams.map(d => (d.id === dreamId ? updatedDream : d))
        }
      }));
    } else {
      set(s => {
        let ent = s.vault.entities.find(e => e.normalizedName === sg.name.toLowerCase());
        const nextEntities = [...s.vault.entities];
        if (accept && !ent) {
          ent = createQuickEntity(sg.type, sg.name, 'AI 抽取并经用户确认');
          nextEntities.push(ent);
        }
        const nextVault = {
          ...s.vault,
          entities: nextEntities,
          dreams: s.vault.dreams.map(d => {
            if (d.id !== dreamId) return d;
            const nextIds =
              accept && ent && !d.confirmedEntityIds.includes(ent.id)
                ? [...d.confirmedEntityIds, ent.id]
                : d.confirmedEntityIds;
            return {
              ...d,
              confirmedEntityIds: nextIds,
              aiSuggestions: d.aiSuggestions.filter((_, i) => i !== idx)
            };
          })
        };
        saveVaultStateLocal(nextVault);
        return { vault: nextVault };
      });
    }
    get().toast(accept ? `已确认实体「${sg.name}」写入正式图谱` : `已驳回候选「${sg.name}」`);
  },

  sendAiChat: async (dreamId, perspective, text) => {
    const target = get().vault.dreams.find(d => d.id === dreamId);
    if (!target) return;
    if (isTauriRuntime()) await get().flushPendingDreamSaves();

    set({ aiBusy: true });
    const res = await bridge.interpretAiReply(get().vault.aiMode, target, perspective, text);
    set({ aiBusy: false });

    if (!res.ok || !res.data) {
      get().toast(res.error?.message ?? 'AI 对话不可用');
      return;
    }
    const nextChat = res.data;
    set(s => {
      const nextVault = {
        ...s.vault,
        dreams: s.vault.dreams.map(d => (d.id === dreamId ? { ...d, aiChat: nextChat } : d))
      };
      saveVaultStateLocal(nextVault);
      return { vault: nextVault };
    });
  },

  createSeriesForDream: async (dreamId, seriesName) => {
    if (isTauriRuntime()) {
      const res = await bridge.createSeries(dreamId, seriesName);
      if (!res.ok || !res.data) {
        get().toast(res.error?.message ?? '创建连续剧集失败');
        return;
      }
      const created = res.data;
      set(s => ({
        vault: {
          ...s.vault,
          series: [...s.vault.series, created],
          dreams: s.vault.dreams.map(d =>
            d.id === dreamId ? { ...d, seriesId: created.id } : d
          )
        }
      }));
    } else {
      const newSeries = {
        id: `s_${Date.now()}`,
        name: seriesName,
        worldSetting: '持续积累中的梦境世界观'
      };
      set(s => {
        const nextVault = {
          ...s.vault,
          series: [...s.vault.series, newSeries],
          dreams: s.vault.dreams.map(d =>
            d.id === dreamId ? { ...d, seriesId: newSeries.id } : d
          )
        };
        saveVaultStateLocal(nextVault);
        return { vault: nextVault };
      });
    }
    get().toast(`已创建连续系列《${seriesName}》`);
  },

  batchPasteImport: async rawText => {
    if (isTauriRuntime()) {
      const res = await bridge.importBatchPaste(rawText);
      if (!res.ok || !res.data) {
        get().toast(res.error?.message ?? '批量导入失败');
        return;
      }
      await get().refreshVault();
      get().toast(
        `成功导入 ${res.data.importedCount} 条草稿${
          res.data.skippedDuplicateCount > 0
            ? `（跳过 ${res.data.skippedDuplicateCount} 条重复）`
            : ''
        }`
      );
    } else {
      set(s => {
        const res = buildDraftsFromPaste(rawText, s.vault.dreams.length + 2, s.vault.entities);
        const nextVault = {
          ...s.vault,
          entities: res.entities,
          dreams: [...res.drafts, ...s.vault.dreams]
        };
        saveVaultStateLocal(nextVault);
        get().toast(`已成功导入 ${res.drafts.length} 条待整理草稿！`);
        return { vault: nextVault };
      });
    }
    set({ importOpen: false, page: 'timeline' });
  },

  importDraftText: async (content, sourceLabel) => {
    if (isTauriRuntime()) {
      const res = await bridge.importBatchPaste(content);
      if (res.ok && res.data) {
        await get().refreshVault();
        get().toast(`已导入 ${res.data.importedCount} 条草稿（${sourceLabel}）`);
      }
      set({ importOpen: false, page: 'timeline' });
      return;
    }
    const now = new Date().toISOString();
    const today = now.slice(0, 10);
    const newDream: DreamRecordDto = {
      id: `d_sync_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
      title: '',
      rawContent: content,
      acts: [],
      dateType: 'exact',
      dreamDate: today,
      fuzzyEra: '',
      eraOrder: get().vault.dreams.length + 2,
      eraLabel: today,
      dreamType: 'vivid',
      lucidityScore: 3,
      sensoryIntensities: { tactile: 4, auditory: 3 },
      emotionTags: [],
      realityAnchor: '',
      status: 'draft',
      sourceLabel,
      audioPath: null,
      seriesId: null,
      isPublic: false,
      publicPostId: null,
      confirmedEntityIds: [],
      aiSuggestions: [],
      aiChat: [],
      novelChapters: [],
      createdAt: now,
      updatedAt: now
    };
    set(s => {
      const synced = syncInlineEntitiesToVault(newDream, s.vault.entities);
      const nextVault = {
        ...s.vault,
        entities: synced.entities,
        dreams: [synced.dream, ...s.vault.dreams]
      };
      saveVaultStateLocal(nextVault);
      return { vault: nextVault, importOpen: false, page: 'timeline' };
    });
    get().toast(`已导入 1 条草稿（${sourceLabel}）`);
  },

  importNativeFiles: async paths => {
    const res = await bridge.importFiles(paths);
    if (!res.ok || !res.data) {
      get().toast(res.error?.message ?? '导入文件失败');
      return;
    }
    await get().refreshVault();
    get().toast(
      `已导入 ${res.data.importedCount} 份文件草稿${
        res.data.skippedDuplicateCount > 0
          ? `（幂等去重跳过 ${res.data.skippedDuplicateCount} 份）`
          : ''
      }`
    );
    set({ importOpen: false, page: 'timeline' });
  },

  setWatchDir: async dir => {
    const res = await bridge.setWatchDir(dir);
    if (!res.ok) {
      get().toast(res.error?.message ?? '设置监听目录失败');
      return;
    }
    await get().refreshStatusAndAiConfig();
    get().toast(dir ? `已开启同步目录实时监听：${dir}` : '已关闭同步目录监听');
  },

  scanInboxNow: async () => {
    const res = await bridge.scanInboxNow();
    if (!res.ok || !res.data) {
      get().toast(res.error?.message ?? '扫描收件箱失败');
      return;
    }
    await get().refreshVault();
    get().toast(
      `扫描完成：新增 ${res.data.importedCount} 条，幂等跳过 ${res.data.skippedDuplicateCount} 条`
    );
  },

  addDesensitizeRule: async (findText, replaceText) => {
    if (isTauriRuntime()) {
      const res = await bridge.addDesensitizeRule(findText, replaceText, false);
      if (!res.ok || !res.data) {
        get().toast(res.error?.message ?? '添加脱敏规则失败');
        return;
      }
      set(s => ({
        vault: {
          ...s.vault,
          desensitizeRules: [...s.vault.desensitizeRules, res.data!]
        }
      }));
    } else {
      set(s => {
        const nextVault = {
          ...s.vault,
          desensitizeRules: [
            ...s.vault.desensitizeRules,
            {
              id: `r_${Date.now()}`,
              findText,
              replaceText,
              isRegex: false,
              priority: 100,
              enabled: true
            }
          ]
        };
        saveVaultStateLocal(nextVault);
        return { vault: nextVault };
      });
    }
  },

  removeDesensitizeRule: async ruleId => {
    if (isTauriRuntime()) {
      await bridge.removeDesensitizeRule(ruleId);
    }
    set(s => {
      const nextVault = {
        ...s.vault,
        desensitizeRules: s.vault.desensitizeRules.filter(r => r.id !== ruleId)
      };
      saveVaultStateLocal(nextVault);
      return { vault: nextVault };
    });
  },

  confirmPublish: async dreamId => {
    if (isTauriRuntime()) {
      await get().flushPendingDreamSaves();
      const res = await bridge.publishToSquare(dreamId);
      if (!res.ok || !res.data) {
        get().toast(res.error?.message ?? '脱敏发布失败');
        return;
      }
      const post = res.data;
      set(s => ({
        vault: {
          ...s.vault,
          dreams: s.vault.dreams.map(d =>
            d.id === dreamId ? { ...d, isPublic: true, publicPostId: post.id } : d
          ),
          squarePosts: [post, ...s.vault.squarePosts]
        },
        publishDreamId: null,
        page: 'square'
      }));
    } else {
      const target = get().vault.dreams.find(d => d.id === dreamId);
      if (!target) return;
      const post = buildSquarePostFromDream(target, get().vault);
      set(s => {
        const nextVault = {
          ...s.vault,
          dreams: s.vault.dreams.map(d =>
            d.id === dreamId ? { ...d, isPublic: true, publicPostId: post.id } : d
          ),
          squarePosts: [post, ...s.vault.squarePosts]
        };
        saveVaultStateLocal(nextVault);
        return { vault: nextVault, publishDreamId: null, page: 'square' };
      });
    }
    get().toast('已安全脱敏并发布到「梦友广场」');
  },

  likePost: async postId => {
    if (isTauriRuntime()) {
      const res = await bridge.likeSquarePost(postId);
      if (res.ok && typeof res.data === 'number') {
        set(s => ({
          vault: {
            ...s.vault,
            squarePosts: s.vault.squarePosts.map(p =>
              p.id === postId ? { ...p, likes: res.data! } : p
            )
          }
        }));
        return;
      }
    }
    set(s => {
      const nextVault = {
        ...s.vault,
        squarePosts: s.vault.squarePosts.map(p =>
          p.id === postId ? { ...p, likes: p.likes + 1 } : p
        )
      };
      saveVaultStateLocal(nextVault);
      return { vault: nextVault };
    });
  },

  addComment: async (postId, text) => {
    if (isTauriRuntime()) {
      const res = await bridge.commentSquarePost(postId, text);
      if (res.ok && res.data) {
        set(s => ({
          vault: {
            ...s.vault,
            squarePosts: s.vault.squarePosts.map(p =>
              p.id === postId ? { ...p, comments: [...p.comments, res.data!] } : p
            )
          }
        }));
        return;
      }
    }
    set(s => {
      const nextVault = {
        ...s.vault,
        squarePosts: s.vault.squarePosts.map(p =>
          p.id === postId
            ? {
                ...p,
                comments: [
                  ...p.comments,
                  {
                    id: `c_${Date.now()}`,
                    user: '我 (匿名马甲)',
                    text,
                    createdAt: new Date().toISOString()
                  }
                ]
              }
            : p
        )
      };
      saveVaultStateLocal(nextVault);
      return { vault: nextVault };
    });
  },

  backupSnapshot: async () => {
    const res = await bridge.backupWalSnapshot();
    if (!res.ok || !res.data) {
      get().toast(res.error?.message ?? 'WAL 快照备份失败');
      return;
    }
    get().toast(`已生成无锁 SQLite WAL 快照：${res.data.snapshotPath}`);
  },

  setPinLock: async pin => {
    const res = await bridge.setPinLock(pin);
    if (!res.ok) {
      get().toast(res.error?.message ?? '设置应用锁失败');
      return;
    }
    await get().refreshStatusAndAiConfig();
    get().toast(res.data ? '已开启 Argon2id 本地应用锁' : '已关闭本地应用锁');
  },

  resetDemo: async () => {
    const res = await bridge.resetDemo();
    if (res.ok && res.data) {
      applyThemeAttr(res.data.theme);
      set({
        vault: res.data,
        activeDreamId: res.data.dreams[0]?.id ?? 'd1',
        settingsOpen: false,
        page: 'timeline'
      });
      get().toast('已重置为初始演示数据');
    } else {
      get().toast(res.error?.message ?? '重置失败');
    }
  },

  loadUpdateConfig: async () => {
    const res = await bridge.getUpdateConfig();
    if (res.ok && res.data) {
      set({ updateConfig: res.data });
    }
  },

  saveUpdateConfig: async (channel, autoCheck) => {
    const res = await bridge.saveUpdateConfig(channel, autoCheck);
    if (res.ok && res.data) {
      set({ updateConfig: res.data, updateStaged: null, updateError: null });
      get().toast(
        `已切换至 ${channel === 'dev' ? 'Dev 测试版' : 'Stable 稳定版'} 通道${autoCheck ? '（已启用自动检查）' : '（已关闭自动检查）'}`
      );
      if (isTauriRuntime()) {
        await get().checkForUpdates(true, channel);
      }
    } else {
      get().toast(res.error?.message ?? '保存更新设置失败');
    }
  },

  checkForUpdates: async (silent = false, overrideChannel) => {
    if (get().updateChecking) return;
    set({ updateChecking: true, updateError: null });
    const res = await bridge.checkForUpdates(overrideChannel, silent);
    if (res.ok && res.data) {
      set({
        updateChecking: false,
        updateCheck: res.data,
        updateStaged: null,
        updateProgress: null
      });
      if (res.data.hasUpdate) {
        get().toast(
          `发现${res.data.channel === 'dev' ? ' Dev 新版本 ' : '新版本 '}${res.data.latestVersion}，可点击右上角进行更新`
        );
      } else if (!silent) {
        get().toast('当前已是该通道最新版本');
      }
    } else {
      const msg = res.error?.message ?? '检查更新失败';
      set({ updateChecking: false, updateError: silent ? null : msg });
      if (!silent) {
        get().toast(msg);
      }
    }
  },

  setUpdateModalOpen: open => {
    set({ updateModalOpen: open });
  },

  downloadLatestUpdate: async () => {
    const asset = get().updateCheck?.asset;
    if (!asset || get().updateDownloading) return;
    set({
      updateDownloading: true,
      updateError: null,
      updateStaged: null,
      updateProgress: {
        stage: 'downloading',
        percent: 0,
        downloadedBytes: 0,
        totalBytes: asset.size,
        message: '正在连接 GitHub 下载更新包…'
      }
    });
    const res = await bridge.downloadUpdate(asset);
    if (res.ok && res.data) {
      set({
        updateDownloading: false,
        updateStaged: res.data,
        updateProgress: {
          stage: 'ready',
          percent: 100,
          downloadedBytes: res.data.size,
          totalBytes: res.data.size,
          message: '下载与 SHA256 校验完成，等待确认重启升级'
        }
      });
      get().toast('更新包校验完成，点击「确认关闭并立即更新」即可原地升级');
    } else {
      set({
        updateDownloading: false,
        updateError: res.error?.message ?? '下载更新包失败'
      });
      if (res.error?.message) {
        get().toast(res.error.message);
      }
    }
  },

  cancelUpdateDownload: async () => {
    await bridge.cancelUpdateDownload();
    set({ updateDownloading: false, updateProgress: null });
    get().toast('已取消下载');
  },

  applyDownloadedUpdate: async () => {
    const staged = get().updateStaged;
    if (!staged) return;
    try {
      await get().flushPendingDreamSaves();
    } catch {
      // 尽量刷新保存后仍继续走后端 SQLite WAL checkpoint
    }
    const res = await bridge.applyUpdateAndRestart(staged.stagedPath, staged.assetKind);
    if (!res.ok) {
      const msg = res.error?.message ?? '启动原地更新脚本失败';
      set({ updateError: msg });
      get().toast(msg);
    }
  },

  skipLatestUpdateVersion: async () => {
    const ver = get().updateCheck?.latestVersion;
    if (!ver) return;
    await bridge.skipUpdateVersion(ver);
    set(s => ({
      updateModalOpen: false,
      updateCheck: s.updateCheck ? { ...s.updateCheck, hasUpdate: false } : null
    }));
    get().toast(`已跳过版本 ${ver} 的提醒（可在设置中手动检查升级）`);
  },

  setLanDropOpen: open => {
    set({ lanDropOpen: open });
  },

  setStoryBibleSeriesId: seriesId => {
    set({ storyBibleSeriesId: seriesId });
  },

  saveLucidPrefs: prefs => {
    saveLucidPrefsLocal(prefs);
    set({ lucidPrefs: prefs });
  },

  togglePinnedDreamSign: label => {
    const clean = label.trim();
    if (!clean) return;
    const prev = get().lucidPrefs;
    const exists = prev.pinnedSigns.includes(clean);
    const nextSigns = exists
      ? prev.pinnedSigns.filter(s => s !== clean)
      : [clean, ...prev.pinnedSigns].slice(0, 6);
    const nextPrefs = { ...prev, pinnedSigns: nextSigns };
    saveLucidPrefsLocal(nextPrefs);
    set({ lucidPrefs: nextPrefs });
    get().toast(exists ? `已取消钉选梦兆「${clean}」` : `已钉选「${clean}」为清醒梦现实检验锚点`);
  }
}));
