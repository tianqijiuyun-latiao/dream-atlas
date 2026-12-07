import { extractDualLinks } from '../../core/dualLink';
import { desensitizeWithDiff } from '../../core/desensitize';
import { getActiveSensoryKeys, splitBatchPaste } from '../../core/importParser';
import {
  AiMode,
  AtlasNodePosDto,
  AudioTranscribeResultDto,
  BackupResultDto,
  BackupSnapshotInfoDto,
  DREAM_TYPES,
  DesensitizeRuleDto,
  DreamMediaDto,
  DreamRecordDto,
  DreamRelationDto,
  DreamSeriesDto,
  EntityDto,
  EntityMutationDto,
  EntityType,
  ImportSummaryDto,
  IpcEnvelope,
  RealityLogDto,
  SearchResultDto,
  SeriesBibleEntryDto,
  SeriesBibleUpsertInput,
  SimilarDreamDto,
  SquareCommentDto,
  SquarePostDto,
  ThemeId,
  VaultState,
  VaultStatusDto,
  WhisperConfigDto,
  getDreamDisplayTitle,
  getSensoryMeta
} from '../../types/domain';
import { createInitialVaultState } from '../seedData';
import {
  errEnvelope,
  invokeCommand,
  isTauriRuntime,
  loadVaultStateLocal,
  okEnvelope,
  okVoidEnvelope,
  readBrowserJson,
  saveVaultStateLocal,
  writeBrowserJson
} from './core';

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

