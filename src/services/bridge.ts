import { invoke } from '@tauri-apps/api/core';
import { extractDualLinks } from '../core/dualLink';
import { desensitizeWithDiff } from '../core/desensitize';
import { getActiveSensoryKeys, splitBatchPaste } from '../core/importParser';
import { DEFAULT_BUILTIN_SKILLS } from '../core/skillMarkdown';
import {
  AI_VENDOR_PRESETS,
  AgentMessageDto,
  AgentReplyDto,
  AgentSendInput,
  AgentSessionDto,
  AgentSkillDto,
  AgentSkillMode,
  AgentSkillSaveInput,
  AiCandidateDto,
  AiChatMessage,
  AiConfigDto,
  AiMode,
  AiPerspective,
  AiProviderDto,
  AiProviderSaveInput,
  AiSaveConfigInput,
  AtlasNodePosDto,
  AudioTranscribeResultDto,
  BackupResultDto,
  BackupSnapshotInfoDto,
  DREAM_TYPES,
  DesensitizeRuleDto,
  DesktopPrefsDto,
  DreamMediaDto,
  DreamRecordDto,
  DreamRelationDto,
  DreamSeriesDto,
  EmbedProbeResultDto,
  EntityDto,
  EntityMutationDto,
  EntityType,
  ImportSummaryDto,
  IpcEnvelope,
  LanDropStatusDto,
  ProbeModelsInput,
  ProviderModelItemDto,
  ProviderTestResultDto,
  RealityLogDto,
  RuntimeStatusDto,
  SearchResultDto,
  SeriesBibleEntryDto,
  SeriesBibleUpsertInput,
  SimilarDreamDto,
  SquareCommentDto,
  SquarePostDto,
  StoryBranchInput,
  StoryBranchResultDto,
  StoryboardResultDto,
  ThemeId,
  UpdateAssetDto,
  UpdateChannel,
  UpdateCheckResultDto,
  UpdateConfigDto,
  UpdateDownloadResultDto,
  VaultState,
  VaultStatusDto,
  VectorIndexStatusDto,
  WebDavConfigDto,
  WebDavSyncResultDto,
  WhisperConfigDto,
  getDreamDisplayTitle,
  getSensoryMeta
} from '../types/domain';
import { createInitialVaultState } from './seedData';

const STORAGE_KEY = 'dream_atlas_app_v1';

export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

async function tauriInvoke<T>(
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
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Storage full or restricted
  }
}

