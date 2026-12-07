import { aiBridge } from './bridge/aiBridge';
import { updaterBridge } from './bridge/updaterBridge';
import { vaultBridge } from './bridge/vaultBridge';

export {
  BROWSER_AGENT_MSGS_PREFIX,
  BROWSER_AGENT_SESSIONS_KEY,
  BROWSER_AGENT_SKILLS_KEY,
  BROWSER_PROVIDERS_KEY,
  BROWSER_UPDATE_CFG_KEY,
  STORAGE_KEY,
  errEnvelope,
  invokeCommand,
  isTauriRuntime,
  loadBrowserAgentMessages,
  loadBrowserAgentSessions,
  loadBrowserAgentSkills,
  loadBrowserProviders,
  loadVaultStateLocal,
  okEnvelope,
  okVoidEnvelope,
  readBrowserJson,
  saveBrowserAgentMessages,
  saveBrowserAgentSessions,
  saveBrowserAgentSkills,
  saveBrowserProviders,
  saveVaultStateLocal,
  tauriInvoke,
  writeBrowserJson
} from './bridge/core';

export {
  buildDraftsFromPaste,
  buildSquarePostFromDream,
  createQuickEntity,
  syncInlineEntitiesToVault,
  vaultBridge
} from './bridge/vaultBridge';

export { aiBridge } from './bridge/aiBridge';
export { updaterBridge } from './bridge/updaterBridge';

/** Unified Tauri 2 IPC bridge composed from modular domain sub-bridges. */
export const bridge = {
  ...vaultBridge,
  ...aiBridge,
  ...updaterBridge
};
