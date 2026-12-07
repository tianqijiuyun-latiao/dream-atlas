import { bridge, isTauriRuntime } from '../../services/bridge';
import { DesktopPrefsDto, LucidPrefsDto } from '../../types/domain';
import { AppSliceCreator, UpdaterSlice } from './types';

export const DEFAULT_DESKTOP_PREFS: DesktopPrefsDto = {
  closeToTray: false,
  zenHotkey: 'Alt+Shift+D',
  autostart: false
};

export const LUCID_PREFS_KEY = 'dream_atlas_lucid_prefs_v1';
export const DEFAULT_LUCID_PREFS: LucidPrefsDto = {
  enabled: false,
  intervalMinutes: 90,
  startHour: 9,
  endHour: 22,
  pinnedSigns: []
};

export function loadLucidPrefsLocal(): LucidPrefsDto {
  if (typeof window === 'undefined') return DEFAULT_LUCID_PREFS;
  try {
    const raw = window.localStorage.getItem(LUCID_PREFS_KEY);
    if (!raw) return DEFAULT_LUCID_PREFS;
    const parsed = JSON.parse(raw) as Partial<LucidPrefsDto>;
    return {
      enabled: Boolean(parsed.enabled),
      intervalMinutes:
        typeof parsed.intervalMinutes === 'number' && parsed.intervalMinutes >= 15
          ? parsed.intervalMinutes
          : 90,
      startHour: typeof parsed.startHour === 'number' ? parsed.startHour : 9,
      endHour: typeof parsed.endHour === 'number' ? parsed.endHour : 22,
      pinnedSigns: Array.isArray(parsed.pinnedSigns) ? parsed.pinnedSigns : []
    };
  } catch {
    return DEFAULT_LUCID_PREFS;
  }
}

export function saveLucidPrefsLocal(prefs: LucidPrefsDto) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LUCID_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // ignore quota errors
  }
}

export const createUpdaterSlice: AppSliceCreator<UpdaterSlice> = (set, get) => ({
  updateConfig: null,
  updateCheck: null,
  updateModalOpen: false,
  updateChecking: false,
  updateDownloading: false,
  updateProgress: null,
  updateStaged: null,
  updateError: null,

  lanDropOpen: false,
  lanDropRunning: false,
  storyBibleSeriesId: null,
  lucidPrefs: loadLucidPrefsLocal(),
  desktopPrefs: DEFAULT_DESKTOP_PREFS,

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
      // ignore flush error before WAL checkpoint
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

  setLanDropRunning: running => {
    set({ lanDropRunning: running });
  },

  setStoryBibleSeriesId: seriesId => {
    set({ storyBibleSeriesId: seriesId });
  },

  setDesktopPrefs: prefs => {
    set({ desktopPrefs: prefs });
  },

  saveLucidPrefs: prefs => {
    saveLucidPrefsLocal(prefs);
    set({ lucidPrefs: prefs });
    void bridge.saveLucidPrefs(prefs);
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
    void bridge.saveLucidPrefs(nextPrefs);
    get().toast(exists ? `已取消钉选梦兆「${clean}」` : `已钉选「${clean}」为清醒梦现实检验锚点`);
  }
});
