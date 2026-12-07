import { DEFAULT_BUILTIN_SKILLS } from '../../core/skillMarkdown';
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
  DreamRecordDto,
  EmbedProbeResultDto,
  EntityDto,
  IpcEnvelope,
  ProbeModelsInput,
  ProviderModelItemDto,
  ProviderTestResultDto,
  RuntimeStatusDto,
  StoryBranchInput,
  StoryBranchResultDto,
  StoryboardResultDto,
  VectorIndexStatusDto,
  getDreamDisplayTitle
} from '../../types/domain';
import {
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
  saveBrowserAgentMessages,
  saveBrowserAgentSessions,
  saveBrowserAgentSkills,
  saveBrowserProviders
} from './core';

/** AI configuration, providers, extraction/chat/story/storyboard, vector index, runtime, and Agent/Skill IPC bridge. */
export const aiBridge = {
  getAiConfig(): Promise<IpcEnvelope<AiConfigDto>> {
    if (!isTauriRuntime()) {
      return okEnvelope({
        mode: 'offline',
        cloudBaseUrl: 'https://api.openai.com/v1',
        cloudModel: 'gpt-4o-mini',
        hasCloudApiKey: false,
        localOllamaUrl: 'http://127.0.0.1:11434',
        localModel: 'qwen2.5:7b',
        localEmbedModel: 'nomic-embed-text'
      });
    }
    return invokeCommand<AiConfigDto>('cmd_ai_get_config');
  },

  saveAiConfig(input: AiSaveConfigInput): Promise<IpcEnvelope<AiConfigDto>> {
    return invokeCommand<AiConfigDto>('cmd_ai_save_config', { input });
  },

  testAiConnection(): Promise<IpcEnvelope<string>> {
    return invokeCommand<string>('cmd_ai_test_connection');
  },

  extractAiEntities(
    aiMode: AiMode,
    dream: DreamRecordDto
  ): Promise<IpcEnvelope<[AiCandidateDto[], EntityDto[]]>> {
    if (!isTauriRuntime()) {
      if (aiMode === 'offline') {
        return errEnvelope(
          'ERR_AI_DISABLED',
          '当前处于「本地离线模式」，请在设置中开启云端 API 或本地 Ollama 后使用 AI 提取',
          true,
          'switch_local_ai'
        );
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
      return okEnvelope([candidates, []]);
    }
    return invokeCommand<[AiCandidateDto[], EntityDto[]]>('cmd_ai_extract_entities', {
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
        return errEnvelope(
          'ERR_AI_DISABLED',
          '当前处于离线模式，无法发起 AI 对话',
          true,
          'switch_local_ai'
        );
      }
      const replyMap: Record<AiPerspective, string> = {
        psychology: `收到你的补充。从「${userMessage.slice(0, 18)}…」可以看出，梦里的感官细节不是随机噪音，而是你近期情绪张力的具象锚点。建议在「现实锚点」中记下今天白天的关键事件。`,
        continuity: '将这条线索放入历史梦库比对，它很像同一套潜意识世界观的连续延伸，建议在左侧「所属连续梦剧集」中关联起来。',
        folklore: `从意象学来看这代表边界的跨越；结合你高达 ${dream.lucidityScore}/5 的自由意志，你在梦中拥有很强的主动掌控感。`
      };
      const now = new Date().toISOString();
      return okEnvelope([
        ...dream.aiChat,
        { role: 'user', text: userMessage, perspective, ts: now },
        { role: 'ai', text: replyMap[perspective], perspective, ts: now }
      ]);
    }
    return invokeCommand<AiChatMessage[]>('cmd_ai_interpret_reply', {
      dreamId: dream.id,
      perspective,
      userMessage
    });
  },

  listProviders(): Promise<IpcEnvelope<AiProviderDto[]>> {
    if (!isTauriRuntime()) {
      return okEnvelope(loadBrowserProviders());
    }
    return invokeCommand<AiProviderDto[]>('cmd_ai_list_providers');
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
      return okEnvelope(next);
    }
    return invokeCommand<AiProviderDto[]>('cmd_ai_upsert_provider', { input });
  },

  deleteProvider(providerId: string): Promise<IpcEnvelope<AiProviderDto[]>> {
    if (!isTauriRuntime()) {
      const next = loadBrowserProviders().filter(p => p.id !== providerId);
      if (next.length > 0 && !next.some(p => p.isActive)) {
        next[0] = { ...next[0], isActive: true };
      }
      saveBrowserProviders(next);
      return okEnvelope(next);
    }
    return invokeCommand<AiProviderDto[]>('cmd_ai_delete_provider', { providerId });
  },

  activateProvider(providerId: string): Promise<IpcEnvelope<AiProviderDto[]>> {
    if (!isTauriRuntime()) {
      const next = loadBrowserProviders().map(p => ({ ...p, isActive: p.id === providerId }));
      saveBrowserProviders(next);
      return okEnvelope(next);
    }
    return invokeCommand<AiProviderDto[]>('cmd_ai_activate_provider', { providerId });
  },

  testProvider(providerId: string): Promise<IpcEnvelope<ProviderTestResultDto>> {
    if (!isTauriRuntime()) {
      const list = loadBrowserProviders();
      const target = list.find(p => p.id === providerId);
      if (!target) {
        return errEnvelope('ERR_NOT_FOUND', '未找到供应商配置');
      }
      const next = list.map(p =>
        p.id === providerId ? { ...p, lastLatencyMs: 42, lastTestOk: true } : p
      );
      saveBrowserProviders(next);
      const preset = AI_VENDOR_PRESETS.find(v => v.preset === target.vendorPreset);
      return okEnvelope({
        providerId,
        ok: true,
        latencyMs: 42,
        message: `浏览器预览模式模拟连接成功（${target.name} · ${target.model}）`,
        models: preset?.suggestedModels ?? [target.model]
      });
    }
    return invokeCommand<ProviderTestResultDto>('cmd_ai_test_provider', { providerId });
  },

  fetchProviderModels(providerId: string): Promise<IpcEnvelope<string[]>> {
    if (!isTauriRuntime()) {
      const target = loadBrowserProviders().find(p => p.id === providerId);
      const preset = AI_VENDOR_PRESETS.find(v => v.preset === target?.vendorPreset);
      return okEnvelope(preset?.suggestedModels ?? (target ? [target.model] : []));
    }
    return invokeCommand<string[]>('cmd_ai_fetch_models', { providerId });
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
      return okEnvelope(
        list.map(id => ({
          id,
          ownedBy: input.protocol === 'ollama' ? 'ollama' : preset?.preset ?? input.protocol,
          contextWindow: input.protocol === 'ollama' ? null : 128000,
          tags: id.toLowerCase().includes('reasoner') || id.toLowerCase().includes('o3') ? ['推理'] : ['图片']
        }))
      );
    }
    return invokeCommand<ProviderModelItemDto[]>('cmd_ai_probe_models', { input });
  },

  listAgentSessions(): Promise<IpcEnvelope<AgentSessionDto[]>> {
    if (!isTauriRuntime()) {
      return okEnvelope(loadBrowserAgentSessions());
    }
    return invokeCommand<AgentSessionDto[]>('cmd_agent_list_sessions');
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
      return okEnvelope(session);
    }
    return invokeCommand<AgentSessionDto>('cmd_agent_create_session', {
      title,
      skillMode,
      linkedDreamId: linkedDreamId ?? null
    });
  },

  deleteAgentSession(sessionId: string): Promise<IpcEnvelope<void>> {
    if (!isTauriRuntime()) {
      saveBrowserAgentSessions(loadBrowserAgentSessions().filter(s => s.id !== sessionId));
      saveBrowserAgentMessages(sessionId, []);
      return okEnvelope(undefined);
    }
    return invokeCommand<void>('cmd_agent_delete_session', { sessionId });
  },

  getAgentMessages(sessionId: string): Promise<IpcEnvelope<AgentMessageDto[]>> {
    if (!isTauriRuntime()) {
      return okEnvelope(loadBrowserAgentMessages(sessionId));
    }
    return invokeCommand<AgentMessageDto[]>('cmd_agent_get_messages', { sessionId });
  },

  sendAgentMessage(
    aiMode: AiMode,
    input: AgentSendInput
  ): Promise<IpcEnvelope<AgentReplyDto>> {
    if (!isTauriRuntime()) {
      if (aiMode === 'offline') {
        return errEnvelope(
          'ERR_AI_DISABLED',
          '当前处于离线模式，Agent 已严格断网静默',
          true,
          'switch_local_ai'
        );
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
      const cited = (matched.length > 0 ? matched : fallbackNonEmpty.slice(0, 2)).map(d => ({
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
      return okEnvelope({
        session: updatedSession,
        userMessage: userMsg,
        assistantMessage: assistantMsg
      });
    }
    return invokeCommand<AgentReplyDto>('cmd_agent_send_message', { input });
  },

  sendAgentMessageStream(
    aiMode: AiMode,
    input: AgentSendInput
  ): Promise<IpcEnvelope<AgentReplyDto>> {
    if (!isTauriRuntime()) {
      return aiBridge.sendAgentMessage(aiMode, input);
    }
    return invokeCommand<AgentReplyDto>('cmd_agent_send_message_stream', { input });
  },

  cancelAgentStream(streamId: string): Promise<IpcEnvelope<boolean>> {
    if (!isTauriRuntime()) {
      return okEnvelope(false);
    }
    return invokeCommand<boolean>('cmd_agent_cancel_stream', { streamId });
  },

  listAgentSkills(): Promise<IpcEnvelope<AgentSkillDto[]>> {
    if (!isTauriRuntime()) {
      return okEnvelope(loadBrowserAgentSkills());
    }
    return invokeCommand<AgentSkillDto[]>('cmd_agent_list_skills');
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
        return okEnvelope(updated);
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
      return okEnvelope(created);
    }
    return invokeCommand<AgentSkillDto>('cmd_agent_upsert_skill', { input });
  },

  deleteAgentSkill(skillId: string): Promise<IpcEnvelope<void>> {
    if (!isTauriRuntime()) {
      const next = loadBrowserAgentSkills().filter(s => s.id !== skillId || s.isBuiltin);
      saveBrowserAgentSkills(next);
      return okVoidEnvelope();
    }
    return invokeCommand<void>('cmd_agent_delete_skill', { skillId });
  },

  resetAgentSkill(skillId: string): Promise<IpcEnvelope<AgentSkillDto>> {
    if (!isTauriRuntime()) {
      const def = DEFAULT_BUILTIN_SKILLS.find(s => s.id === skillId);
      if (!def) {
        return errEnvelope('VALIDATION', '仅内置技能支持恢复默认');
      }
      const list = loadBrowserAgentSkills().map(s => (s.id === skillId ? { ...def } : s));
      saveBrowserAgentSkills(list);
      return okEnvelope(def);
    }
    return invokeCommand<AgentSkillDto>('cmd_agent_reset_skill', { skillId });
  },

  fetchSkillMarkdownUrl(url: string): Promise<IpcEnvelope<string>> {
    if (!isTauriRuntime()) {
      return errEnvelope('VALIDATION', '浏览器预览模式受 CORS 限制，请在桌面端使用 GitHub 链接直导。');
    }
    return invokeCommand<string>('cmd_agent_fetch_skill_url', { url });
  },

  generateStoryBranch(input: StoryBranchInput): Promise<IpcEnvelope<StoryBranchResultDto>> {
    return invokeCommand<StoryBranchResultDto>('cmd_ai_story_branch', { input });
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
      const md =
        `# 《${title}》分镜脚本\n\n` +
        panels
          .map(p => `### 第 ${p.panelNo} 镜 · [${p.shot}]\n- 画面：${p.visualPrompt}\n- 旁白：${p.narration}`)
          .join('\n\n');
      return okEnvelope({ title, source: 'offline_template', panels, markdown: md });
    }
    return invokeCommand<StoryboardResultDto>('cmd_ai_generate_storyboard', { dreamId });
  },

  rebuildEmbeddings(): Promise<IpcEnvelope<VectorIndexStatusDto>> {
    return invokeCommand<VectorIndexStatusDto>('cmd_ai_rebuild_embeddings');
  },

  getVectorStatus(): Promise<IpcEnvelope<VectorIndexStatusDto>> {
    if (!isTauriRuntime()) {
      const vault = loadVaultStateLocal();
      return okEnvelope({
        totalDreams: vault.dreams.length,
        indexedCount: 0,
        modelName: '',
        sqliteVecEnabled: false
      });
    }
    return invokeCommand<VectorIndexStatusDto>('cmd_ai_vector_status');
  },

  probeEmbeddingCapabilities(): Promise<IpcEnvelope<EmbedProbeResultDto>> {
    if (!isTauriRuntime()) {
      return okEnvelope({
        supported: false,
        providerName: '浏览器预览模式',
        protocol: 'offline',
        currentEmbedModel: '',
        availableModels: [],
        testedModel: '',
        dim: null,
        message: '浏览器预览模式无法发起跨域探测，请在桌面端使用真实供应商或本地 Ollama 检测。'
      });
    }
    return invokeCommand<EmbedProbeResultDto>('cmd_ai_probe_embeddings');
  },

  setActiveEmbedModel(embedModel: string): Promise<IpcEnvelope<AiProviderDto>> {
    if (!isTauriRuntime()) {
      const list = loadBrowserProviders().map(p => (p.isActive ? { ...p, embedModel } : p));
      saveBrowserProviders(list);
      const active = list.find(p => p.isActive) ?? list[0];
      return okEnvelope(active);
    }
    return invokeCommand<AiProviderDto>('cmd_ai_set_embed_model', { embedModel });
  },

  getRuntimeStatus(): Promise<IpcEnvelope<RuntimeStatusDto>> {
    if (!isTauriRuntime()) {
      return okEnvelope({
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
      });
    }
    return invokeCommand<RuntimeStatusDto>('cmd_runtime_get_status');
  },

  installWhisperRuntime(taskId: string, modelTier: 'base' | 'small'): Promise<IpcEnvelope<RuntimeStatusDto>> {
    return invokeCommand<RuntimeStatusDto>('cmd_runtime_install_whisper', { taskId, modelTier });
  },

  uninstallWhisperRuntime(): Promise<IpcEnvelope<RuntimeStatusDto>> {
    return invokeCommand<RuntimeStatusDto>('cmd_runtime_uninstall_whisper');
  },

  installOllamaRuntime(taskId: string): Promise<IpcEnvelope<RuntimeStatusDto>> {
    return invokeCommand<RuntimeStatusDto>('cmd_runtime_install_ollama', { taskId });
  },

  startOllamaService(): Promise<IpcEnvelope<RuntimeStatusDto>> {
    return invokeCommand<RuntimeStatusDto>('cmd_runtime_start_ollama');
  },

  pullOllamaModel(taskId: string, modelName: string): Promise<IpcEnvelope<RuntimeStatusDto>> {
    return invokeCommand<RuntimeStatusDto>('cmd_runtime_pull_ollama_model', { taskId, modelName });
  },

  cancelRuntimeTask(taskId: string): Promise<IpcEnvelope<boolean>> {
    if (!isTauriRuntime()) {
      return okEnvelope(false);
    }
    return invokeCommand<boolean>('cmd_runtime_cancel_task', { taskId });
  }
};
