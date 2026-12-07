import {
  DesktopPrefsDto,
  IpcEnvelope,
  LanDropStatusDto,
  UpdateAssetDto,
  UpdateChannel,
  UpdateCheckResultDto,
  UpdateConfigDto,
  UpdateDownloadResultDto,
  WebDavConfigDto,
  WebDavSyncResultDto
} from '../../types/domain';
import {
  BROWSER_UPDATE_CFG_KEY,
  errEnvelope,
  invokeCommand,
  isTauriRuntime,
  okEnvelope,
  readBrowserJson,
  writeBrowserJson
} from './core';

/** Desktop preferences, auto-updater, WebDAV sync, and LAN drop IPC bridge. */
export const updaterBridge = {
  getUpdateConfig(): Promise<IpcEnvelope<UpdateConfigDto>> {
    if (!isTauriRuntime()) {
      const parsed = readBrowserJson<Partial<UpdateConfigDto>>(BROWSER_UPDATE_CFG_KEY, {});
      return okEnvelope({
        channel: parsed.channel === 'stable' ? 'stable' : 'dev',
        autoCheck: parsed.autoCheck ?? true,
        currentVersion: '1.0.0-web-preview',
        currentSha: 'browser',
        buildChannel: 'dev',
        currentExePath: '浏览器预览模式',
        currentExeDir: '浏览器预览模式',
        canInPlaceUpdate: false
      });
    }
    return invokeCommand<UpdateConfigDto>('cmd_update_get_config');
  },

  saveUpdateConfig(channel: UpdateChannel, autoCheck: boolean): Promise<IpcEnvelope<UpdateConfigDto>> {
    if (!isTauriRuntime()) {
      writeBrowserJson(BROWSER_UPDATE_CFG_KEY, { channel, autoCheck });
      return updaterBridge.getUpdateConfig();
    }
    return invokeCommand<UpdateConfigDto>('cmd_update_save_config', { channel, autoCheck });
  },

  checkForUpdates(
    channel?: UpdateChannel,
    respectSkip = false
  ): Promise<IpcEnvelope<UpdateCheckResultDto>> {
    if (!isTauriRuntime()) {
      return errEnvelope('VALIDATION', '浏览器预览模式不支持应用内自动更新，请在桌面端使用。');
    }
    return invokeCommand<UpdateCheckResultDto>('cmd_update_check', {
      channel: channel ?? null,
      respectSkip
    });
  },

  skipUpdateVersion(version: string | null): Promise<IpcEnvelope<string | null>> {
    if (!isTauriRuntime()) {
      return okEnvelope(version);
    }
    return invokeCommand<string | null>('cmd_update_skip_version', { version });
  },

  downloadUpdate(asset: UpdateAssetDto): Promise<IpcEnvelope<UpdateDownloadResultDto>> {
    if (!isTauriRuntime()) {
      return errEnvelope('VALIDATION', '浏览器预览模式不支持下载更新包。');
    }
    return invokeCommand<UpdateDownloadResultDto>('cmd_update_download', { asset });
  },

  cancelUpdateDownload(): Promise<IpcEnvelope<boolean>> {
    if (!isTauriRuntime()) {
      return okEnvelope(false);
    }
    return invokeCommand<boolean>('cmd_update_cancel');
  },

  applyUpdateAndRestart(stagedPath: string, assetKind: string): Promise<IpcEnvelope<void>> {
    if (!isTauriRuntime()) {
      return errEnvelope('VALIDATION', '浏览器预览模式不支持原地替换升级。');
    }
    return invokeCommand<void>('cmd_update_apply_and_restart', { stagedPath, assetKind });
  },

  getWebDavConfig(): Promise<IpcEnvelope<WebDavConfigDto>> {
    if (!isTauriRuntime()) {
      return okEnvelope({
        enabled: false,
        endpoint: '',
        username: '',
        remotePath: '/DreamAtlas/dream-atlas-vault.daenc',
        hasPassword: false,
        hasPassphrase: false,
        lastSyncAt: null,
        lastSyncStatus: null
      });
    }
    return invokeCommand<WebDavConfigDto>('cmd_webdav_get_config');
  },

  saveWebDavConfig(input: {
    enabled: boolean;
    endpoint: string;
    username: string;
    remotePath: string;
    password?: string;
    passphrase?: string;
  }): Promise<IpcEnvelope<WebDavConfigDto>> {
    if (!isTauriRuntime()) {
      return updaterBridge.getWebDavConfig();
    }
    return invokeCommand<WebDavConfigDto>('cmd_webdav_save_config', {
      enabled: input.enabled,
      endpoint: input.endpoint,
      username: input.username,
      remotePath: input.remotePath,
      password: input.password ?? null,
      passphrase: input.passphrase ?? null
    });
  },

  testWebDavConnection(): Promise<IpcEnvelope<string>> {
    if (!isTauriRuntime()) {
      return errEnvelope('VALIDATION', '请在桌面端测试 WebDAV 连接');
    }
    return invokeCommand<string>('cmd_webdav_test');
  },

  pushWebDavSync(passphrase?: string): Promise<IpcEnvelope<WebDavSyncResultDto>> {
    if (!isTauriRuntime()) {
      return errEnvelope('VALIDATION', '请在桌面端使用端到端加密同步');
    }
    return invokeCommand<WebDavSyncResultDto>('cmd_webdav_push', {
      passphrase: passphrase ?? null
    });
  },

  pullWebDavSync(passphrase?: string): Promise<IpcEnvelope<WebDavSyncResultDto>> {
    if (!isTauriRuntime()) {
      return errEnvelope('VALIDATION', '请在桌面端使用端到端加密同步');
    }
    return invokeCommand<WebDavSyncResultDto>('cmd_webdav_pull', {
      passphrase: passphrase ?? null
    });
  },

  getDesktopPrefs(): Promise<IpcEnvelope<DesktopPrefsDto>> {
    if (!isTauriRuntime()) {
      return okEnvelope({ closeToTray: false, zenHotkey: 'Alt+Shift+D' });
    }
    return invokeCommand<DesktopPrefsDto>('cmd_desktop_get_prefs');
  },

  saveDesktopPrefs(closeToTray: boolean, zenHotkey: string): Promise<IpcEnvelope<DesktopPrefsDto>> {
    if (!isTauriRuntime()) {
      return okEnvelope({ closeToTray, zenHotkey });
    }
    return invokeCommand<DesktopPrefsDto>('cmd_desktop_save_prefs', { closeToTray, zenHotkey });
  },

  getLanDropStatus(): Promise<IpcEnvelope<LanDropStatusDto>> {
    if (!isTauriRuntime()) {
      return okEnvelope({
        running: false,
        url: 'http://192.168.1.100:54321/?pin=482910',
        pin: '482910',
        port: 0,
        receivedCount: 0
      });
    }
    return invokeCommand<LanDropStatusDto>('cmd_lan_drop_status');
  },

  startLanDrop(): Promise<IpcEnvelope<LanDropStatusDto>> {
    if (!isTauriRuntime()) {
      return okEnvelope({
        running: true,
        url: 'http://192.168.1.100:54321/?pin=482910',
        pin: '482910',
        port: 54321,
        receivedCount: 0
      });
    }
    return invokeCommand<LanDropStatusDto>('cmd_lan_drop_start');
  },

  stopLanDrop(): Promise<IpcEnvelope<LanDropStatusDto>> {
    if (!isTauriRuntime()) {
      return updaterBridge.getLanDropStatus();
    }
    return invokeCommand<LanDropStatusDto>('cmd_lan_drop_stop');
  }
};