export function syncInlineEntitiesToVault(
  dream: DreamRecordDto,
  entities: EntityDto[]
): { dream: DreamRecordDto; entities: EntityDto[] } {
  const parsed = extractDualLinks(dream.rawContent);
  const nextEntities = [...entities];
  const linkedIds = new Set(dream.confirmedEntityIds);

  for (const item of parsed) {
    let found = nextEntities.find(e => e.normalizedName === item.normalizedName);
    if (!found) {
      found = {
        id: `e_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        entityType: item.entityType,
        name: item.name,
        normalizedName: item.normalizedName,
        aliases: [],
        isRealWorld: false,
        description: '通过正文双链自动创建'
      };
      nextEntities.push(found);
    }
    linkedIds.add(found.id);
  }

  return {
    dream: { ...dream, confirmedEntityIds: Array.from(linkedIds) },
    entities: nextEntities
  };
}

export function createQuickEntity(type: EntityType, name: string, desc: string): EntityDto {
  return {
    id: `e_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
    entityType: type,
    name: name.trim(),
    normalizedName: name.trim().toLowerCase(),
    aliases: [],
    isRealWorld: false,
    description: desc
  };
}

export function buildDraftsFromPaste(
  rawText: string,
  baseOrder: number,
  entities: EntityDto[]
): { drafts: DreamRecordDto[]; entities: EntityDto[] } {
  const segments = splitBatchPaste(rawText);
  const now = new Date().toISOString();
  const today = now.slice(0, 10);
  let curEntities = [...entities];
  const drafts: DreamRecordDto[] = [];

  segments.forEach((txt, idx) => {
    const rawDream: DreamRecordDto = {
      id: `d_imp_${Date.now()}_${idx}`,
      title: '',
      rawContent: txt,
      acts: [],
      dateType: 'exact',
      dreamDate: today,
      fuzzyEra: '',
      eraOrder: baseOrder + idx,
      eraLabel: today,
      dreamType: 'vivid',
      lucidityScore: 3,
      sensoryIntensities: txt.includes('味') ? { gustatory: 4, tactile: 4 } : { tactile: 4, weightless: 4 },
      emotionTags: [],
      realityAnchor: '手机速记导入',
      status: 'draft',
      sourceLabel: '微信备忘导入',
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
    const synced = syncInlineEntitiesToVault(rawDream, curEntities);
    curEntities = synced.entities;
    drafts.push(synced.dream);
  });

  return { drafts, entities: curEntities };
}

export function buildSquarePostFromDream(dream: DreamRecordDto, state: VaultState): SquarePostDto {
  const titleObj = getDreamDisplayTitle(dream);
  const titleRes = desensitizeWithDiff(titleObj.text, state.desensitizeRules);
  const bodyRes = desensitizeWithDiff(dream.rawContent, state.desensitizeRules);
  const sKeys = getActiveSensoryKeys(dream.sensoryIntensities);

  const motifs = dream.confirmedEntityIds
    .map(id => state.entities.find(e => e.id === id)?.name)
    .filter((name): name is string => Boolean(name));

  return {
    id: `p_${Date.now()}`,
    author: '潜航员_07 (我)',
    timeLabel: '刚刚',
    title: titleRes.plain,
    excerpt: bodyRes.plain,
    tags: [
      ...sKeys.map(k => `#${getSensoryMeta(k).label}梦`),
      `#${DREAM_TYPES[dream.dreamType]?.label ?? '梦境'}`
    ],
    sensoryKeys: sKeys,
    motifs,
    lucidity: dream.lucidityScore,
    likes: 1,
    comments: []
  };
}

// ==================== Tauri 2 IPC Bridge ====================

export const bridge = {
  bootstrapVault(): Promise<IpcEnvelope<VaultState>> {
    if (!isTauriRuntime()) {
      return Promise.resolve({ ok: true, data: loadVaultStateLocal() });
    }
    return tauriInvoke<VaultState>('cmd_vault_bootstrap');
  },

  getVaultStatus(): Promise<IpcEnvelope<VaultStatusDto>> {
    if (!isTauriRuntime()) {
      const local = loadVaultStateLocal();
      return Promise.resolve({
        ok: true,
        data: {
          dbPath: 'browser://localStorage',
          backupDir: '',
          dreamCount: local.dreams.length,
          entityCount: local.entities.length,
          watchDir: null,
          watching: false,
          hasPinLock: false,
          sqliteVecEnabled: false
        }
      });
    }
    return tauriInvoke<VaultStatusDto>('cmd_vault_status');
  },

  resetDemo(): Promise<IpcEnvelope<VaultState>> {
    if (!isTauriRuntime()) {
      const seed = createInitialVaultState();
      saveVaultStateLocal(seed);
      return Promise.resolve({ ok: true, data: seed });
    }
    return tauriInvoke<VaultState>('cmd_vault_reset_demo');
  },

  backupWalSnapshot(customDir?: string): Promise<IpcEnvelope<BackupResultDto>> {
    return tauriInvoke<BackupResultDto>('cmd_vault_backup_snapshot', { customDir: customDir ?? null });
  },

  exportToFile(filePath: string, mode: 'counselor' | 'markdown' | 'json'): Promise<IpcEnvelope<number>> {
    return tauriInvoke<number>('cmd_vault_export_to_file', { filePath, mode });
  },

  updateSettings(params: {
    theme?: ThemeId;
    aiMode?: AiMode;
    heroCollapsed?: boolean;
    celebrationEnabled?: boolean;
  }): Promise<IpcEnvelope<void>> {
    if (!isTauriRuntime()) return Promise.resolve({ ok: true });
    return tauriInvoke<void>('cmd_settings_update', params);
  },

  upsertRealityLog(log: RealityLogDto): Promise<IpcEnvelope<RealityLogDto>> {
    if (!isTauriRuntime()) return Promise.resolve({ ok: true, data: log });
    return tauriInvoke<RealityLogDto>('cmd_reality_log_upsert', { log });
  },

  markMilestoneCelebrated(milestoneDays: number): Promise<IpcEnvelope<number[]>> {
    if (!isTauriRuntime()) return Promise.resolve({ ok: true, data: [milestoneDays] });
    return tauriInvoke<number[]>('cmd_streak_mark_celebrated', { milestoneDays });
  },

  upsertDream(
    dream: DreamRecordDto,
    syncInline: boolean
  ): Promise<IpcEnvelope<[DreamRecordDto, EntityDto[]]>> {
    return tauriInvoke<[DreamRecordDto, EntityDto[]]>('cmd_dream_upsert', {
      dream,
      syncInline
    });
  },

  deleteDream(dreamId: string): Promise<IpcEnvelope<void>> {
    return tauriInvoke<void>('cmd_dream_delete', { dreamId });
  },

  searchDreams(query: string, fallbackState: VaultState): Promise<IpcEnvelope<SearchResultDto>> {
    if (!isTauriRuntime()) {
      const t0 = performance.now();
      const q = query.trim().toLowerCase();
      const dreams = fallbackState.dreams
        .filter(d => !q || `${d.title} ${d.rawContent} ${d.fuzzyEra}`.toLowerCase().includes(q))
        .slice(0, 12);
      const entities = fallbackState.entities
        .filter(e => !q || `${e.name} ${e.description}`.toLowerCase().includes(q))
        .slice(0, 12);
      return Promise.resolve({
        ok: true,
        data: {
          dreams,
          entities,
          query,
          elapsedMs: Math.round(performance.now() - t0)
        }
      });
    }
    return tauriInvoke<SearchResultDto>('cmd_dream_search', { query });
  },

  linkManualEntity(
    dreamId: string,
    entityType: EntityType,
    name: string
  ): Promise<IpcEnvelope<EntityMutationDto>> {
    return tauriInvoke<EntityMutationDto>('cmd_entity_link_manual', {
      dreamId,
      entityType,
      name
    });
  },

  unlinkEntity(dreamId: string, entityId: string): Promise<IpcEnvelope<void>> {
    return tauriInvoke<void>('cmd_entity_unlink', { dreamId, entityId });
  },

  reviewAiCandidate(
    dreamId: string,
    name: string,
    entityType: EntityType,
    accept: boolean
  ): Promise<IpcEnvelope<[DreamRecordDto, EntityDto[]]>> {
    return tauriInvoke<[DreamRecordDto, EntityDto[]]>('cmd_entity_ai_review', {
      dreamId,
      name,
      entityType,
      accept
    });
  },

  createSeries(dreamId: string, seriesName: string): Promise<IpcEnvelope<DreamSeriesDto>> {
    return tauriInvoke<DreamSeriesDto>('cmd_series_create', { dreamId, seriesName });
  },

  addDesensitizeRule(
    findText: string,
    replaceText: string,
    isRegex = false
  ): Promise<IpcEnvelope<DesensitizeRuleDto>> {
    return tauriInvoke<DesensitizeRuleDto>('cmd_desensitize_add', {
      findText,
      replaceText,
      isRegex
    });
  },

  removeDesensitizeRule(ruleId: string): Promise<IpcEnvelope<void>> {
    return tauriInvoke<void>('cmd_desensitize_remove', { ruleId });
  },

  importBatchPaste(rawText: string): Promise<IpcEnvelope<ImportSummaryDto>> {
    return tauriInvoke<ImportSummaryDto>('cmd_import_batch_paste', { rawText });
  },

  importFiles(paths: string[]): Promise<IpcEnvelope<ImportSummaryDto>> {
    return tauriInvoke<ImportSummaryDto>('cmd_import_files', { paths });
  },

  setWatchDir(dir: string | null): Promise<IpcEnvelope<string | null>> {
    return tauriInvoke<string | null>('cmd_inbox_set_watch_dir', { dir });
  },

  scanInboxNow(): Promise<IpcEnvelope<ImportSummaryDto>> {
    return tauriInvoke<ImportSummaryDto>('cmd_inbox_scan_now');
  },

  publishToSquare(dreamId: string): Promise<IpcEnvelope<SquarePostDto>> {
    return tauriInvoke<SquarePostDto>('cmd_square_publish', { dreamId });
  },

  likeSquarePost(postId: string): Promise<IpcEnvelope<number>> {
    return tauriInvoke<number>('cmd_square_like', { postId });
  },

  commentSquarePost(postId: string, text: string): Promise<IpcEnvelope<SquareCommentDto>> {
    return tauriInvoke<SquareCommentDto>('cmd_square_comment', { postId, text });
  },

  getAtlasLayout(): Promise<IpcEnvelope<AtlasNodePosDto[]>> {
    return tauriInvoke<AtlasNodePosDto[]>('cmd_atlas_get_layout');
  },

  saveAtlasPositions(positions: AtlasNodePosDto[]): Promise<IpcEnvelope<void>> {
    if (!isTauriRuntime()) return Promise.resolve({ ok: true });
    return tauriInvoke<void>('cmd_atlas_save_positions', { positions });
  },

  recomputeAtlasLayout(clearPins = false): Promise<IpcEnvelope<AtlasNodePosDto[]>> {
    return tauriInvoke<AtlasNodePosDto[]>('cmd_atlas_recompute_layout', { clearPins });
  },

  getAiConfig(): Promise<IpcEnvelope<AiConfigDto>> {
    if (!isTauriRuntime()) {
      return Promise.resolve({
        ok: true,
        data: {
          mode: 'offline',
          cloudBaseUrl: 'https://api.openai.com/v1',
          cloudModel: 'gpt-4o-mini',
          hasCloudApiKey: false,
          localOllamaUrl: 'http://127.0.0.1:11434',
          localModel: 'qwen2.5:7b',
          localEmbedModel: 'nomic-embed-text'
        }
      });
    }
    return tauriInvoke<AiConfigDto>('cmd_ai_get_config');
  },

  saveAiConfig(input: AiSaveConfigInput): Promise<IpcEnvelope<AiConfigDto>> {
    return tauriInvoke<AiConfigDto>('cmd_ai_save_config', { input });
  },

  testAiConnection(): Promise<IpcEnvelope<string>> {
    return tauriInvoke<string>('cmd_ai_test_connection');
  },

  extractAiEntities(
    aiMode: AiMode,
    dream: DreamRecordDto
  ): Promise<IpcEnvelope<[AiCandidateDto[], EntityDto[]]>> {
    if (!isTauriRuntime()) {
      if (aiMode === 'offline') {
        return Promise.resolve({
          ok: false,
          error: {
            code: 'ERR_AI_DISABLED',
            message: '当前处于「本地离线模式」，请在设置中开启云端 API 或本地 Ollama 后使用 AI 提取',
            recoverable: true,
            fallbackAction: 'switch_local_ai'
          }
        });
      }
      const candidates: AiCandidateDto[] = [];
      if (dream.rawContent.includes('电梯')) {
        candidates.push({ name: '透明电梯', type: 'location', typeLabel: '地点', confidence: 0.91 });
      }
      if (dream.rawContent.includes('雾')) {
        candidates.push({ name: '浓雾', type: 'symbol', typeLabel: '意象', confidence: 0.87 });
      }
      if (dream.rawContent.includes('林小夏')) {
        candidates.push({ name: '林小夏', type: 'person', typeLabel: '人物', confidence: 0.94 });
      }
      if (candidates.length === 0) {
        candidates.push({ name: '潜意识入口', type: 'symbol', typeLabel: '意象', confidence: 0.78 });
      }
      return Promise.resolve({ ok: true, data: [candidates, []] });
    }
    return tauriInvoke<[AiCandidateDto[], EntityDto[]]>('cmd_ai_extract_entities', {
      dreamId: dream.id
    });
  },

  interpretAiReply(
    aiMode: AiMode,
    dream: DreamRecordDto,
    perspective: AiPerspective,
    userMessage: string
  ): Promise<IpcEnvelope<AiChatMessage[]>> {
    if (!isTauriRuntime()) {
      if (aiMode === 'offline') {
        return Promise.resolve({
          ok: false,
          error: {
            code: 'ERR_AI_DISABLED',
            message: '当前处于离线模式，无法发起 AI 对话',
            recoverable: true,
            fallbackAction: 'switch_local_ai'
          }
        });
      }
      const replyMap: Record<AiPerspective, string> = {
        psychology: `收到你的补充。从「${userMessage.slice(0, 18)}…」可以看出，梦里的感官细节不是随机噪音，而是你近期情绪张力的具象锚点。建议在「现实锚点」中记下今天白天的关键事件。`,
        continuity: '将这条线索放入历史梦库比对，它很像同一套潜意识世界观的连续延伸，建议在左侧「所属连续梦剧集」中关联起来。',
        folklore: `从意象学来看这代表边界的跨越；结合你高达 ${dream.lucidityScore}/5 的自由意志，你在梦中拥有很强的主动掌控感。`
      };
      const now = new Date().toISOString();
      return Promise.resolve({
        ok: true,
        data: [
          ...dream.aiChat,
          { role: 'user', text: userMessage, perspective, ts: now },
          { role: 'ai', text: replyMap[perspective], perspective, ts: now }
        ]
      });
    }
    return tauriInvoke<AiChatMessage[]>('cmd_ai_interpret_reply', {
      dreamId: dream.id,
      perspective,
      userMessage
    });
  },

  setPinLock(pin: string | null): Promise<IpcEnvelope<boolean>> {
    return tauriInvoke<boolean>('cmd_security_set_pin', { pin });
  },

  verifyPinLock(pin: string): Promise<IpcEnvelope<boolean>> {
    return tauriInvoke<boolean>('cmd_security_verify_pin', { pin });
  },

  listProviders(): Promise<IpcEnvelope<AiProviderDto[]>> {
    if (!isTauriRuntime()) {
      return Promise.resolve({ ok: true, data: loadBrowserProviders() });
    }
    return tauriInvoke<AiProviderDto[]>('cmd_ai_list_providers');
  },

  upsertProvider(input: AiProviderSaveInput): Promise<IpcEnvelope<AiProviderDto[]>> {
    if (!isTauriRuntime()) {
      const list = loadBrowserProviders();
      const targetId = input.id ?? `prov_${input.vendorPreset}_${Date.now().toString(36)}`;
      const idx = list.findIndex(p => p.id === targetId);
      const existing = idx >= 0 ? list[idx] : undefined;
      const updated: AiProviderDto = {
        id: targetId,
        name: input.name,
        vendorPreset: input.vendorPreset,
        protocol: input.protocol,
        baseUrl: input.baseUrl,
        model: input.model,
        embedModel: input.embedModel ?? existing?.embedModel ?? '',
        selectedModels: Array.from(
          new Set(
            (input.selectedModels && input.selectedModels.length > 0
              ? input.selectedModels
              : existing?.selectedModels ?? [input.model]
            ).filter(Boolean)
          )
        ),
        isActive: input.activate ? true : Boolean(existing?.isActive),
        enabled: true,
        hasApiKey: input.clearApiKey
          ? false
          : Boolean(input.apiKey?.trim()) || Boolean(existing?.hasApiKey),
        lastLatencyMs: existing?.lastLatencyMs ?? null,
        lastTestOk: existing?.lastTestOk ?? null,
        sortOrder: existing?.sortOrder ?? list.length
      };
      const next = (idx >= 0 ? list.map((p, i) => (i === idx ? updated : p)) : [...list, updated]).map(
        p => (input.activate ? { ...p, isActive: p.id === updated.id } : p)
      );
      saveBrowserProviders(next);
      return Promise.resolve({ ok: true, data: next });
    }
    return tauriInvoke<AiProviderDto[]>('cmd_ai_upsert_provider', { input });
  },

  deleteProvider(providerId: string): Promise<IpcEnvelope<AiProviderDto[]>> {
    if (!isTauriRuntime()) {
      const next = loadBrowserProviders().filter(p => p.id !== providerId);
      if (next.length > 0 && !next.some(p => p.isActive)) {
        next[0] = { ...next[0], isActive: true };
      }
      saveBrowserProviders(next);
      return Promise.resolve({ ok: true, data: next });
    }
    return tauriInvoke<AiProviderDto[]>('cmd_ai_delete_provider', { providerId });
  },

  activateProvider(providerId: string): Promise<IpcEnvelope<AiProviderDto[]>> {
    if (!isTauriRuntime()) {
      const next = loadBrowserProviders().map(p => ({ ...p, isActive: p.id === providerId }));
      saveBrowserProviders(next);
      return Promise.resolve({ ok: true, data: next });
    }
    return tauriInvoke<AiProviderDto[]>('cmd_ai_activate_provider', { providerId });
  },

  testProvider(providerId: string): Promise<IpcEnvelope<ProviderTestResultDto>> {
    if (!isTauriRuntime()) {
      const list = loadBrowserProviders();
      const target = list.find(p => p.id === providerId);
      if (!target) {
        return Promise.resolve({
          ok: false,
          error: { code: 'ERR_NOT_FOUND', message: '未找到供应商配置', recoverable: true }
        });
      }
      const next = list.map(p =>
        p.id === providerId ? { ...p, lastLatencyMs: 42, lastTestOk: true } : p
      );
      saveBrowserProviders(next);
      const preset = AI_VENDOR_PRESETS.find(v => v.preset === target.vendorPreset);
      return Promise.resolve({
        ok: true,
        data: {
          providerId,
          ok: true,
          latencyMs: 42,
          message: `浏览器预览模式模拟连接成功（${target.name} · ${target.model}）`,
          models: preset?.suggestedModels ?? [target.model]
        }
      });
    }
    return tauriInvoke<ProviderTestResultDto>('cmd_ai_test_provider', { providerId });
  },

  fetchProviderModels(providerId: string): Promise<IpcEnvelope<string[]>> {
    if (!isTauriRuntime()) {
      const target = loadBrowserProviders().find(p => p.id === providerId);
      const preset = AI_VENDOR_PRESETS.find(v => v.preset === target?.vendorPreset);
      return Promise.resolve({
        ok: true,
        data: preset?.suggestedModels ?? (target ? [target.model] : [])
      });
    }
    return tauriInvoke<string[]>('cmd_ai_fetch_models', { providerId });
  },

  probeProviderModels(input: ProbeModelsInput): Promise<IpcEnvelope<ProviderModelItemDto[]>> {
    if (!isTauriRuntime()) {
      const target = input.providerId
        ? loadBrowserProviders().find(p => p.id === input.providerId)
        : undefined;
      const preset =
        AI_VENDOR_PRESETS.find(v => v.preset === target?.vendorPreset) ??
        AI_VENDOR_PRESETS.find(v => v.protocol === input.protocol);
      const list = Array.from(
        new Set([...(preset?.suggestedModels ?? []), ...(target?.selectedModels ?? [])].filter(Boolean))
      );
      return Promise.resolve({
        ok: true,
        data: list.map(id => ({
          id,
          ownedBy: input.protocol === 'ollama' ? 'ollama' : preset?.preset ?? input.protocol,
          contextWindow: input.protocol === 'ollama' ? null : 128000,
          tags: id.toLowerCase().includes('reasoner') || id.toLowerCase().includes('o3') ? ['推理'] : ['图片']
        }))
      });
    }
    return tauriInvoke<ProviderModelItemDto[]>('cmd_ai_probe_models', { input });
  },

  listAgentSessions(): Promise<IpcEnvelope<AgentSessionDto[]>> {
    if (!isTauriRuntime()) {
      return Promise.resolve({ ok: true, data: loadBrowserAgentSessions() });
    }
    return tauriInvoke<AgentSessionDto[]>('cmd_agent_list_sessions');
  },

  createAgentSession(
    title?: string,
    skillMode: AgentSkillMode = 'detective',
    linkedDreamId?: string | null
  ): Promise<IpcEnvelope<AgentSessionDto>> {
    if (!isTauriRuntime()) {
      const now = new Date().toISOString();
      const session: AgentSessionDto = {
        id: `agent_s_${Date.now()}`,
        title: title?.trim() || '新星梦对话',
        skillMode,
        linkedDreamId: linkedDreamId ?? null,
        createdAt: now,
        updatedAt: now
      };
      const sessions = [session, ...loadBrowserAgentSessions()];
      saveBrowserAgentSessions(sessions);
      return Promise.resolve({ ok: true, data: session });
    }
    return tauriInvoke<AgentSessionDto>('cmd_agent_create_session', {
      title,
      skillMode,
      linkedDreamId: linkedDreamId ?? null
    });
  },

  deleteAgentSession(sessionId: string): Promise<IpcEnvelope<void>> {
    if (!isTauriRuntime()) {
      saveBrowserAgentSessions(loadBrowserAgentSessions().filter(s => s.id !== sessionId));
      saveBrowserAgentMessages(sessionId, []);
      return Promise.resolve({ ok: true, data: undefined });
    }
    return tauriInvoke<void>('cmd_agent_delete_session', { sessionId });
  },

  getAgentMessages(sessionId: string): Promise<IpcEnvelope<AgentMessageDto[]>> {
    if (!isTauriRuntime()) {
      return Promise.resolve({ ok: true, data: loadBrowserAgentMessages(sessionId) });
    }
    return tauriInvoke<AgentMessageDto[]>('cmd_agent_get_messages', { sessionId });
  },

  sendAgentMessage(
    aiMode: AiMode,
    input: AgentSendInput
  ): Promise<IpcEnvelope<AgentReplyDto>> {
    if (!isTauriRuntime()) {
      if (aiMode === 'offline') {
        return Promise.resolve({
          ok: false,
          error: {
            code: 'ERR_AI_DISABLED',
            message: '当前处于离线模式，Agent 已严格断网静默',
            recoverable: true,
            fallbackAction: 'switch_local_ai'
          }
        });
      }
      const vault = loadVaultStateLocal();
      const now = new Date().toISOString();
      const q = input.content.trim();
      const focusedIds = new Set<string>([
        ...(input.linkedDreamIds ?? []),
        ...(input.linkedDreamId ? [input.linkedDreamId] : [])
      ]);
      const matched =
        focusedIds.size > 0
          ? vault.dreams.filter(d => focusedIds.has(d.id))
          : vault.dreams
              .filter(
                d =>
                  d.rawContent.trim().length > 0 &&
                  (!q ||
                    `${d.title}${d.rawContent}`.toLowerCase().includes(q.slice(0, 6).toLowerCase()))
              )
              .slice(0, 3);
      const fallbackNonEmpty = vault.dreams.filter(d => d.rawContent.trim().length > 0);
      const cited = (
        matched.length > 0 ? matched : fallbackNonEmpty.slice(0, 2)
      ).map(d => ({
        dreamId: d.id,
        title: getDreamDisplayTitle(d).text,
        date: d.dreamDate ?? d.fuzzyEra
      }));
      const activeProv = loadBrowserProviders().find(p => p.isActive);
      const provName = activeProv?.name ?? 'Ollama';
      const modName = activeProv?.model ?? 'qwen2.5:7b';
      const userMsg: AgentMessageDto = {
        id: `m_u_${Date.now()}`,
        sessionId: input.sessionId,
        role: 'user',
        content: input.content,
        skillMode: input.skillMode,
        providerName: '',
        modelName: '',
        toolTrace: [],
        citedDreamIds: [],
        suggestedEntities: [],
        suggestedActions: [],
        createdAt: now
      };
      const assistantMsg: AgentMessageDto = {
        id: `m_a_${Date.now() + 1}`,
        sessionId: input.sessionId,
        role: 'assistant',
        content: `（${provName} · ${input.skillMode}）已检索你的 ${vault.dreams.length} 条本地梦境与近期睡眠节律。针对「${q}」，建议关注 ${cited.map(c => `《${c.title}》`).join('、')} 中重复出现的场景线索。`,
        skillMode: input.skillMode,
        providerName: provName,
        modelName: modName,
        toolTrace: [
          {
            tool: 'search_dreams_fts',
            summary: `本地检索命中 ${cited.length} 条关联梦境`,
            hitCount: cited.length
          }
        ],
        citedDreamIds: cited.map(c => c.dreamId),
        suggestedEntities: [],
        suggestedActions: [],
        createdAt: now
      };
      const existing = loadBrowserAgentMessages(input.sessionId);
      saveBrowserAgentMessages(input.sessionId, [...existing, userMsg, assistantMsg]);
      const sessions = loadBrowserAgentSessions();
      const targetSession: AgentSessionDto = sessions.find(s => s.id === input.sessionId) ?? {
        id: input.sessionId,
        title: q.slice(0, 18) || '新星梦对话',
        skillMode: input.skillMode,
        linkedDreamId: input.linkedDreamIds?.[0] ?? input.linkedDreamId ?? null,
        createdAt: now,
        updatedAt: now
      };
      const updatedSession: AgentSessionDto = { ...targetSession, updatedAt: now };
      saveBrowserAgentSessions([
        updatedSession,
        ...sessions.filter(s => s.id !== input.sessionId)
      ]);
      return Promise.resolve({
        ok: true,
        data: {
          session: updatedSession,
          userMessage: userMsg,
          assistantMessage: assistantMsg
        }
      });
    }
    return tauriInvoke<AgentReplyDto>('cmd_agent_send_message', { input });
  },

  sendAgentMessageStream(
    aiMode: AiMode,
    input: AgentSendInput
  ): Promise<IpcEnvelope<AgentReplyDto>> {
    if (!isTauriRuntime()) {
      return bridge.sendAgentMessage(aiMode, input);
    }
    return tauriInvoke<AgentReplyDto>('cmd_agent_send_message_stream', { input });
  },

  cancelAgentStream(streamId: string): Promise<IpcEnvelope<boolean>> {
    if (!isTauriRuntime()) {
      return Promise.resolve({ ok: true, data: false });
    }
    return tauriInvoke<boolean>('cmd_agent_cancel_stream', { streamId });
  },

  listAgentSkills(): Promise<IpcEnvelope<AgentSkillDto[]>> {
    if (!isTauriRuntime()) {
      return Promise.resolve({ ok: true, data: loadBrowserAgentSkills() });
    }
    return tauriInvoke<AgentSkillDto[]>('cmd_agent_list_skills');
  },

  upsertAgentSkill(input: AgentSkillSaveInput): Promise<IpcEnvelope<AgentSkillDto>> {
    if (!isTauriRuntime()) {
      const list = loadBrowserAgentSkills();
      const now = new Date().toISOString();
      const existingIdx = input.id ? list.findIndex(s => s.id === input.id) : -1;
      if (existingIdx >= 0) {
        const cur = list[existingIdx];
        const updated: AgentSkillDto = {
          ...cur,
          name: input.name.trim(),
          icon: input.icon.trim() || cur.icon,
          description: input.description.trim(),
          systemPrompt: input.systemPrompt.trim(),
          starters: input.starters.map(s => s.trim()).filter(Boolean),
          includeSeries: input.includeSeries,
          includeSleep: input.includeSleep,
          allowActions: input.allowActions,
          allowEntities: input.allowEntities,
          isCustomized: cur.isBuiltin ? true : cur.isCustomized,
          updatedAt: now
        };
        const next = [...list];
        next[existingIdx] = updated;
        saveBrowserAgentSkills(next);
        return Promise.resolve({ ok: true, data: updated });
      }
      const newId = `sk_${Date.now()}`;
      const created: AgentSkillDto = {
        id: newId,
        slug: (input.slug || input.name).toLowerCase().replace(/[^a-z0-9-]+/g, '-') || newId,
        name: input.name.trim(),
        icon: input.icon.trim() || '🧩',
        description: input.description.trim(),
        systemPrompt: input.systemPrompt.trim(),
        starters: input.starters.map(s => s.trim()).filter(Boolean),
        includeSeries: input.includeSeries,
        includeSleep: input.includeSleep,
        allowActions: input.allowActions,
        allowEntities: input.allowEntities,
        isBuiltin: false,
        isCustomized: false,
        sortOrder: 100 + list.length * 10,
        createdAt: now,
        updatedAt: now
      };
      saveBrowserAgentSkills([...list, created]);
      return Promise.resolve({ ok: true, data: created });
    }
    return tauriInvoke<AgentSkillDto>('cmd_agent_upsert_skill', { input });
  },

  deleteAgentSkill(skillId: string): Promise<IpcEnvelope<void>> {
    if (!isTauriRuntime()) {
      const next = loadBrowserAgentSkills().filter(s => s.id !== skillId || s.isBuiltin);
      saveBrowserAgentSkills(next);
      return Promise.resolve({ ok: true });
    }
    return tauriInvoke<void>('cmd_agent_delete_skill', { skillId });
  },

  resetAgentSkill(skillId: string): Promise<IpcEnvelope<AgentSkillDto>> {
    if (!isTauriRuntime()) {
      const def = DEFAULT_BUILTIN_SKILLS.find(s => s.id === skillId);
      if (!def) {
        return Promise.resolve({
          ok: false,
          error: { code: 'VALIDATION', message: '仅内置技能支持恢复默认', recoverable: true }
        });
      }
      const list = loadBrowserAgentSkills().map(s => (s.id === skillId ? { ...def } : s));
      saveBrowserAgentSkills(list);
      return Promise.resolve({ ok: true, data: def });
    }
    return tauriInvoke<AgentSkillDto>('cmd_agent_reset_skill', { skillId });
  },

  getUpdateConfig(): Promise<IpcEnvelope<UpdateConfigDto>> {
    if (!isTauriRuntime()) {
      const raw = window.localStorage.getItem('dream_atlas_update_cfg_v1');
      let parsed: Partial<UpdateConfigDto> = {};
      if (raw) {
        try {
          parsed = JSON.parse(raw) as Partial<UpdateConfigDto>;
        } catch {
          parsed = {};
        }
      }
      return Promise.resolve({
        ok: true,
        data: {
          channel: parsed.channel === 'stable' ? 'stable' : 'dev',
          autoCheck: parsed.autoCheck ?? true,
          currentVersion: '1.0.0-web-preview',
          currentSha: 'browser',
          buildChannel: 'dev',
          currentExePath: '浏览器预览模式',
          currentExeDir: '浏览器预览模式',
          canInPlaceUpdate: false
        }
      });
    }
    return tauriInvoke<UpdateConfigDto>('cmd_update_get_config');
  },

  saveUpdateConfig(channel: UpdateChannel, autoCheck: boolean): Promise<IpcEnvelope<UpdateConfigDto>> {
    if (!isTauriRuntime()) {
      window.localStorage.setItem(
        'dream_atlas_update_cfg_v1',
        JSON.stringify({ channel, autoCheck })
      );
      return bridge.getUpdateConfig();
    }
    return tauriInvoke<UpdateConfigDto>('cmd_update_save_config', { channel, autoCheck });
  },

  checkForUpdates(
    channel?: UpdateChannel,
    respectSkip = false
  ): Promise<IpcEnvelope<UpdateCheckResultDto>> {
    if (!isTauriRuntime()) {
      return Promise.resolve({
        ok: false,
        error: {
          code: 'VALIDATION',
          message: '浏览器预览模式不支持应用内自动更新，请在桌面端使用。',
          recoverable: true
        }
      });
    }
    return tauriInvoke<UpdateCheckResultDto>('cmd_update_check', {
      channel: channel ?? null,
      respectSkip
    });
  },

  skipUpdateVersion(version: string | null): Promise<IpcEnvelope<string | null>> {
    if (!isTauriRuntime()) {
      return Promise.resolve({ ok: true, data: version });
    }
    return tauriInvoke<string | null>('cmd_update_skip_version', { version });
  },

  downloadUpdate(asset: UpdateAssetDto): Promise<IpcEnvelope<UpdateDownloadResultDto>> {
    if (!isTauriRuntime()) {
      return Promise.resolve({
        ok: false,
        error: {
          code: 'VALIDATION',
          message: '浏览器预览模式不支持下载更新包。',
          recoverable: true
        }
      });
    }
    return tauriInvoke<UpdateDownloadResultDto>('cmd_update_download', { asset });
  },

  cancelUpdateDownload(): Promise<IpcEnvelope<boolean>> {
    if (!isTauriRuntime()) {
      return Promise.resolve({ ok: true, data: false });
    }
    return tauriInvoke<boolean>('cmd_update_cancel');
  },

  applyUpdateAndRestart(stagedPath: string, assetKind: string): Promise<IpcEnvelope<void>> {
    if (!isTauriRuntime()) {
      return Promise.resolve({
        ok: false,
        error: {
          code: 'VALIDATION',
          message: '浏览器预览模式不支持原地替换升级。',
          recoverable: true
        }
      });
    }
    return tauriInvoke<void>('cmd_update_apply_and_restart', { stagedPath, assetKind });
  },

  listBackups(): Promise<IpcEnvelope<BackupSnapshotInfoDto[]>> {
    if (!isTauriRuntime()) {
      return Promise.resolve({ ok: true, data: [] });
    }
    return tauriInvoke<BackupSnapshotInfoDto[]>('cmd_vault_list_backups');
  },

  restoreBackupSnapshot(snapshotPath: string): Promise<IpcEnvelope<string>> {
    if (!isTauriRuntime()) {
      return Promise.resolve({
        ok: false,
        error: { code: 'VALIDATION', message: '浏览器预览模式不支持恢复本地 .db 快照', recoverable: true }
      });
    }
    return tauriInvoke<string>('cmd_vault_restore_backup', { snapshotPath });
  },

  getWebDavConfig(): Promise<IpcEnvelope<WebDavConfigDto>> {
    if (!isTauriRuntime()) {
      return Promise.resolve({
        ok: true,
        data: {
          enabled: false,
          endpoint: '',
          username: '',
          remotePath: '/DreamAtlas/dream-atlas-vault.daenc',
          hasPassword: false,
          hasPassphrase: false,
          lastSyncAt: null,
          lastSyncStatus: null
        }
      });
    }
    return tauriInvoke<WebDavConfigDto>('cmd_webdav_get_config');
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
      return bridge.getWebDavConfig();
    }
    return tauriInvoke<WebDavConfigDto>('cmd_webdav_save_config', {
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
      return Promise.resolve({
        ok: false,
        error: { code: 'VALIDATION', message: '请在桌面端测试 WebDAV 连接', recoverable: true }
      });
    }
    return tauriInvoke<string>('cmd_webdav_test');
  },

  pushWebDavSync(passphrase?: string): Promise<IpcEnvelope<WebDavSyncResultDto>> {
    if (!isTauriRuntime()) {
      return Promise.resolve({
        ok: false,
        error: { code: 'VALIDATION', message: '请在桌面端使用端到端加密同步', recoverable: true }
      });
    }
    return tauriInvoke<WebDavSyncResultDto>('cmd_webdav_push', {
      passphrase: passphrase ?? null
    });
  },

  pullWebDavSync(passphrase?: string): Promise<IpcEnvelope<WebDavSyncResultDto>> {
    if (!isTauriRuntime()) {
      return Promise.resolve({
        ok: false,
        error: { code: 'VALIDATION', message: '请在桌面端使用端到端加密同步', recoverable: true }
      });
    }
    return tauriInvoke<WebDavSyncResultDto>('cmd_webdav_pull', {
      passphrase: passphrase ?? null
    });
  },

  getDesktopPrefs(): Promise<IpcEnvelope<DesktopPrefsDto>> {
    if (!isTauriRuntime()) {
      return Promise.resolve({
        ok: true,
        data: { closeToTray: false, zenHotkey: 'Alt+Shift+D' }
      });
    }
    return tauriInvoke<DesktopPrefsDto>('cmd_desktop_get_prefs');
  },

  saveDesktopPrefs(closeToTray: boolean, zenHotkey: string): Promise<IpcEnvelope<DesktopPrefsDto>> {
    if (!isTauriRuntime()) {
      return Promise.resolve({ ok: true, data: { closeToTray, zenHotkey } });
    }
    return tauriInvoke<DesktopPrefsDto>('cmd_desktop_save_prefs', { closeToTray, zenHotkey });
  },

  getLanDropStatus(): Promise<IpcEnvelope<LanDropStatusDto>> {
    if (!isTauriRuntime()) {
      return Promise.resolve({
        ok: true,
        data: {
          running: false,
          url: 'http://192.168.1.100:54321/?pin=482910',
          pin: '482910',
          port: 0,
          receivedCount: 0
        }
      });
    }
    return tauriInvoke<LanDropStatusDto>('cmd_lan_drop_status');
  },

  startLanDrop(): Promise<IpcEnvelope<LanDropStatusDto>> {
    if (!isTauriRuntime()) {
      return Promise.resolve({
        ok: true,
        data: {
          running: true,
          url: 'http://192.168.1.100:54321/?pin=482910',
          pin: '482910',
          port: 54321,
          receivedCount: 0
        }
      });
    }
    return tauriInvoke<LanDropStatusDto>('cmd_lan_drop_start');
  },

  stopLanDrop(): Promise<IpcEnvelope<LanDropStatusDto>> {
    if (!isTauriRuntime()) {
      return bridge.getLanDropStatus();
    }
    return tauriInvoke<LanDropStatusDto>('cmd_lan_drop_stop');
  },

  listDreamMedia(dreamId: string): Promise<IpcEnvelope<DreamMediaDto[]>> {
    if (!isTauriRuntime()) {
      const raw = window.localStorage.getItem(`dream_atlas_media_${dreamId}`);
      if (!raw) return Promise.resolve({ ok: true, data: [] });
      try {
        return Promise.resolve({ ok: true, data: JSON.parse(raw) as DreamMediaDto[] });
      } catch {
        return Promise.resolve({ ok: true, data: [] });
      }
    }
    return tauriInvoke<DreamMediaDto[]>('cmd_media_list', { dreamId });
  },

  generateDreamMedia(input: {
    dreamId: string;
    kind: 'cover' | 'storyboard';
    panelNo?: number | null;
    prompt: string;
    imageModel?: string;
  }): Promise<IpcEnvelope<DreamMediaDto>> {
    if (!isTauriRuntime()) {
      return Promise.resolve({
        ok: false,
        error: { code: 'ERR_AI_DISABLED', message: '浏览器预览模式不支持调用本地视觉生图接口', recoverable: true }
      });
    }
    return tauriInvoke<DreamMediaDto>('cmd_media_generate', {
      dreamId: input.dreamId,
      kind: input.kind,
      panelNo: input.panelNo ?? null,
      prompt: input.prompt,
      imageModel: input.imageModel ?? null
    });
  },

  readMediaDataUrl(relPath: string): Promise<IpcEnvelope<string>> {
    if (!isTauriRuntime()) {
      return Promise.resolve({ ok: true, data: '' });
    }
    return tauriInvoke<string>('cmd_media_read_data_url', { relPath });
  },

  deleteDreamMedia(mediaId: string): Promise<IpcEnvelope<void>> {
    if (!isTauriRuntime()) {
      return Promise.resolve({ ok: true });
    }
    return tauriInvoke<void>('cmd_media_delete', { mediaId });
  },

  listSeriesBibleEntries(seriesId: string): Promise<IpcEnvelope<SeriesBibleEntryDto[]>> {
    if (!isTauriRuntime()) {
      const raw = window.localStorage.getItem(`dream_atlas_bible_${seriesId}`);
      if (!raw) return Promise.resolve({ ok: true, data: [] });
      try {
        return Promise.resolve({ ok: true, data: JSON.parse(raw) as SeriesBibleEntryDto[] });
      } catch {
        return Promise.resolve({ ok: true, data: [] });
      }
    }
    return tauriInvoke<SeriesBibleEntryDto[]>('cmd_series_bible_list', { seriesId });
  },

  upsertSeriesBibleEntry(input: SeriesBibleUpsertInput): Promise<IpcEnvelope<SeriesBibleEntryDto>> {
    if (!isTauriRuntime()) {
      const now = new Date().toISOString();
      const entry: SeriesBibleEntryDto = {
        id: input.id || `sb_${Date.now()}`,
        seriesId: input.seriesId,
        category: input.category,
        title: input.title,
        content: input.content,
        status: input.status,
        linkedDreamIds: input.linkedDreamIds,
        createdAt: now,
        updatedAt: now
      };
      const raw = window.localStorage.getItem(`dream_atlas_bible_${input.seriesId}`);
      const list = raw ? (JSON.parse(raw) as SeriesBibleEntryDto[]) : [];
      const next = [entry, ...list.filter(x => x.id !== entry.id)];
      window.localStorage.setItem(`dream_atlas_bible_${input.seriesId}`, JSON.stringify(next));
      return Promise.resolve({ ok: true, data: entry });
    }
    return tauriInvoke<SeriesBibleEntryDto>('cmd_series_bible_upsert', { input });
  },

  deleteSeriesBibleEntry(entryId: string, seriesId?: string): Promise<IpcEnvelope<void>> {
    if (!isTauriRuntime()) {
      if (seriesId) {
        const raw = window.localStorage.getItem(`dream_atlas_bible_${seriesId}`);
        if (raw) {
          const next = (JSON.parse(raw) as SeriesBibleEntryDto[]).filter(x => x.id !== entryId);
          window.localStorage.setItem(`dream_atlas_bible_${seriesId}`, JSON.stringify(next));
        }
      }
      return Promise.resolve({ ok: true });
    }
    return tauriInvoke<void>('cmd_series_bible_delete', { entryId });
  },

  exportSeriesEpub(seriesId: string, filePath: string): Promise<IpcEnvelope<number>> {
    if (!isTauriRuntime()) {
      return Promise.resolve({
        ok: false,
        error: { code: 'VALIDATION', message: '请在桌面端导出 .epub 电子书文件', recoverable: true }
      });
    }
    return tauriInvoke<number>('cmd_series_export_epub', { seriesId, filePath });
  },

  exportSeriesBookHtml(seriesId: string, filePath: string): Promise<IpcEnvelope<number>> {
    if (!isTauriRuntime()) {
      return Promise.resolve({
        ok: false,
        error: { code: 'VALIDATION', message: '请在桌面端导出打印版设定集 HTML', recoverable: true }
      });
    }
    return tauriInvoke<number>('cmd_series_export_book_html', { seriesId, filePath });
  },

  fetchSkillMarkdownUrl(url: string): Promise<IpcEnvelope<string>> {
    if (!isTauriRuntime()) {
      return Promise.resolve({
        ok: false,
        error: { code: 'VALIDATION', message: '浏览器预览模式受 CORS 限制，请在桌面端使用 GitHub 链接直导。', recoverable: true }
      });
    }
    return tauriInvoke<string>('cmd_agent_fetch_skill_url', { url });
  },

  updateEntity(
    entityId: string,
    name: string,
    entityType: EntityType,
    aliases: string[],
    isRealWorld: boolean,
    description: string
  ): Promise<IpcEnvelope<EntityDto[]>> {
    if (!isTauriRuntime()) {
      const vault = loadVaultStateLocal();
      const nextEntities = vault.entities.map(e =>
        e.id === entityId
          ? {
              ...e,
              name: name.trim(),
              normalizedName: name.trim().toLowerCase(),
              entityType,
              aliases,
              isRealWorld,
              description
            }
          : e
      );
      saveVaultStateLocal({ ...vault, entities: nextEntities });
      return Promise.resolve({ ok: true, data: nextEntities });
    }
    return tauriInvoke<EntityDto[]>('cmd_entity_update', {
      entityId,
      name,
      entityType,
      aliases,
      isRealWorld,
      description
    });
  },

  mergeEntities(sourceId: string, targetId: string): Promise<IpcEnvelope<VaultState>> {
    if (!isTauriRuntime()) {
      const vault = loadVaultStateLocal();
      const src = vault.entities.find(e => e.id === sourceId);
      const tgt = vault.entities.find(e => e.id === targetId);
      if (!src || !tgt) {
        return Promise.resolve({
          ok: false,
          error: { code: 'ERR_NOT_FOUND', message: '实体不存在', recoverable: true }
        });
      }
      const nextEntities = vault.entities
        .filter(e => e.id !== sourceId)
        .map(e =>
          e.id === targetId
            ? {
                ...e,
                aliases: Array.from(new Set([...e.aliases, src.name, ...src.aliases])),
                description: e.description ? `${e.description}；${src.description}` : src.description
              }
            : e
        );
      const nextDreams = vault.dreams.map(d => {
        if (!d.confirmedEntityIds.includes(sourceId)) return d;
        const replaced = d.confirmedEntityIds.map(id => (id === sourceId ? targetId : id));
        return { ...d, confirmedEntityIds: Array.from(new Set(replaced)) };
      });
      const nextVault = { ...vault, entities: nextEntities, dreams: nextDreams };
      saveVaultStateLocal(nextVault);
      return Promise.resolve({ ok: true, data: nextVault });
    }
    return tauriInvoke<VaultState>('cmd_entity_merge', { sourceId, targetId });
  },

  addDreamRelation(
    sourceDreamId: string,
    targetDreamId: string,
    relationType: string
  ): Promise<IpcEnvelope<DreamRelationDto[]>> {
    if (!isTauriRuntime()) {
      const vault = loadVaultStateLocal();
      const rel: DreamRelationDto = {
        id: `rel_${Date.now()}`,
        sourceDreamId,
        targetDreamId,
        relationType,
        similarityScore: 1,
        source: 'manual',
        status: 'confirmed',
        createdAt: new Date().toISOString()
      };
      const next = [rel, ...(vault.dreamRelations ?? [])];
      saveVaultStateLocal({ ...vault, dreamRelations: next });
      return Promise.resolve({ ok: true, data: next });
    }
    return tauriInvoke<DreamRelationDto[]>('cmd_dream_relation_add', {
      sourceDreamId,
      targetDreamId,
      relationType
    });
  },

  deleteDreamRelation(relationId: string): Promise<IpcEnvelope<DreamRelationDto[]>> {
    if (!isTauriRuntime()) {
      const vault = loadVaultStateLocal();
      const next = (vault.dreamRelations ?? []).filter(r => r.id !== relationId);
      saveVaultStateLocal({ ...vault, dreamRelations: next });
      return Promise.resolve({ ok: true, data: next });
    }
    return tauriInvoke<DreamRelationDto[]>('cmd_dream_relation_delete', { relationId });
  },

  generateStoryBranch(input: StoryBranchInput): Promise<IpcEnvelope<StoryBranchResultDto>> {
    return tauriInvoke<StoryBranchResultDto>('cmd_ai_story_branch', { input });
  },

  generateStoryboard(dreamId: string): Promise<IpcEnvelope<StoryboardResultDto>> {
    if (!isTauriRuntime()) {
      const vault = loadVaultStateLocal();
      const d = vault.dreams.find(x => x.id === dreamId);
      const title = d ? getDreamDisplayTitle(d).text : '梦境分镜';
      const lines = (d?.rawContent || '')
        .split(/[。！？\n]/)
        .map(s => s.trim())
        .filter(Boolean)
        .slice(0, 4);
      const panels = (lines.length ? lines : ['清晨微光中的梦境开场']).map((line, i) => ({
        panelNo: i + 1,
        shot: ['远景建立', '中景推进', '主观视角', '特写收束'][i % 4],
        visualPrompt: `Dreamscape frame ${i + 1}: ${line}`,
        narration: line,
        mood: d?.dreamType ?? 'vivid'
      }));
      const md = `# 《${title}》分镜脚本\n\n` + panels.map(p => `### 第 ${p.panelNo} 镜 · [${p.shot}]\n- 画面：${p.visualPrompt}\n- 旁白：${p.narration}`).join('\n\n');
      return Promise.resolve({
        ok: true,
        data: { title, source: 'offline_template', panels, markdown: md }
      });
    }
    return tauriInvoke<StoryboardResultDto>('cmd_ai_generate_storyboard', { dreamId });
  },

  rebuildEmbeddings(): Promise<IpcEnvelope<VectorIndexStatusDto>> {
    return tauriInvoke<VectorIndexStatusDto>('cmd_ai_rebuild_embeddings');
  },

  getVectorStatus(): Promise<IpcEnvelope<VectorIndexStatusDto>> {
    if (!isTauriRuntime()) {
      const vault = loadVaultStateLocal();
      return Promise.resolve({
        ok: true,
        data: {
          totalDreams: vault.dreams.length,
          indexedCount: 0,
          modelName: '',
          sqliteVecEnabled: false
        }
      });
    }
    return tauriInvoke<VectorIndexStatusDto>('cmd_ai_vector_status');
  },

  findSimilarDreamsHybrid(dreamId: string): Promise<IpcEnvelope<SimilarDreamDto[]>> {
    if (!isTauriRuntime()) {
      return Promise.resolve({ ok: true, data: [] });
    }
    return tauriInvoke<SimilarDreamDto[]>('cmd_dream_similar', { dreamId });
  },

  saveAudioWav(base64Wav: string): Promise<IpcEnvelope<string>> {
    if (!isTauriRuntime()) {
      const id = `audio/browser_${Date.now()}.wav`;
      try {
        localStorage.setItem(`da_audio_${id}`, base64Wav);
      } catch {
        // ignore quota errors
      }
      return Promise.resolve({ ok: true, data: id });
    }
    return tauriInvoke<string>('cmd_audio_save_wav', { base64Wav });
  },

  readAudioWavBase64(relPath: string): Promise<IpcEnvelope<string>> {
    if (!isTauriRuntime()) {
      const b64 = localStorage.getItem(`da_audio_${relPath}`) ?? '';
      return Promise.resolve({ ok: Boolean(b64), data: b64 });
    }
    return tauriInvoke<string>('cmd_audio_read_wav', { relPath });
  },

  transcribeAudio(relPath: string): Promise<IpcEnvelope<AudioTranscribeResultDto>> {
    if (!isTauriRuntime()) {
      return Promise.resolve({
        ok: true,
        data: {
          text: '',
          engine: 'none',
          message: '浏览器预览模式已保存录音，请在桌面端配置 Whisper.cpp 或云端 API 自动转写'
        }
      });
    }
    return tauriInvoke<AudioTranscribeResultDto>('cmd_audio_transcribe', { relPath });
  },

  getWhisperConfig(): Promise<IpcEnvelope<WhisperConfigDto>> {
    if (!isTauriRuntime()) {
      return Promise.resolve({
        ok: true,
        data: { cliPath: '', modelPath: '', apiModel: 'whisper-1' }
      });
    }
    return tauriInvoke<WhisperConfigDto>('cmd_whisper_config_get');
  },

  saveWhisperConfig(input: WhisperConfigDto): Promise<IpcEnvelope<WhisperConfigDto>> {
    if (!isTauriRuntime()) {
      return Promise.resolve({ ok: true, data: input });
    }
    return tauriInvoke<WhisperConfigDto>('cmd_whisper_config_save', { input });
  },

  probeEmbeddingCapabilities(): Promise<IpcEnvelope<EmbedProbeResultDto>> {
    if (!isTauriRuntime()) {
      return Promise.resolve({
        ok: true,
        data: {
          supported: false,
          providerName: '浏览器预览模式',
          protocol: 'offline',
          currentEmbedModel: '',
          availableModels: [],
          testedModel: '',
          dim: null,
          message: '浏览器预览模式无法发起跨域探测，请在桌面端使用真实供应商或本地 Ollama 检测。'
        }
      });
    }
    return tauriInvoke<EmbedProbeResultDto>('cmd_ai_probe_embeddings');
  },

  setActiveEmbedModel(embedModel: string): Promise<IpcEnvelope<AiProviderDto>> {
    if (!isTauriRuntime()) {
      const list = loadBrowserProviders().map(p => (p.isActive ? { ...p, embedModel } : p));
      saveBrowserProviders(list);
      const active = list.find(p => p.isActive) ?? list[0];
      return Promise.resolve({ ok: true, data: active });
    }
    return tauriInvoke<AiProviderDto>('cmd_ai_set_embed_model', { embedModel });
  },

  getRuntimeStatus(): Promise<IpcEnvelope<RuntimeStatusDto>> {
    if (!isTauriRuntime()) {
      return Promise.resolve({
        ok: true,
        data: {
          whisperCliReady: false,
          whisperModelReady: false,
          whisperReady: false,
          whisperCliPath: '',
          whisperModelPath: '',
          whisperModelName: '',
          whisperApiModel: 'whisper-1',
          whisperManagedBytes: 0,
          ollamaInstalled: false,
          ollamaBinaryPath: '',
          ollamaRunning: false,
          ollamaModels: [],
          aiMode: 'offline',
          activeProviderName: '',
          activeProviderProtocol: '',
          activeEmbedModel: ''
        }
      });
    }
    return tauriInvoke<RuntimeStatusDto>('cmd_runtime_get_status');
  },

  installWhisperRuntime(taskId: string, modelTier: 'base' | 'small'): Promise<IpcEnvelope<RuntimeStatusDto>> {
    return tauriInvoke<RuntimeStatusDto>('cmd_runtime_install_whisper', { taskId, modelTier });
  },

  uninstallWhisperRuntime(): Promise<IpcEnvelope<RuntimeStatusDto>> {
    return tauriInvoke<RuntimeStatusDto>('cmd_runtime_uninstall_whisper');
  },

  installOllamaRuntime(taskId: string): Promise<IpcEnvelope<RuntimeStatusDto>> {
    return tauriInvoke<RuntimeStatusDto>('cmd_runtime_install_ollama', { taskId });
  },

  startOllamaService(): Promise<IpcEnvelope<RuntimeStatusDto>> {
    return tauriInvoke<RuntimeStatusDto>('cmd_runtime_start_ollama');
  },

  pullOllamaModel(taskId: string, modelName: string): Promise<IpcEnvelope<RuntimeStatusDto>> {
    return tauriInvoke<RuntimeStatusDto>('cmd_runtime_pull_ollama_model', { taskId, modelName });
  },

  cancelRuntimeTask(taskId: string): Promise<IpcEnvelope<boolean>> {
    if (!isTauriRuntime()) {
      return Promise.resolve({ ok: true, data: false });
    }
    return tauriInvoke<boolean>('cmd_runtime_cancel_task', { taskId });
  }
};

const BROWSER_PROVIDERS_KEY = 'dream_atlas_providers_v1';
const BROWSER_AGENT_SESSIONS_KEY = 'dream_atlas_agent_sessions_v1';
const BROWSER_AGENT_MSGS_PREFIX = 'dream_atlas_agent_msgs_v1_';

function loadBrowserProviders(): AiProviderDto[] {
  try {
    const raw = localStorage.getItem(BROWSER_PROVIDERS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as AiProviderDto[];
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    }
  } catch {
    // ignore storage errors
  }
  const defaults: AiProviderDto[] = [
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
  saveBrowserProviders(defaults);
  return defaults;
}

function saveBrowserProviders(list: AiProviderDto[]) {
  try {
    localStorage.setItem(BROWSER_PROVIDERS_KEY, JSON.stringify(list));
  } catch {
    // ignore
  }
}

function loadBrowserAgentSessions(): AgentSessionDto[] {
  try {
    const raw = localStorage.getItem(BROWSER_AGENT_SESSIONS_KEY);
    if (raw) return JSON.parse(raw) as AgentSessionDto[];
  } catch {
    // ignore
  }
  return [];
}

function saveBrowserAgentSessions(list: AgentSessionDto[]) {
  try {
    localStorage.setItem(BROWSER_AGENT_SESSIONS_KEY, JSON.stringify(list));
  } catch {
    // ignore
  }
}

function loadBrowserAgentMessages(sessionId: string): AgentMessageDto[] {
  try {
    const raw = localStorage.getItem(BROWSER_AGENT_MSGS_PREFIX + sessionId);
    if (raw) return JSON.parse(raw) as AgentMessageDto[];
  } catch {
    // ignore
  }
  return [];
}

function saveBrowserAgentMessages(sessionId: string, list: AgentMessageDto[]) {
  try {
    localStorage.setItem(BROWSER_AGENT_MSGS_PREFIX + sessionId, JSON.stringify(list));
  } catch {
    // ignore
  }
}

const BROWSER_AGENT_SKILLS_KEY = 'dream_atlas_agent_skills_v1';

function loadBrowserAgentSkills(): AgentSkillDto[] {
  try {
    const raw = localStorage.getItem(BROWSER_AGENT_SKILLS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as AgentSkillDto[];
      const ids = new Set(parsed.map(s => s.id));
      const merged = [...parsed];
      for (const def of DEFAULT_BUILTIN_SKILLS) {
        if (!ids.has(def.id)) merged.push(def);
      }
      return merged.sort((a, b) => a.sortOrder - b.sortOrder);
    }
  } catch {
    // ignore
  }
  return DEFAULT_BUILTIN_SKILLS;
}

function saveBrowserAgentSkills(list: AgentSkillDto[]) {
  try {
    localStorage.setItem(BROWSER_AGENT_SKILLS_KEY, JSON.stringify(list));
  } catch {
    // ignore
  }
}
