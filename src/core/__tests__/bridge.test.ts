import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  aiBridge,
  bridge,
  buildDraftsFromPaste,
  createQuickEntity,
  errEnvelope,
  isTauriRuntime,
  okEnvelope,
  okVoidEnvelope,
  syncInlineEntitiesToVault,
  updaterBridge,
  vaultBridge
} from '../../services/bridge';

function createStorageMock(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, value);
    }
  };
}

describe('services/bridge modular split', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', createStorageMock());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('composes all methods from vaultBridge, aiBridge, and updaterBridge onto bridge', () => {
    for (const key of Object.keys(vaultBridge) as Array<keyof typeof vaultBridge>) {
      expect(bridge[key]).toBe(vaultBridge[key]);
    }
    for (const key of Object.keys(aiBridge) as Array<keyof typeof aiBridge>) {
      expect(bridge[key]).toBe(aiBridge[key]);
    }
    for (const key of Object.keys(updaterBridge) as Array<keyof typeof updaterBridge>) {
      expect(bridge[key]).toBe(updaterBridge[key]);
    }
  });

  it('detects non-Tauri runtime in test/browser environment and builds IPC envelopes', async () => {
    expect(isTauriRuntime()).toBe(false);
    await expect(okEnvelope(42)).resolves.toEqual({ ok: true, data: 42 });
    await expect(okVoidEnvelope()).resolves.toEqual({ ok: true });
    await expect(errEnvelope('ERR_TEST', 'failed', true, 'switch_offline')).resolves.toEqual({
      ok: false,
      error: {
        code: 'ERR_TEST',
        message: 'failed',
        recoverable: true,
        fallbackAction: 'switch_offline'
      }
    });
  });

  it('supports vault, ai, and updater browser fallback calls', async () => {
    const vaultRes = await bridge.bootstrapVault();
    expect(vaultRes.ok).toBe(true);
    expect(vaultRes.data?.dreams.length).toBeGreaterThan(0);

    const statusRes = await bridge.getVaultStatus();
    expect(statusRes.ok).toBe(true);
    expect(statusRes.data?.dbPath).toBe('browser://localStorage');

    const aiCfgRes = await bridge.getAiConfig();
    expect(aiCfgRes.ok).toBe(true);
    expect(aiCfgRes.data?.mode).toBe('offline');

    const providersRes = await bridge.listProviders();
    expect(providersRes.ok).toBe(true);
    expect(providersRes.data?.some(p => p.isActive)).toBe(true);

    const updCfgRes = await bridge.saveUpdateConfig('stable', false);
    expect(updCfgRes.ok).toBe(true);
    expect(updCfgRes.data?.channel).toBe('stable');
    expect(updCfgRes.data?.autoCheck).toBe(false);

    const prefsRes = await bridge.getDesktopPrefs();
    expect(prefsRes.ok).toBe(true);
    expect(prefsRes.data?.zenHotkey).toBe('Alt+Shift+D');

    const lanRes = await bridge.stopLanDrop();
    expect(lanRes.ok).toBe(true);
    expect(lanRes.data?.running).toBe(false);

    const webdavRes = await bridge.saveWebDavConfig({
      enabled: false,
      endpoint: '',
      username: '',
      remotePath: '/DreamAtlas/dream-atlas-vault.daenc'
    });
    expect(webdavRes.ok).toBe(true);
  });

  it('re-exports entity and draft paste helpers cleanly', () => {
    const entity = createQuickEntity('location', ' 玻璃塔 ', '高塔');
    expect(entity.name).toBe('玻璃塔');
    expect(entity.normalizedName).toBe('玻璃塔');

    const { drafts, entities } = buildDraftsFromPaste('走进 [[旧书店]] 遇见 @林小夏', 100, [entity]);
    expect(drafts).toHaveLength(1);
    expect(entities.length).toBeGreaterThanOrEqual(3);

    const synced = syncInlineEntitiesToVault(drafts[0], entities);
    expect(synced.dream.confirmedEntityIds.length).toBe(2);
  });
});
