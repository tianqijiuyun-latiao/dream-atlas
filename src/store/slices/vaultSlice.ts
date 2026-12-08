import { listen, UnlistenFn } from '@tauri-apps/api/event';
import {
  STREAK_MILESTONES,
  computeStreakSummary,
  getLocalIsoDate
} from '../../core/streak';
import {
  bridge,
  buildDraftsFromPaste,
  buildSquarePostFromDream,
  createQuickEntity,
  isTauriRuntime,
  loadVaultStateLocal,
  saveVaultStateLocal,
  syncInlineEntitiesToVault
} from '../../services/bridge';
import { createInitialVaultState } from '../../services/seedData';
import { DreamRecordDto, ThemeId, UpdateProgressEvent, VaultState } from '../../types/domain';
import { AppSliceCreator, VaultSlice } from './types';
import { LUCID_PREFS_KEY, loadLucidPrefsLocal, saveLucidPrefsLocal } from './updaterSlice';

const pendingSaveTimers = new Map<string, number>();
const pendingSavePayloads = new Map<string, { dream: DreamRecordDto; syncEntities: boolean }>();

export function applyThemeAttr(theme: ThemeId) {
  if (typeof document !== 'undefined') {
    document.body.setAttribute('data-theme', theme || 'starlight');
  }
}