/** Vault, dreams, entities, series/story bible, backup, import/export, audio, square, and media IPC bridge. */
export const vaultBridge = {
  bootstrapVault(): Promise<IpcEnvelope<VaultState>> {
    if (!isTauriRuntime()) {
      return okEnvelope(loadVaultStateLocal());
    }
    return invokeCommand<VaultState>('cmd_vault_bootstrap');
  },

  getVaultStatus(): Promise<IpcEnvelope<VaultStatusDto>> {
    if (!isTauriRuntime()) {
      const local = loadVaultStateLocal();
      return okEnvelope({
        dbPath: 'browser://localStorage',
        backupDir: '',
        dreamCount: local.dreams.length,
        entityCount: local.entities.length,
        watchDir: null,
        watching: false,
        hasPinLock: false,
        sqliteVecEnabled: false
      });
    }
    return invokeCommand<VaultStatusDto>('cmd_vault_status');
  },

  resetDemo(): Promise<IpcEnvelope<VaultState>> {
    if (!isTauriRuntime()) {
      const seed = createInitialVaultState();
      saveVaultStateLocal(seed);
      return okEnvelope(seed);
    }
    return invokeCommand<VaultState>('cmd_vault_reset_demo');
  },

  backupWalSnapshot(customDir?: string): Promise<IpcEnvelope<BackupResultDto>> {
    return invokeCommand<BackupResultDto>('cmd_vault_backup_snapshot', { customDir: customDir ?? null });
  },

  listBackups(): Promise<IpcEnvelope<BackupSnapshotInfoDto[]>> {
    if (!isTauriRuntime()) {
      return okEnvelope([]);
    }
    return invokeCommand<BackupSnapshotInfoDto[]>('cmd_vault_list_backups');
  },

  restoreBackupSnapshot(snapshotPath: string): Promise<IpcEnvelope<string>> {
    if (!isTauriRuntime()) {
      return errEnvelope('VALIDATION', '浏览器预览模式不支持恢复本地 .db 快照');
    }
    return invokeCommand<string>('cmd_vault_restore_backup', { snapshotPath });
  },

  exportToFile(filePath: string, mode: 'counselor' | 'markdown' | 'json'): Promise<IpcEnvelope<number>> {
    return invokeCommand<number>('cmd_vault_export_to_file', { filePath, mode });
  },

  updateSettings(params: {
    theme?: ThemeId;
    aiMode?: AiMode;
    heroCollapsed?: boolean;
    celebrationEnabled?: boolean;
  }): Promise<IpcEnvelope<void>> {
    if (!isTauriRuntime()) return okVoidEnvelope();
    return invokeCommand<void>('cmd_settings_update', params);
  },

  upsertRealityLog(log: RealityLogDto): Promise<IpcEnvelope<RealityLogDto>> {
    if (!isTauriRuntime()) return okEnvelope(log);
    return invokeCommand<RealityLogDto>('cmd_reality_log_upsert', { log });
  },

  markMilestoneCelebrated(milestoneDays: number): Promise<IpcEnvelope<number[]>> {
    if (!isTauriRuntime()) return okEnvelope([milestoneDays]);
    return invokeCommand<number[]>('cmd_streak_mark_celebrated', { milestoneDays });
  },

  upsertDream(
    dream: DreamRecordDto,
    syncInline: boolean
  ): Promise<IpcEnvelope<[DreamRecordDto, EntityDto[]]>> {
    return invokeCommand<[DreamRecordDto, EntityDto[]]>('cmd_dream_upsert', {
      dream,
      syncInline
    });
  },

  deleteDream(dreamId: string): Promise<IpcEnvelope<void>> {
    return invokeCommand<void>('cmd_dream_delete', { dreamId });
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
      return okEnvelope({
        dreams,
        entities,
        query,
        elapsedMs: Math.round(performance.now() - t0)
      });
    }
    return invokeCommand<SearchResultDto>('cmd_dream_search', { query });
  },

  linkManualEntity(
    dreamId: string,
    entityType: EntityType,
    name: string
  ): Promise<IpcEnvelope<EntityMutationDto>> {
    return invokeCommand<EntityMutationDto>('cmd_entity_link_manual', {
      dreamId,
      entityType,
      name
    });
  },

  unlinkEntity(dreamId: string, entityId: string): Promise<IpcEnvelope<void>> {
    return invokeCommand<void>('cmd_entity_unlink', { dreamId, entityId });
  },

  reviewAiCandidate(
    dreamId: string,
    name: string,
    entityType: EntityType,
    accept: boolean
  ): Promise<IpcEnvelope<[DreamRecordDto, EntityDto[]]>> {
    return invokeCommand<[DreamRecordDto, EntityDto[]]>('cmd_entity_ai_review', {
      dreamId,
      name,
      entityType,
      accept
    });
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
      return okEnvelope(nextEntities);
    }
    return invokeCommand<EntityDto[]>('cmd_entity_update', {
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
        return errEnvelope('ERR_NOT_FOUND', '实体不存在');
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
      return okEnvelope(nextVault);
    }
    return invokeCommand<VaultState>('cmd_entity_merge', { sourceId, targetId });
  },

  createSeries(dreamId: string, seriesName: string): Promise<IpcEnvelope<DreamSeriesDto>> {
    return invokeCommand<DreamSeriesDto>('cmd_series_create', { dreamId, seriesName });
  },

  addDesensitizeRule(
    findText: string,
    replaceText: string,
    isRegex = false
  ): Promise<IpcEnvelope<DesensitizeRuleDto>> {
    return invokeCommand<DesensitizeRuleDto>('cmd_desensitize_add', {
      findText,
      replaceText,
      isRegex
    });
  },

  removeDesensitizeRule(ruleId: string): Promise<IpcEnvelope<void>> {
    return invokeCommand<void>('cmd_desensitize_remove', { ruleId });
  },

  importBatchPaste(rawText: string): Promise<IpcEnvelope<ImportSummaryDto>> {
    return invokeCommand<ImportSummaryDto>('cmd_import_batch_paste', { rawText });
  },

  importFiles(paths: string[]): Promise<IpcEnvelope<ImportSummaryDto>> {
    return invokeCommand<ImportSummaryDto>('cmd_import_files', { paths });
  },

  setWatchDir(dir: string | null): Promise<IpcEnvelope<string | null>> {
    return invokeCommand<string | null>('cmd_inbox_set_watch_dir', { dir });
  },

  scanInboxNow(): Promise<IpcEnvelope<ImportSummaryDto>> {
    return invokeCommand<ImportSummaryDto>('cmd_inbox_scan_now');
  },

  publishToSquare(dreamId: string): Promise<IpcEnvelope<SquarePostDto>> {
    return invokeCommand<SquarePostDto>('cmd_square_publish', { dreamId });
  },

  likeSquarePost(postId: string): Promise<IpcEnvelope<number>> {
    return invokeCommand<number>('cmd_square_like', { postId });
  },

  commentSquarePost(postId: string, text: string): Promise<IpcEnvelope<SquareCommentDto>> {
    return invokeCommand<SquareCommentDto>('cmd_square_comment', { postId, text });
  },

  getAtlasLayout(): Promise<IpcEnvelope<AtlasNodePosDto[]>> {
    return invokeCommand<AtlasNodePosDto[]>('cmd_atlas_get_layout');
  },

  saveAtlasPositions(positions: AtlasNodePosDto[]): Promise<IpcEnvelope<void>> {
    if (!isTauriRuntime()) return okVoidEnvelope();
    return invokeCommand<void>('cmd_atlas_save_positions', { positions });
  },

  recomputeAtlasLayout(clearPins = false): Promise<IpcEnvelope<AtlasNodePosDto[]>> {
    return invokeCommand<AtlasNodePosDto[]>('cmd_atlas_recompute_layout', { clearPins });
  },

  setPinLock(pin: string | null): Promise<IpcEnvelope<boolean>> {
    return invokeCommand<boolean>('cmd_security_set_pin', { pin });
  },

  verifyPinLock(pin: string): Promise<IpcEnvelope<boolean>> {
    return invokeCommand<boolean>('cmd_security_verify_pin', { pin });
  },

  listDreamMedia(dreamId: string): Promise<IpcEnvelope<DreamMediaDto[]>> {
    if (!isTauriRuntime()) {
      return okEnvelope(readBrowserJson<DreamMediaDto[]>(`dream_atlas_media_${dreamId}`, []));
    }
    return invokeCommand<DreamMediaDto[]>('cmd_media_list', { dreamId });
  },

  generateDreamMedia(input: {
    dreamId: string;
    kind: 'cover' | 'storyboard';
    panelNo?: number | null;
    prompt: string;
    imageModel?: string;
  }): Promise<IpcEnvelope<DreamMediaDto>> {
    if (!isTauriRuntime()) {
      return errEnvelope('ERR_AI_DISABLED', '浏览器预览模式不支持调用本地视觉生图接口');
    }
    return invokeCommand<DreamMediaDto>('cmd_media_generate', {
      dreamId: input.dreamId,
      kind: input.kind,
      panelNo: input.panelNo ?? null,
      prompt: input.prompt,
      imageModel: input.imageModel ?? null
    });
  },

  readMediaDataUrl(relPath: string): Promise<IpcEnvelope<string>> {
    if (!isTauriRuntime()) {
      return okEnvelope('');
    }
    return invokeCommand<string>('cmd_media_read_data_url', { relPath });
  },

  deleteDreamMedia(mediaId: string): Promise<IpcEnvelope<void>> {
    if (!isTauriRuntime()) {
      return okVoidEnvelope();
    }
    return invokeCommand<void>('cmd_media_delete', { mediaId });
  },

  listSeriesBibleEntries(seriesId: string): Promise<IpcEnvelope<SeriesBibleEntryDto[]>> {
    if (!isTauriRuntime()) {
      return okEnvelope(readBrowserJson<SeriesBibleEntryDto[]>(`dream_atlas_bible_${seriesId}`, []));
    }
    return invokeCommand<SeriesBibleEntryDto[]>('cmd_series_bible_list', { seriesId });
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
      const key = `dream_atlas_bible_${input.seriesId}`;
      const list = readBrowserJson<SeriesBibleEntryDto[]>(key, []);
      const next = [entry, ...list.filter(x => x.id !== entry.id)];
      writeBrowserJson(key, next);
      return okEnvelope(entry);
    }
    return invokeCommand<SeriesBibleEntryDto>('cmd_series_bible_upsert', { input });
  },

  deleteSeriesBibleEntry(entryId: string, seriesId?: string): Promise<IpcEnvelope<void>> {
    if (!isTauriRuntime()) {
      if (seriesId) {
        const key = `dream_atlas_bible_${seriesId}`;
        const list = readBrowserJson<SeriesBibleEntryDto[]>(key, []);
        if (list.length > 0) {
          writeBrowserJson(
            key,
            list.filter(x => x.id !== entryId)
          );
        }
      }
      return okVoidEnvelope();
    }
    return invokeCommand<void>('cmd_series_bible_delete', { entryId });
  },

  exportSeriesEpub(seriesId: string, filePath: string): Promise<IpcEnvelope<number>> {
    if (!isTauriRuntime()) {
      return errEnvelope('VALIDATION', '请在桌面端导出 .epub 电子书文件');
    }
    return invokeCommand<number>('cmd_series_export_epub', { seriesId, filePath });
  },

  exportSeriesBookHtml(seriesId: string, filePath: string): Promise<IpcEnvelope<number>> {
    if (!isTauriRuntime()) {
      return errEnvelope('VALIDATION', '请在桌面端导出打印版设定集 HTML');
    }
    return invokeCommand<number>('cmd_series_export_book_html', { seriesId, filePath });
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
      return okEnvelope(next);
    }
    return invokeCommand<DreamRelationDto[]>('cmd_dream_relation_add', {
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
      return okEnvelope(next);
    }
    return invokeCommand<DreamRelationDto[]>('cmd_dream_relation_delete', { relationId });
  },

  findSimilarDreamsHybrid(dreamId: string): Promise<IpcEnvelope<SimilarDreamDto[]>> {
    if (!isTauriRuntime()) {
      return okEnvelope([]);
    }
    return invokeCommand<SimilarDreamDto[]>('cmd_dream_similar', { dreamId });
  },

  saveAudioWav(base64Wav: string): Promise<IpcEnvelope<string>> {
    if (!isTauriRuntime()) {
      const id = `audio/browser_${Date.now()}.wav`;
      try {
        localStorage.setItem(`da_audio_${id}`, base64Wav);
      } catch {
        // ignore quota errors
      }
      return okEnvelope(id);
    }
    return invokeCommand<string>('cmd_audio_save_wav', { base64Wav });
  },

  readAudioWavBase64(relPath: string): Promise<IpcEnvelope<string>> {
    if (!isTauriRuntime()) {
      const b64 = localStorage.getItem(`da_audio_${relPath}`) ?? '';
      return Promise.resolve({ ok: Boolean(b64), data: b64 });
    }
    return invokeCommand<string>('cmd_audio_read_wav', { relPath });
  },

  transcribeAudio(relPath: string): Promise<IpcEnvelope<AudioTranscribeResultDto>> {
    if (!isTauriRuntime()) {
      return okEnvelope({
        text: '',
        engine: 'none',
        message: '浏览器预览模式已保存录音，请在桌面端配置 Whisper.cpp 或云端 API 自动转写'
      });
    }
    return invokeCommand<AudioTranscribeResultDto>('cmd_audio_transcribe', { relPath });
  },

  getWhisperConfig(): Promise<IpcEnvelope<WhisperConfigDto>> {
    if (!isTauriRuntime()) {
      return okEnvelope({ cliPath: '', modelPath: '', apiModel: 'whisper-1' });
    }
    return invokeCommand<WhisperConfigDto>('cmd_whisper_config_get');
  },

  saveWhisperConfig(input: WhisperConfigDto): Promise<IpcEnvelope<WhisperConfigDto>> {
    if (!isTauriRuntime()) {
      return okEnvelope(input);
    }
    return invokeCommand<WhisperConfigDto>('cmd_whisper_config_save', { input });
  }
};
