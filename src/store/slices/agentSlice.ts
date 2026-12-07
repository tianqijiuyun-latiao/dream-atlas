import { DEFAULT_BUILTIN_SKILLS } from '../../core/skillMarkdown';
import { bridge, isTauriRuntime, saveVaultStateLocal } from '../../services/bridge';
import { AiMode } from '../../types/domain';
import { AgentSlice, AppSliceCreator } from './types';

export const createAgentSlice: AppSliceCreator<AgentSlice> = (set, get) => ({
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
  }
});