export const createVaultSlice: AppSliceCreator<VaultSlice> = (set, get) => ({
  ready: false,
  vault: isTauriRuntime() ? createInitialVaultState() : loadVaultStateLocal(),
  dreamMetaVersion: 0,
  status: null,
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
  settingsInitialTab: 'appearance',
  publishDreamId: null,
  posterDreamId: null,
  exportMode: null,
  activeCelebrationMilestone: null,
  toasts: [],

  toast: (msg: string) => {
    const id = Date.now() + Math.random();
    set(s => ({ toasts: [...s.toasts, { id, msg }] }));
    window.setTimeout(() => {
      set(s => ({ toasts: s.toasts.filter(t => t.id !== id) }));
    }, 3000);
  },

  initApp: async () => {
    const unlisteners: UnlistenFn[] = [];
    const [bootRes, statusRes, aiRes, provRes, updCfgRes, desktopRes, lucidRes, lanRes] = await Promise.all([
      bridge.bootstrapVault(),
      bridge.getVaultStatus(),
      bridge.getAiConfig(),
      bridge.listProviders(),
      bridge.getUpdateConfig(),
      bridge.getDesktopPrefs(),
      bridge.getLucidPrefs(),
      bridge.getLanDropStatus()
    ]);
    const loadedUpdCfg = updCfgRes.ok && updCfgRes.data ? updCfgRes.data : null;
    const loadedLanRunning = Boolean(lanRes.ok && lanRes.data?.running);
    const loadedDesktopPrefs =
      desktopRes.ok && desktopRes.data
        ? desktopRes.data
        : { closeToTray: false, zenHotkey: 'Alt+Shift+D', autostart: false };

    let resolvedLucidPrefs = get().lucidPrefs;
    if (lucidRes.ok && lucidRes.data) {
      resolvedLucidPrefs = lucidRes.data;
      saveLucidPrefsLocal(resolvedLucidPrefs);
    } else if (isTauriRuntime() && typeof window !== 'undefined' && window.localStorage.getItem(LUCID_PREFS_KEY)) {
      resolvedLucidPrefs = loadLucidPrefsLocal();
      void bridge.saveLucidPrefs(resolvedLucidPrefs);
    }

    if (bootRes.ok && bootRes.data) {
      const normalizedBoot: VaultState = {
        ...bootRes.data,
        celebrationEnabled: bootRes.data.celebrationEnabled ?? true,
        realityLogs: bootRes.data.realityLogs ?? [],
        celebratedMilestones: bootRes.data.celebratedMilestones ?? []
      };
      applyThemeAttr(normalizedBoot.theme);
      set(s => ({
        vault: normalizedBoot,
        dreamMetaVersion: s.dreamMetaVersion + 1,
        activeDreamId: normalizedBoot.dreams[0]?.id ?? 'd1',
        status: statusRes.ok && statusRes.data ? statusRes.data : null,
        aiConfig: aiRes.ok && aiRes.data ? aiRes.data : null,
        providers: provRes.ok && provRes.data ? provRes.data : [],
        updateConfig: loadedUpdCfg,
        desktopPrefs: loadedDesktopPrefs,
        lucidPrefs: resolvedLucidPrefs,
        lanDropRunning: loadedLanRunning,
        locked: Boolean(statusRes.ok && statusRes.data?.hasPinLock),
        ready: true
      }));
    } else {
      applyThemeAttr(get().vault.theme);
      set({
        providers: provRes.ok && provRes.data ? provRes.data : [],
        updateConfig: loadedUpdCfg,
        desktopPrefs: loadedDesktopPrefs,
        lucidPrefs: resolvedLucidPrefs,
        lanDropRunning: loadedLanRunning,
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
          get().toast(
            ev.payload.sourceChannel === 'lan_drop' || ev.payload.sourceChannel === 'mobile_sync'
              ? `📱 手机扫码速记已自动收录 ${ev.payload.count} 条梦境草稿`
              : `同步收件箱自动收录了 ${ev.payload.count} 条梦境草稿`
          );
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
        const msg = pinned
          ? `🌀 现实检验提醒（关注梦兆：${pinned}）：环顾四周、数一数手指并确认当前是否在做梦`
          : '🌀 现实检验提醒：看看双手、重读一次文字，确认此刻是否处于梦境';
        get().toast(msg);
        void bridge.sendDesktopNotification('Dream Atlas · 清醒梦现实检验', msg);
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
      set(s => ({
        vault: bootRes.data!,
        dreamMetaVersion: s.dreamMetaVersion + 1,
        status: statusRes.ok && statusRes.data ? statusRes.data : get().status
      }));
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
  setSettingsOpen: (settingsOpen, initialTab) => {
    if (settingsOpen) void get().refreshStatusAndAiConfig();
    set(s => ({
      settingsOpen,
      settingsInitialTab: initialTab ?? (settingsOpen ? s.settingsInitialTab : 'appearance')
    }));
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
      const prevDream = s.vault.dreams.find(d => d.id === nextDream.id);
      const metaChanged =
        !prevDream ||
        prevDream.title !== nextDream.title ||
        prevDream.status !== nextDream.status ||
        prevDream.dateType !== nextDream.dateType ||
        prevDream.dreamDate !== nextDream.dreamDate;
      const nextVault: VaultState = {
        ...s.vault,
        entities: nextEntities,
        dreams: s.vault.dreams.map(d => (d.id === nextDream.id ? nextDream : d))
      };
      saveVaultStateLocal(nextVault);
      return metaChanged
        ? { vault: nextVault, dreamMetaVersion: s.dreamMetaVersion + 1 }
        : { vault: nextVault };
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
          set(s => {
            const preserveEntities =
              !payload.syncEntities &&
              payload.dream.aiSuggestions.length === 0 &&
              allEntities.length === s.vault.entities.length;
            return {
              vault: {
                ...s.vault,
                entities: preserveEntities ? s.vault.entities : allEntities,
                dreams: s.vault.dreams.map(d =>
                  d.id === savedDream.id
                    ? pendingSavePayloads.has(savedDream.id)
                      ? { ...d, confirmedEntityIds: savedDream.confirmedEntityIds }
                      : savedDream
                    : d
                )
              }
            };
          });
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
        dreamMetaVersion: s.dreamMetaVersion + 1,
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
        dreamMetaVersion: s.dreamMetaVersion + 1,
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
          dreamMetaVersion: s.dreamMetaVersion + 1,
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
        dreamMetaVersion: s.dreamMetaVersion + 1,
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
          dreamMetaVersion: s.dreamMetaVersion + 1,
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
        return { vault: nextVault, dreamMetaVersion: s.dreamMetaVersion + 1 };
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
      return {
        vault: nextVault,
        dreamMetaVersion: s.dreamMetaVersion + 1,
        importOpen: false,
        page: 'timeline'
      };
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
      set(s => ({
        vault: res.data!,
        dreamMetaVersion: s.dreamMetaVersion + 1,
        activeDreamId: res.data!.dreams[0]?.id ?? 'd1',
        settingsOpen: false,
        page: 'timeline'
      }));
      get().toast('已重置为初始演示数据');
    } else {
      get().toast(res.error?.message ?? '重置失败');
    }
  }
});
