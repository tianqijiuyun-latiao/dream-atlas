import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { listen } from '@tauri-apps/api/event';
import { DEFAULT_BUILTIN_SKILLS } from '../core/skillMarkdown';
import { AgentSkillDto, AgentSkillMode, getDreamDisplayTitle } from '../types/domain';
import { isTauriRuntime } from '../services/bridge';
import { useVaultStore } from '../store/useVaultStore';
import { MarkdownView } from './MarkdownView';
import { SkillDrawer } from './SkillDrawer';

interface AgentViewProps {
  onOpenDream: (dreamId: string) => void;
  onOpenSettings: () => void;
}

export const AgentView: React.FC<AgentViewProps> = ({ onOpenDream, onOpenSettings }) => {
  const {
    vault,
    providers,
    agentSkills,
    agentSessions,
    activeSessionId,
    agentMessages,
    agentBusy,
    agentStreamingText,
    agentStreamId,
    agentPendingUserMessage,
    agentStreamingSessionId
  } = useVaultStore(
    useShallow(s => ({
      vault: s.vault,
      providers: s.providers,
      agentSkills: s.agentSkills,
      agentSessions: s.agentSessions,
      activeSessionId: s.activeAgentSessionId,
      agentMessages: s.agentMessages,
      agentBusy: s.agentBusy,
      agentStreamingText: s.agentStreamingText,
      agentStreamId: s.agentStreamId,
      agentPendingUserMessage: s.agentPendingUserMessage,
      agentStreamingSessionId: s.agentStreamingSessionId
    }))
  );
  const {
    toast,
    loadAgentSkills,
    upsertAgentSkill,
    deleteAgentSkill,
    resetAgentSkill,
    loadAgentSessions,
    createAgentSession,
    selectAgentSession,
    deleteAgentSession,
    sendAgentMessage,
    appendAgentStreamDelta,
    cancelAgentStream,
    applyAgentAction,
    activateProvider,
    upsertProvider,
    switchToLocalOllama,
    addManualEntity
  } = useVaultStore.getState();

  const activeSession = useMemo(
    () => agentSessions.find(s => s.id === activeSessionId) ?? null,
    [agentSessions, activeSessionId]
  );

  const skillsList = agentSkills.length > 0 ? agentSkills : DEFAULT_BUILTIN_SKILLS;
  const [skillMode, setSkillMode] = useState<AgentSkillMode>('detective');
  const [skillDrawerOpen, setSkillDrawerOpen] = useState(false);
  const [editingSkill, setEditingSkill] = useState<AgentSkillDto | null>(null);
  const [linkedDreamIds, setLinkedDreamIds] = useState<string[]>([]);
  const [ctxPickerOpen, setCtxPickerOpen] = useState(false);
  const [ctxSearch, setCtxSearch] = useState('');
  const [showJumpLatest, setShowJumpLatest] = useState(false);
  const [draft, setDraft] = useState('');
  const [errorBanner, setErrorBanner] = useState<{ code?: string; message: string } | null>(null);
  const [lastFailedPrompt, setLastFailedPrompt] = useState<string | null>(null);
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);
  const [expandedTraces, setExpandedTraces] = useState<Record<string, boolean>>({});
  const [confirmedSuggestions, setConfirmedSuggestions] = useState<Record<string, boolean>>({});
  const [confirmedActions, setConfirmedActions] = useState<Record<string, boolean>>({});
  const [sessionsCollapsed, setSessionsCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem('dream-atlas-agent-sessions-collapsed') === '1';
    } catch {
      return false;
    }
  });
  const [composerInputHeight, setComposerInputHeight] = useState<number | null>(() => {
    try {
      const saved = Number(localStorage.getItem('dream-atlas-agent-composer-height'));
      return Number.isFinite(saved) && saved >= 50 && saved <= 440 ? saved : null;
    } catch {
      return null;
    }
  });
  const [resizingComposer, setResizingComposer] = useState(false);
  const messagesScrollRef = useRef<HTMLDivElement | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const ctxPickerRef = useRef<HTMLDivElement | null>(null);
  const autoFollowRef = useRef(true);
  const pendingDeltaRef = useRef<{ streamId: string; text: string } | null>(null);
  const flushTimerRef = useRef<number | null>(null);

  const toggleSessionsPane = () => {
    setSessionsCollapsed(prev => {
      const next = !prev;
      try {
        localStorage.setItem('dream-atlas-agent-sessions-collapsed', next ? '1' : '0');
      } catch {
        // ignore
      }
      return next;
    });
  };

  const resetComposerHeight = () => {
    setComposerInputHeight(null);
    try {
      localStorage.removeItem('dream-atlas-agent-composer-height');
    } catch {
      // ignore
    }
  };

  const startComposerResize = (e: React.MouseEvent<HTMLDivElement>) => {
    e.preventDefault();
    const startY = e.clientY;
    const startHeight =
      textareaRef.current?.getBoundingClientRect().height ?? composerInputHeight ?? 52;
    let latestHeight = Math.round(startHeight);
    setResizingComposer(true);
    document.body.style.cursor = 'ns-resize';
    document.body.style.userSelect = 'none';

    const onMouseMove = (ev: MouseEvent) => {
      const maxH = Math.max(200, Math.min(440, Math.round(window.innerHeight * 0.48)));
      const deltaY = startY - ev.clientY;
      latestHeight = Math.max(50, Math.min(maxH, Math.round(startHeight + deltaY)));
      setComposerInputHeight(latestHeight);
    };

    const onMouseUp = () => {
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      setResizingComposer(false);
      try {
        localStorage.setItem('dream-atlas-agent-composer-height', String(latestHeight));
      } catch {
        // ignore
      }
    };

    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
  };

  useEffect(() => {
    if (!isTauriRuntime()) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;

    const flushPendingDeltas = () => {
      flushTimerRef.current = null;
      const pending = pendingDeltaRef.current;
      if (!pending || !pending.text) return;
      pendingDeltaRef.current = null;
      appendAgentStreamDelta(pending.streamId, pending.text);
    };

    void listen<{ streamId: string; sessionId: string; delta: string }>(
      'agent://stream-chunk',
      ev => {
        if (disposed || !ev.payload.delta) return;
        const { streamId, delta } = ev.payload;
        if (pendingDeltaRef.current && pendingDeltaRef.current.streamId === streamId) {
          pendingDeltaRef.current.text += delta;
        } else {
          if (pendingDeltaRef.current) {
            appendAgentStreamDelta(pendingDeltaRef.current.streamId, pendingDeltaRef.current.text);
          }
          pendingDeltaRef.current = { streamId, text: delta };
        }
        if (flushTimerRef.current === null) {
          flushTimerRef.current = window.setTimeout(flushPendingDeltas, 45);
        }
      }
    ).then(fn => {
      if (disposed) fn();
      else unlisten = fn;
    });
    return () => {
      disposed = true;
      if (flushTimerRef.current !== null) {
        window.clearTimeout(flushTimerRef.current);
        flushTimerRef.current = null;
      }
      pendingDeltaRef.current = null;
      unlisten?.();
    };
  }, [appendAgentStreamDelta]);

  useEffect(() => {
    if (!agentBusy) {
      if (flushTimerRef.current !== null) {
        window.clearTimeout(flushTimerRef.current);
        flushTimerRef.current = null;
      }
      pendingDeltaRef.current = null;
    }
  }, [agentBusy]);

  useEffect(() => {
    if (!ctxPickerOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (ctxPickerRef.current && !ctxPickerRef.current.contains(e.target as Node)) {
        setCtxPickerOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setCtxPickerOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [ctxPickerOpen]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    if (composerInputHeight !== null) {
      el.style.height = `${composerInputHeight}px`;
      return;
    }
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`;
  }, [draft, composerInputHeight]);

  useEffect(() => {
    void loadAgentSkills();
    void loadAgentSessions();
  }, [loadAgentSkills, loadAgentSessions]);

  useEffect(() => {
    if (activeSession) {
      setSkillMode(activeSession.skillMode);
      setLinkedDreamIds(activeSession.linkedDreamId ? [activeSession.linkedDreamId] : []);
      autoFollowRef.current = true;
      setShowJumpLatest(false);
    }
  }, [activeSession]);

  // 自动清除已被删除的梦境 ID
  useEffect(() => {
    const validIds = new Set(vault.dreams.map(d => d.id));
    setLinkedDreamIds(prev => {
      const next = prev.filter(id => validIds.has(id));
      return next.length === prev.length ? prev : next;
    });
  }, [vault.dreams]);

  useEffect(() => {
    if (autoFollowRef.current) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [agentMessages.length]);

  useEffect(() => {
    const el = messagesScrollRef.current;
    if (!el || !agentBusy || !autoFollowRef.current) return;
    el.scrollTop = el.scrollHeight;
  }, [agentBusy, agentStreamingText]);

  const dreamMap = useMemo(() => new Map(vault.dreams.map(d => [d.id, d])), [vault.dreams]);
  const nonEmptyDreamCount = useMemo(
    () => vault.dreams.filter(d => d.rawContent.trim().length > 0).length,
    [vault.dreams]
  );
  const filteredDreams = useMemo(() => {
    const q = ctxSearch.trim().toLowerCase();
    if (!q) return vault.dreams;
    return vault.dreams.filter(d => {
      const title = getDreamDisplayTitle(d).text.toLowerCase();
      const dateStr = (d.dreamDate || d.fuzzyEra || '').toLowerCase();
      return title.includes(q) || dateStr.includes(q) || d.rawContent.toLowerCase().includes(q);
    });
  }, [vault.dreams, ctxSearch]);

  const activeProvider = useMemo(
    () => providers.find(p => p.isActive) ?? providers[0] ?? null,
    [providers]
  );
  const currentSkill =
    skillsList.find(s => s.id === skillMode || s.slug === skillMode) ?? skillsList[0];

  const openSkillEditor = (sk: AgentSkillDto | null) => {
    setEditingSkill(sk);
    setSkillDrawerOpen(true);
  };

  const toggleFocusedDream = (dreamId: string) => {
    setLinkedDreamIds(prev =>
      prev.includes(dreamId) ? prev.filter(id => id !== dreamId) : [...prev, dreamId]
    );
  };

  const jumpToLatest = () => {
    const el = messagesScrollRef.current;
    autoFollowRef.current = true;
    setShowJumpLatest(false);
    if (el) {
      el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
    }
  };

  const handleMessagesScroll = () => {
    const el = messagesScrollRef.current;
    if (!el) return;
    const distToBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    if (distToBottom > 28) {
      autoFollowRef.current = false;
      setShowJumpLatest(true);
    } else if (distToBottom <= 18) {
      autoFollowRef.current = true;
      setShowJumpLatest(false);
    }
  };

  const handleSend = async (customText?: string) => {
    const text = (customText ?? draft).trim();
    if (!text || agentBusy) return;
    autoFollowRef.current = true;
    setShowJumpLatest(false);
    setCtxPickerOpen(false);
    setErrorBanner(null);
    setLastFailedPrompt(null);
    if (!customText) setDraft('');
    const result = await sendAgentMessage(
      text,
      skillMode,
      linkedDreamIds[0] ?? null,
      linkedDreamIds
    );
    if (result.errorMessage) {
      setErrorBanner({ code: result.errorCode, message: result.errorMessage });
      setLastFailedPrompt(text);
      if (!customText) setDraft(text);
    }
  };

  const handleCopyMessage = async (msgId: string, content: string) => {
    try {
      await navigator.clipboard.writeText(content);
      setCopiedMsgId(msgId);
      toast('已复制回复内容');
      window.setTimeout(() => {
        setCopiedMsgId(cur => (cur === msgId ? null : cur));
      }, 1500);
    } catch {
      toast('复制失败，请手动选中复制');
    }
  };

  return (
    <div className="agent-layout">
      {/* 顶部栏：CC-Switch 快速热切换 + 模式状态 */}
      <div className="agent-topbar">
        <div className="agent-topbar-left">
          <span className="agent-orb">✦</span>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <strong style={{ fontSize: 16 }}>星梦 Agent 助手</strong>
              <span
                className="mini-tag"
                style={{
                  color:
                    vault.aiMode === 'offline'
                      ? 'var(--accent-teal)'
                      : 'var(--accent-primary)'
                }}
              >
                {vault.aiMode === 'offline'
                  ? '🔒 离线静默（零外传）'
                  : vault.aiMode === 'local'
                    ? '🖥️ 本地 Ollama 运行中'
                    : `☁️ ${activeProvider?.name ?? '云端 API'}`}
              </span>
            </div>
            <div className="muted" style={{ fontSize: 12 }}>
              支持精准聚焦单场或多场梦境，或全库智能检索，按需陪你解梦与探索
            </div>
          </div>
        </div>

        <div className="agent-topbar-right">
          <div className="agent-provider-switch">
            <span className="muted" style={{ fontSize: 12 }}>模型切换：</span>
            <select
              className="insp-select agent-topbar-select"
              value={activeProvider?.id ?? ''}
              aria-label="切换 AI 供应商"
              onChange={e => {
                if (e.target.value) {
                  setErrorBanner(null);
                  setLastFailedPrompt(null);
                  void activateProvider(e.target.value, true);
                }
              }}
            >
              {providers.map(p => (
                <option key={p.id} value={p.id}>
                  {p.name} · {p.model}
                  {p.protocol === 'ollama' ? ' [本地]' : p.hasApiKey ? ' [已配置Key]' : ' [需填Key]'}
                </option>
              ))}
            </select>
            {activeProvider && activeProvider.selectedModels.length > 1 && (
              <select
                className="insp-select agent-topbar-select"
                style={{ maxWidth: 195 }}
                value={activeProvider.model}
                aria-label="切换当前供应商下的常用模型"
                onChange={e => {
                  const chosenModel = e.target.value;
                  if (!chosenModel || chosenModel === activeProvider.model) return;
                  setErrorBanner(null);
                  setLastFailedPrompt(null);
                  void upsertProvider({
                    id: activeProvider.id,
                    name: activeProvider.name,
                    vendorPreset: activeProvider.vendorPreset,
                    protocol: activeProvider.protocol,
                    baseUrl: activeProvider.baseUrl,
                    model: chosenModel,
                    embedModel: activeProvider.embedModel,
                    selectedModels: activeProvider.selectedModels,
                    activate: true
                  });
                }}
              >
                {activeProvider.selectedModels.map(m => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            )}
          </div>
          <button type="button" className="btn btn-sm" onClick={onOpenSettings}>
            ⚙ 管理供应商
          </button>
        </div>
      </div>

      {/* 主双栏区域 */}
      <div className={`agent-body ${sessionsCollapsed ? 'sessions-collapsed' : ''}`}>
        {/* 左侧会话列表 */}
        <aside className="agent-sessions-pane" aria-hidden={sessionsCollapsed}>
          <button
            type="button"
            className="btn btn-primary"
            style={{ width: '100%' }}
            onClick={() => {
              setErrorBanner(null);
              setLastFailedPrompt(null);
              void createAgentSession('新星梦对话', skillMode, linkedDreamIds[0] ?? null);
            }}
          >
            + 新建星梦对话
          </button>

          <div className="agent-sessions-list">
            {agentSessions.length === 0 ? (
              <div className="muted" style={{ fontSize: 12, padding: '16px 8px', textAlign: 'center' }}>
                暂无历史对话，发送首条提问将自动创建持久档案。
              </div>
            ) : (
              agentSessions.map(s => {
                const isActive = s.id === activeSessionId;
                const sMeta = skillsList.find(m => m.id === s.skillMode || m.slug === s.skillMode);
                return (
                  <div
                    key={s.id}
                    className={`agent-session-item ${isActive ? 'active' : ''}`}
                    onClick={() => {
                      setErrorBanner(null);
                      setLastFailedPrompt(null);
                      void selectAgentSession(s.id);
                    }}
                  >
                    <div className="agent-session-title">
                      <span>{sMeta?.icon ?? '✦'}</span>
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {s.title}
                      </span>
                    </div>
                    <div className="agent-session-meta">
                      <span>{sMeta?.name ?? '对话'}</span>
                      <button
                        type="button"
                        className="agent-session-del"
                        title="删除此会话"
                        onClick={e => {
                          e.stopPropagation();
                          void deleteAgentSession(s.id);
                        }}
                      >
                        ✕
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </aside>

        {/* 右侧对话区 */}
        <section className="agent-chat-pane">
          {/* 技能模式胶囊 + 多选梦境上下文 */}
          <div className="agent-controls-bar">
            <div className="agent-controls-left">
              <button
                type="button"
                className={`agent-sidebar-toggle ${sessionsCollapsed ? 'collapsed' : ''}`}
                title={sessionsCollapsed ? '展开历史会话栏' : '隐藏历史会话栏'}
                aria-label={sessionsCollapsed ? '展开历史会话栏' : '隐藏历史会话栏'}
                aria-pressed={!sessionsCollapsed}
                onClick={toggleSessionsPane}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <rect x="3" y="4" width="18" height="16" rx="2.5" />
                  <line x1="9" y1="4" x2="9" y2="20" />
                  {sessionsCollapsed ? (
                    <polyline points="13 10 15.5 12 13 14" />
                  ) : (
                    <polyline points="15 10 12.5 12 15 14" />
                  )}
                </svg>
              </button>
              <div className="agent-skill-pills">
                {skillsList.map(m => {
                  const isActive = m.id === currentSkill.id;
                  return (
                    <div
                      key={m.id}
                      className={`agent-skill-pill-wrap ${isActive ? 'active' : ''}`}
                      onContextMenu={e => {
                        e.preventDefault();
                        openSkillEditor(m);
                      }}
                    >
                      <button
                        type="button"
                        className={`chip ${isActive ? 'active' : ''}`}
                        title={`${m.description}（右键或在选中后点 ✎ 可查看与编辑）`}
                        onClick={() => setSkillMode(m.id)}
                      >
                        <span>{m.icon}</span>
                        <span>{m.name}</span>
                        {m.isCustomized && (
                          <span className="agent-skill-custom-dot" title="已自定义修改" />
                        )}
                      </button>
                      {isActive && (
                        <button
                          type="button"
                          className="agent-skill-edit-btn"
                          title={`查看 / 编辑「${m.name}」详情与提示词`}
                          aria-label={`编辑${m.name}`}
                          onClick={() => openSkillEditor(m)}
                        >
                          ✎
                        </button>
                      )}
                    </div>
                  );
                })}
                <button
                  type="button"
                  className="chip agent-skill-add-btn"
                  title="新建自定义技能或导入 GitHub SKILL.md"
                  onClick={() => openSkillEditor(null)}
                >
                  + 新建/导入
                </button>
              </div>
            </div>

            <div className="agent-ctx-picker" ref={ctxPickerRef}>
              <button
                type="button"
                className={`agent-ctx-trigger ${linkedDreamIds.length > 0 ? 'focused' : ''}`}
                aria-expanded={ctxPickerOpen}
                aria-label="选择重点聚焦梦境上下文（支持多选）"
                onClick={() => setCtxPickerOpen(o => !o)}
              >
                <span className="agent-ctx-trigger-text">
                  {linkedDreamIds.length === 0
                    ? '🌌 全库智能检索'
                    : linkedDreamIds.length === 1
                      ? `📌 聚焦：《${
                          dreamMap.get(linkedDreamIds[0])
                            ? getDreamDisplayTitle(dreamMap.get(linkedDreamIds[0])!).text
                            : '已选梦境'
                        }》`
                      : `📌 已聚焦 ${linkedDreamIds.length} 场梦境`}
                </span>
                {linkedDreamIds.length === 0 && (
                  <span className="agent-ctx-badge">{nonEmptyDreamCount} 场</span>
                )}
                <span className="agent-ctx-caret">{ctxPickerOpen ? '▴' : '▾'}</span>
              </button>

              {ctxPickerOpen && (
                <div className="agent-ctx-popover" role="dialog" aria-label="选择引用梦境上下文">
                  <div className="agent-ctx-search-wrap">
                    <input
                      type="text"
                      className="input agent-ctx-search"
                      placeholder="搜索梦境标题、日期或正文…"
                      value={ctxSearch}
                      onChange={e => setCtxSearch(e.target.value)}
                      autoFocus
                    />
                  </div>
                  <div className="agent-ctx-quick">
                    <button
                      type="button"
                      className={`chip ${linkedDreamIds.length === 0 ? 'active' : ''}`}
                      onClick={() => setLinkedDreamIds([])}
                    >
                      🌌 切回全库智能检索
                    </button>
                    <button
                      type="button"
                      className="chip"
                      onClick={() => {
                        const recentIds = vault.dreams
                          .filter(d => d.rawContent.trim().length > 0)
                          .slice(0, 3)
                          .map(d => d.id);
                        setLinkedDreamIds(recentIds);
                      }}
                    >
                      ✨ 选最近 3 场有正文
                    </button>
                  </div>
                  <div className="agent-ctx-list">
                    {filteredDreams.length === 0 ? (
                      <div className="muted" style={{ fontSize: 12, padding: '14px 8px', textAlign: 'center' }}>
                        没有匹配的梦境
                      </div>
                    ) : (
                      filteredDreams.map(d => {
                        const checked = linkedDreamIds.includes(d.id);
                        const emptyBody = d.rawContent.trim().length === 0;
                        const titleText = getDreamDisplayTitle(d).text;
                        return (
                          <button
                            key={d.id}
                            type="button"
                            className={`agent-ctx-item ${checked ? 'selected' : ''} ${
                              emptyBody ? 'empty-body' : ''
                            }`}
                            onClick={() => toggleFocusedDream(d.id)}
                          >
                            <span className="agent-ctx-check" aria-hidden="true">
                              {checked ? '✓' : ''}
                            </span>
                            <span className="agent-ctx-item-main">
                              <span className="agent-ctx-item-title">{titleText}</span>
                              <span className="agent-ctx-item-meta">
                                {d.dreamDate || d.fuzzyEra || '旧梦'} · 清醒 {d.lucidityScore}/5
                                {emptyBody ? ' · (无正文)' : ''}
                              </span>
                            </span>
                          </button>
                        );
                      })
                    )}
                  </div>
                  <div className="agent-ctx-footer">
                    <span className="muted" style={{ fontSize: 11.5 }}>
                      已选 {linkedDreamIds.length} 场 · 支持多梦对比
                    </span>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() => setCtxPickerOpen(false)}
                    >
                      完成
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* 离线模式或安全过滤提示横幅 */}
          {(vault.aiMode === 'offline' || errorBanner) && (
            <div className="agent-notice-banner">
              <div>
                <strong>
                  {errorBanner?.code === 'ERR_AI_CONTENT_FILTERED'
                    ? '⚠ 云端模型触发内容安全策略拦截'
                    : vault.aiMode === 'offline'
                      ? '🔒 当前处于严格离线模式，Agent 已断网静默'
                      : '⚠ 调用供应商失败'}
                </strong>
                <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
                  {errorBanner?.message ||
                    '如需要使用大模型串联本地梦库，可随时开启本地 Ollama 或切换你在供应商中心配置的模型。'}
                </div>
              </div>
              <div style={{ display: 'flex', gap: 8, flexShrink: 0, flexWrap: 'wrap' }}>
                {lastFailedPrompt && vault.aiMode !== 'offline' && (
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    disabled={agentBusy}
                    onClick={() => {
                      const promptToRetry = lastFailedPrompt;
                      void handleSend(promptToRetry);
                    }}
                  >
                    🔄 重试发送
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-sm btn-teal"
                  onClick={() => {
                    setErrorBanner(null);
                    setLastFailedPrompt(null);
                    void switchToLocalOllama();
                  }}
                >
                  🖥️ 切至本地 Ollama
                </button>
                <button type="button" className="btn btn-sm" onClick={onOpenSettings}>
                  ⚙ 配置云端供应商
                </button>
              </div>
            </div>
          )}

          {/* 消息流 */}
          <div className="agent-messages-wrap">
            <div
              ref={messagesScrollRef}
              className="agent-messages-scroll"
              onScroll={handleMessagesScroll}
              onWheel={e => {
                if (e.deltaY < 0) {
                  autoFollowRef.current = false;
                  setShowJumpLatest(true);
                }
              }}
            >
              {agentMessages.length === 0 && !(agentBusy && (!agentStreamingSessionId || agentStreamingSessionId === activeSessionId)) ? (
                <div className="agent-empty-state">
                  <div className="agent-empty-icon">{currentSkill.icon}</div>
                  <h3>{currentSkill.name} · 就绪</h3>
                  <p className="muted">{currentSkill.description}</p>
                  <div className="agent-starter-grid">
                    {currentSkill.starters.map(prompt => (
                      <button
                        key={prompt}
                        type="button"
                        className="agent-starter-card"
                        onClick={() => void handleSend(prompt)}
                      >
                        <span>✦</span>
                        <span>{prompt}</span>
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                agentMessages.map(msg => {
                  const isUser = msg.role === 'user';
                  const traceOpen = Boolean(expandedTraces[msg.id]);
                  const fallbackTargetDreamId =
                    linkedDreamIds[0] || msg.citedDreamIds[0] || vault.dreams[0]?.id || '';

                  return (
                    <div
                      key={msg.id}
                      className={`agent-msg-row ${isUser ? 'user' : 'assistant'}`}
                    >
                      <div className={`agent-bubble ${isUser ? 'user' : 'assistant'}`}>
                        {!isUser && (
                          <div className="agent-bubble-head">
                            <span>✦ {msg.providerName || '星梦助手'}</span>
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                              <span className="muted">{msg.createdAt.slice(11, 16)}</span>
                              <button
                                type="button"
                                className="agent-copy-btn"
                                onClick={() => void handleCopyMessage(msg.id, msg.content)}
                              >
                                {copiedMsgId === msg.id ? '✓ 已复制' : '📋 复制'}
                              </button>
                            </span>
                          </div>
                        )}

                      <div className="agent-bubble-text">
                        {isUser ? msg.content : <MarkdownView content={msg.content} />}
                      </div>

                      {/* 可一键确认执行的结构化动作卡片 */}
                      {!isUser && msg.suggestedActions && msg.suggestedActions.length > 0 && (
                        <div className="agent-actions-suggest">
                          <div className="muted" style={{ fontSize: 11.5, marginBottom: 6 }}>
                            ⚡ 建议执行操作（仅在你点击确认后修改本地档案）：
                          </div>
                          <div className="agent-action-cards">
                            {msg.suggestedActions.map(act => {
                              const done = Boolean(confirmedActions[act.id]);
                              return (
                                <div key={act.id} className={`agent-action-card ${done ? 'done' : ''}`}>
                                  <div style={{ minWidth: 0 }}>
                                    <div style={{ fontWeight: 600, fontSize: 12.5 }}>{act.title}</div>
                                    {act.summary && (
                                      <div className="muted" style={{ fontSize: 11.5, marginTop: 2 }}>
                                        {act.summary}
                                      </div>
                                    )}
                                  </div>
                                  <button
                                    type="button"
                                    disabled={done}
                                    className={`btn btn-sm ${done ? 'btn-teal' : 'btn-primary'}`}
                                    onClick={async () => {
                                      const ok = await applyAgentAction(act);
                                      if (ok) {
                                        setConfirmedActions(prev => ({ ...prev, [act.id]: true }));
                                      }
                                    }}
                                  >
                                    {done ? '✓ 已执行' : '✓ 确认执行'}
                                  </button>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      {/* 本地工具检索轨迹 */}
                      {!isUser && msg.toolTrace.length > 0 && (
                        <div className="agent-traces-box">
                          <button
                            type="button"
                            className="agent-trace-toggle"
                            onClick={() =>
                              setExpandedTraces(prev => ({ ...prev, [msg.id]: !traceOpen }))
                            }
                          >
                            <span>⚡ 本地档案检索轨迹（{msg.toolTrace.length} 步）</span>
                            <span>{traceOpen ? '收起 ▴' : '展开 ▾'}</span>
                          </button>
                          {traceOpen && (
                            <div className="agent-trace-list">
                              {msg.toolTrace.map((tr, idx) => (
                                <div key={`${tr.tool}-${idx}`} className="agent-trace-item">
                                  <div className="agent-trace-sum">
                                    <code>{tr.tool}</code>
                                    <span>{tr.summary}</span>
                                    <span className="mini-tag">命中 {tr.hitCount} 条</span>
                                  </div>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      )}

                      {/* 可点击跳转的引用梦境芯片 */}
                      {!isUser && msg.citedDreamIds.length > 0 && (
                        <div className="agent-cited-row">
                          <span className="muted" style={{ fontSize: 11.5 }}>引用档案：</span>
                          {msg.citedDreamIds.map(did => {
                            const d = dreamMap.get(did);
                            if (!d) return null;
                            return (
                              <button
                                key={did}
                                type="button"
                                className="mini-tag agent-cite-btn"
                                onClick={() => onOpenDream(did)}
                              >
                                📖 《{getDreamDisplayTitle(d).text}》({d.dreamDate || d.fuzzyEra || '旧梦'}) ▸
                              </button>
                            );
                          })}
                        </div>
                      )}

                      {/* 建议实体人工确认区 */}
                      {!isUser && msg.suggestedEntities.length > 0 && fallbackTargetDreamId && (
                        <div className="agent-entities-suggest">
                          <div className="muted" style={{ fontSize: 11.5, marginBottom: 4 }}>
                            候选梦境实体（需你人工确认后才写入星图）：
                          </div>
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                            {msg.suggestedEntities.map((ent, idx) => {
                              const key = `${msg.id}_${idx}`;
                              const accepted = confirmedSuggestions[key];
                              return (
                                <button
                                  key={key}
                                  type="button"
                                  disabled={accepted}
                                  className={`chip ${accepted ? 'active' : ''}`}
                                  style={{ fontSize: 11.5 }}
                                  onClick={() => {
                                    setConfirmedSuggestions(prev => ({ ...prev, [key]: true }));
                                    void addManualEntity(
                                      fallbackTargetDreamId,
                                      ent.type,
                                      ent.name
                                    );
                                  }}
                                >
                                  {accepted ? `✓ 已加入 ${ent.name}` : `+ 确认入库「${ent.name}」`}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })
            )}
            {agentBusy && (!agentStreamingSessionId || agentStreamingSessionId === activeSessionId) && (
              <>
                {agentPendingUserMessage && (
                  <div className="agent-msg-row user">
                    <div className="agent-bubble user">
                      <div className="agent-bubble-text">{agentPendingUserMessage}</div>
                    </div>
                  </div>
                )}
                <div className="agent-msg-row assistant">
                  <div className="agent-bubble assistant">
                    {agentStreamingText ? (
                      <>
                        <div className="agent-bubble-head">
                          <span>✦ {activeProvider?.name ?? '星梦助手'} · 实时生成中</span>
                          <span className="agent-stream-dot" />
                        </div>
                        <div className="agent-bubble-text">
                          <MarkdownView content={agentStreamingText} />
                          <span className="agent-cursor" />
                        </div>
                      </>
                    ) : (
                      <span className="muted">✦ 正在检索本地梦库并建立连接…</span>
                    )}
                  </div>
                </div>
              </>
            )}
            <div ref={messagesEndRef} />
            </div>
            {showJumpLatest && (
              <button
                type="button"
                className="agent-jump-latest"
                onClick={jumpToLatest}
              >
                {agentBusy ? '⬇ 正在输出 · 回到底部' : '⬇ 回到底部'}
              </button>
            )}
          </div>

          {/* 底部无边界一体化输入区（方案1布局 + 方案2渐变微光可拖拽细线） */}
          <div className={`agent-composer ${resizingComposer ? 'resizing' : ''}`}>
            <div
              className="agent-composer-resizer"
              role="separator"
              aria-orientation="horizontal"
              aria-label="上下拖拽调整输入区高度，双击恢复自动高度"
              title="上下拖拽调整输入区高度（双击恢复自动高度）"
              onMouseDown={startComposerResize}
              onDoubleClick={resetComposerHeight}
            />
            {linkedDreamIds.length > 0 && (
              <div className="agent-composer-ctx">
                <span className="agent-composer-ctx-label">📌 聚焦上下文：</span>
                {linkedDreamIds.map(id => {
                  const d = dreamMap.get(id);
                  if (!d) return null;
                  return (
                    <button
                      key={id}
                      type="button"
                      className="agent-ctx-chip"
                      title="点击移除该引用梦境"
                      onClick={() => toggleFocusedDream(id)}
                    >
                      <span>《{getDreamDisplayTitle(d).text}》</span>
                      <span className="agent-ctx-chip-x">✕</span>
                    </button>
                  );
                })}
                <button
                  type="button"
                  className="agent-ctx-clear"
                  onClick={() => setLinkedDreamIds([])}
                >
                  清空
                </button>
              </div>
            )}
            <textarea
              ref={textareaRef}
              className="agent-composer-input"
              rows={2}
              value={draft}
              onChange={e => setDraft(e.target.value)}
              placeholder={`向「${currentSkill.name}」提问…`}
              onKeyDown={e => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void handleSend();
                }
              }}
            />
            <div className="agent-composer-footer">
              <div className="agent-composer-meta">
                <button
                  type="button"
                  className="agent-composer-pill"
                  style={{ border: 'none', cursor: 'pointer' }}
                  title="点击查看或编辑当前技能详情"
                  onClick={() => openSkillEditor(currentSkill)}
                >
                  {currentSkill.icon} {currentSkill.name} ✎
                </button>
                {activeProvider && vault.aiMode !== 'offline' && (
                  <span className="agent-composer-model">{activeProvider.model}</span>
                )}
              </div>
              <div className="agent-composer-actions">
                <span className="agent-composer-hint">Enter 发送 · Shift+Enter 换行</span>
                {agentBusy && agentStreamId && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    style={{ color: 'var(--accent-rose)' }}
                    onClick={() => void cancelAgentStream()}
                  >
                    ⏹ 停止生成
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-primary btn-sm agent-send-btn"
                  disabled={agentBusy || !draft.trim()}
                  onClick={() => void handleSend()}
                >
                  {agentBusy ? '生成中…' : '发送 ✦'}
                </button>
              </div>
            </div>
          </div>
        </section>
      </div>

      <SkillDrawer
        open={skillDrawerOpen}
        skill={editingSkill}
        onClose={() => setSkillDrawerOpen(false)}
        onSave={async input => {
          const saved = await upsertAgentSkill(input);
          if (saved) setSkillMode(saved.id);
          return saved;
        }}
        onReset={async skillId => {
          const restored = await resetAgentSkill(skillId);
          if (restored) setSkillMode(restored.id);
          return restored;
        }}
        onDelete={async skillId => {
          const ok = await deleteAgentSkill(skillId);
          if (ok && skillMode === skillId) {
            setSkillMode(skillsList[0]?.id ?? 'detective');
          }
          return ok;
        }}
        onDuplicate={source => {
          setEditingSkill({
            ...source,
            id: '',
            slug: `${source.slug}-copy`,
            name: `${source.name} (副本)`,
            isBuiltin: false,
            isCustomized: false
          });
        }}
        onToast={toast}
      />
    </div>
  );
};
