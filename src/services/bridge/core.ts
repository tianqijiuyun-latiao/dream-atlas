import { invoke } from '@tauri-apps/api/core';
import { DEFAULT_BUILTIN_SKILLS } from '../../core/skillMarkdown';
import {
  AgentMessageDto,
  AgentSessionDto,
  AgentSkillDto,
  AiProviderDto,
  AppErrorPayload,
  IpcEnvelope,
  VaultState
} from '../../types/domain';
import { createInitialVaultState } from '../seedData';

export const STORAGE_KEY = 'dream_atlas_app_v1';
export const BROWSER_PROVIDERS_KEY = 'dream_atlas_providers_v1';
export const BROWSER_AGENT_SESSIONS_KEY = 'dream_atlas_agent_sessions_v1';
export const BROWSER_AGENT_MSGS_PREFIX = 'dream_atlas_agent_msgs_v1_';
export const BROWSER_AGENT_SKILLS_KEY = 'dream_atlas_agent_skills_v1';
export const BROWSER_UPDATE_CFG_KEY = 'dream_atlas_update_cfg_v1';

/** Detect whether the frontend is running inside the Tauri desktop shell. */
export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

/** Invoke a Tauri IPC command and normalize unexpected throws into an IpcEnvelope error. */
export async function invokeCommand<T>(
  cmd: string,
  args?: Record<string, unknown>
): Promise<IpcEnvelope<T>> {
  try {
    return await invoke<IpcEnvelope<T>>(cmd, args);
  } catch (err) {
    return {
      ok: false,
      error: {
        code: 'ERR_IPC',
        message: err instanceof Error ? err.message : String(err),
        recoverable: true
      }
    };
  }
}

export const tauriInvoke = invokeCommand;

/** Build a resolved success IPC envelope for browser/demo fallbacks. */
export function okEnvelope<T>(data: T): Promise<IpcEnvelope<T>> {
  return Promise.resolve({ ok: true, data });
}

/** Build a resolved void success IPC envelope for browser/demo fallbacks. */
export function okVoidEnvelope(): Promise<IpcEnvelope<void>> {
  return Promise.resolve({ ok: true });
}

/** Build a resolved error IPC envelope for browser/demo fallbacks. */
export function errEnvelope<T = never>(
  code: string,
  message: string,
  recoverable = true,
  fallbackAction?: AppErrorPayload['fallbackAction']
): Promise<IpcEnvelope<T>> {
  return Promise.resolve({
    ok: false,
    error: {
      code,
      message,
      recoverable,
      ...(fallbackAction ? { fallbackAction } : {})
    }
  });
}

/** Safely read and parse a JSON payload from localStorage with a fallback value. */
export function readBrowserJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (raw) {
      return JSON.parse(raw) as T;
    }
  } catch {
    // Ignore storage or JSON parse errors in browser fallback mode
  }
  return fallback;
}

/** Safely serialize and store a JSON payload into localStorage. */
export function writeBrowserJson<T>(key: string, value: T): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage full or restricted
  }
}

export function loadVaultStateLocal(): VaultState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      return JSON.parse(raw) as VaultState;
    }
  } catch {
    // Fallback to initial seed
  }
  return createInitialVaultState();
}

export function saveVaultStateLocal(state: VaultState): void {
  if (isTauriRuntime()) return; // Tauri mode persists strictly in SQLite
  writeBrowserJson(STORAGE_KEY, state);
}

const DEFAULT_BROWSER_PROVIDERS: AiProviderDto[] = [
  {
    id: 'prov_deepseek',
    name: 'DeepSeek 官方',
    vendorPreset: 'deepseek',
    protocol: 'openai_compat',
    baseUrl: 'https://api.deepseek.com/v1',
    model: 'deepseek-chat',
    embedModel: '',
    selectedModels: ['deepseek-chat', 'deepseek-reasoner'],
    isActive: false,
    enabled: true,
    hasApiKey: false,
    lastLatencyMs: null,
    lastTestOk: null,
    sortOrder: 0
  },
  {
    id: 'prov_openai',
    name: 'OpenAI',
    vendorPreset: 'openai',
    protocol: 'openai_compat',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
    embedModel: '',
    selectedModels: ['gpt-4o-mini', 'gpt-4o'],
    isActive: false,
    enabled: true,
    hasApiKey: false,
    lastLatencyMs: null,
    lastTestOk: null,
    sortOrder: 1
  },
  {
    id: 'prov_claude',
    name: 'Anthropic Claude',
    vendorPreset: 'anthropic',
    protocol: 'anthropic',
    baseUrl: 'https://api.anthropic.com',
    model: 'claude-3-5-sonnet-latest',
    embedModel: '',
    selectedModels: ['claude-3-5-sonnet-latest', 'claude-3-7-sonnet-latest'],
    isActive: false,
    enabled: true,
    hasApiKey: false,
    lastLatencyMs: null,
    lastTestOk: null,
    sortOrder: 2
  },
  {
    id: 'prov_ollama',
    name: '本地 Ollama',
    vendorPreset: 'ollama',
    protocol: 'ollama',
    baseUrl: 'http://127.0.0.1:11434',
    model: 'qwen2.5:7b',
    embedModel: 'nomic-embed-text',
    selectedModels: ['qwen2.5:7b'],
    isActive: true,
    enabled: true,
    hasApiKey: false,
    lastLatencyMs: null,
    lastTestOk: null,
    sortOrder: 3
  }
];

export function loadBrowserProviders(): AiProviderDto[] {
  const parsed = readBrowserJson<AiProviderDto[] | null>(BROWSER_PROVIDERS_KEY, null);
  if (Array.isArray(parsed) && parsed.length > 0) return parsed;
  const defaults = DEFAULT_BROWSER_PROVIDERS.map(p => ({
    ...p,
    selectedModels: [...p.selectedModels]
  }));
  saveBrowserProviders(defaults);
  return defaults;
}

export function saveBrowserProviders(list: AiProviderDto[]): void {
  writeBrowserJson(BROWSER_PROVIDERS_KEY, list);
}

export function loadBrowserAgentSessions(): AgentSessionDto[] {
  return readBrowserJson<AgentSessionDto[]>(BROWSER_AGENT_SESSIONS_KEY, []);
}

export function saveBrowserAgentSessions(list: AgentSessionDto[]): void {
  writeBrowserJson(BROWSER_AGENT_SESSIONS_KEY, list);
}

export function loadBrowserAgentMessages(sessionId: string): AgentMessageDto[] {
  return readBrowserJson<AgentMessageDto[]>(BROWSER_AGENT_MSGS_PREFIX + sessionId, []);
}

export function saveBrowserAgentMessages(sessionId: string, list: AgentMessageDto[]): void {
  writeBrowserJson(BROWSER_AGENT_MSGS_PREFIX + sessionId, list);
}

export function loadBrowserAgentSkills(): AgentSkillDto[] {
  const parsed = readBrowserJson<AgentSkillDto[] | null>(BROWSER_AGENT_SKILLS_KEY, null);
  if (Array.isArray(parsed)) {
    const ids = new Set(parsed.map(s => s.id));
    const merged = [...parsed];
    for (const def of DEFAULT_BUILTIN_SKILLS) {
      if (!ids.has(def.id)) merged.push(def);
    }
    return merged.sort((a, b) => a.sortOrder - b.sortOrder);
  }
  return DEFAULT_BUILTIN_SKILLS;
}

export function saveBrowserAgentSkills(list: AgentSkillDto[]): void {
  writeBrowserJson(BROWSER_AGENT_SKILLS_KEY, list);
}
