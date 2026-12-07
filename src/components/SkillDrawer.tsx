import React, { useEffect, useRef, useState } from 'react';
import { parseSkillMarkdown, serializeSkillToMarkdown } from '../core/skillMarkdown';
import { CURATED_SKILL_TEMPLATES } from '../core/skillTemplates';
import { bridge } from '../services/bridge';
import { AgentSkillDto, AgentSkillSaveInput } from '../types/domain';

interface SkillDrawerProps {
  open: boolean;
  skill: AgentSkillDto | null; // null 表示新建 / 导入技能
  onClose: () => void;
  onSave: (input: AgentSkillSaveInput) => Promise<AgentSkillDto | null>;
  onReset: (skillId: string) => Promise<AgentSkillDto | null>;
  onDelete: (skillId: string) => Promise<boolean>;
  onDuplicate: (source: AgentSkillDto) => void;
  onToast: (msg: string) => void;
}

const EMOJI_PRESETS = ['🔍', '🏮', '🧠', '🌱', '🎬', '🗂️', '🔮', '✍️', '🧩', '🌙', '🌌', '⚡'];

export const SkillDrawer: React.FC<SkillDrawerProps> = ({
  open,
  skill,
  onClose,
  onSave,
  onReset,
  onDelete,
  onDuplicate,
  onToast
}) => {
  const [tab, setTab] = useState<'visual' | 'markdown' | 'templates'>('visual');
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [icon, setIcon] = useState('🧩');
  const [description, setDescription] = useState('');
  const [systemPrompt, setSystemPrompt] = useState('');
  const [starters, setStarters] = useState<string[]>(['']);
  const [includeSeries, setIncludeSeries] = useState(false);
  const [includeSleep, setIncludeSleep] = useState(false);
  const [allowActions, setAllowActions] = useState(false);
  const [allowEntities, setAllowEntities] = useState(false);
  const [mdSource, setMdSource] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [importUrl, setImportUrl] = useState('');
  const [fetchingUrl, setFetchingUrl] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setTab('visual');
    setConfirmDelete(false);
    setBusy(false);

    if (skill) {
      setName(skill.name);
      setSlug(skill.slug);
      setIcon(skill.icon || '✦');
      setDescription(skill.description);
      setSystemPrompt(skill.systemPrompt);
      setStarters(skill.starters.length > 0 ? [...skill.starters] : ['']);
      setIncludeSeries(skill.includeSeries);
      setIncludeSleep(skill.includeSleep);
      setAllowActions(skill.allowActions);
      setAllowEntities(skill.allowEntities);
      setMdSource(serializeSkillToMarkdown(skill));
    } else {
      setName('');
      setSlug('');
      setIcon('🧩');
      setDescription('');
      setSystemPrompt('');
      setStarters(['']);
      setIncludeSeries(false);
      setIncludeSleep(false);
      setAllowActions(false);
      setAllowEntities(false);
      setMdSource(
        serializeSkillToMarkdown({
          slug: 'custom-dream-skill',
          name: '新解梦技能',
          icon: '🧩',
          description: '一句话描述这个技能的分析视角',
          systemPrompt: '在这里编写希望星梦助手遵循的分析框架与语气要求…',
          starters: ['帮我用这个视角解析刚刚的梦境'],
          includeSeries: false,
          includeSleep: false,
          allowActions: false,
          allowEntities: false
        })
      );
    }
  }, [open, skill]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const syncVisualToMarkdown = (): string => {
    const generated = serializeSkillToMarkdown({
      slug: slug || 'custom-dream-skill',
      name: name.trim() || '未命名技能',
      icon: icon.trim() || '🧩',
      description: description.trim(),
      systemPrompt,
      starters: starters.map(s => s.trim()).filter(Boolean),
      includeSeries,
      includeSleep,
      allowActions,
      allowEntities
    });
    setMdSource(generated);
    return generated;
  };

  const applyParsedInput = (parsed: AgentSkillSaveInput) => {
    setName(parsed.name);
    if (parsed.slug) setSlug(parsed.slug);
    setIcon(parsed.icon || '🧩');
    setDescription(parsed.description);
    setSystemPrompt(parsed.systemPrompt);
    setStarters(parsed.starters.length > 0 ? parsed.starters : ['']);
    setIncludeSeries(parsed.includeSeries);
    setIncludeSleep(parsed.includeSleep);
    setAllowActions(parsed.allowActions);
    setAllowEntities(parsed.allowEntities);
  };

  const handleSwitchTab = (nextTab: 'visual' | 'markdown' | 'templates') => {
    if (nextTab === tab) return;
    if (nextTab === 'markdown') {
      syncVisualToMarkdown();
    } else if (tab === 'markdown') {
      const parsed = parseSkillMarkdown(mdSource, name.trim() || '自定义技能');
      applyParsedInput(parsed);
    }
    setTab(nextTab);
  };

  const handleFetchFromUrl = async () => {
    const clean = importUrl.trim();
    if (!clean) {
      onToast('请输入 GitHub 或 HTTPS SKILL.md 链接');
      return;
    }
    setFetchingUrl(true);
    const res = await bridge.fetchSkillMarkdownUrl(clean);
    setFetchingUrl(false);
    if (!res.ok || !res.data) {
      onToast(res.error?.message ?? '拉取远端 SKILL.md 失败');
      return;
    }
    const parsed = parseSkillMarkdown(res.data, '远端导入技能');
    applyParsedInput(parsed);
    setMdSource(res.data);
    setTab('visual');
    onToast(`已从链接载入「${parsed.name}」，确认后点击保存即可启用`);
  };

  const handleSave = async () => {
    if (busy) return;
    const payload: AgentSkillSaveInput =
      tab === 'markdown'
        ? {
            ...parseSkillMarkdown(mdSource, name.trim() || '自定义技能'),
            id: skill?.id || undefined
          }
        : {
            id: skill?.id || undefined,
            slug: slug.trim() || undefined,
            name: name.trim(),
            icon: icon.trim() || '🧩',
            description: description.trim(),
            systemPrompt: systemPrompt.trim(),
            starters: starters.map(s => s.trim()).filter(Boolean),
            includeSeries,
            includeSleep,
            allowActions,
            allowEntities
          };

    if (!payload.name.trim()) {
      onToast('请填写技能名称');
      return;
    }
    if (!payload.systemPrompt.trim()) {
      onToast('请填写技能指令正文');
      return;
    }

    setBusy(true);
    try {
      const saved = await onSave(payload);
      if (saved) onClose();
    } finally {
      setBusy(false);
    }
  };

  const handleImportFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const raw = typeof reader.result === 'string' ? reader.result : '';
      if (!raw.trim()) {
        onToast('文件内容为空');
        return;
      }
      const fallbackTitle = file.name.replace(/\.(md|markdown|txt)$/i, '');
      const parsed = parseSkillMarkdown(raw, fallbackTitle);
      applyParsedInput(parsed);
      setMdSource(raw);
      onToast(`已载入「${parsed.name}」，确认后点击保存即可启用`);
    };
    reader.readAsText(file, 'utf-8');
  };

  const handleExportMd = () => {
    const content = tab === 'markdown' ? mdSource : syncVisualToMarkdown();
    const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(slug || name || 'dream-skill').trim()}.SKILL.md`;
    a.click();
    URL.revokeObjectURL(url);
    onToast('已导出标准 SKILL.md 文件');
  };

  const handleCopyMd = async () => {
    const content = tab === 'markdown' ? mdSource : syncVisualToMarkdown();
    try {
      await navigator.clipboard.writeText(content);
      onToast('已复制 SKILL.md 源码');
    } catch {
      onToast('复制失败，请手动选中复制');
    }
  };

  return (
    <div
      className="skill-drawer-backdrop"
      onClick={e => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="skill-drawer" role="dialog" aria-label="星梦技能工坊">
        {/* 头部 */}
        <div className="skill-drawer-head">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
            <span style={{ fontSize: 22 }}>{icon || '🧩'}</span>
            <div style={{ minWidth: 0 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <strong style={{ fontSize: 15 }}>
                  {skill ? `技能详情 · ${name || skill.name}` : '新建 / 导入星梦技能'}
                </strong>
                {skill ? (
                  skill.isBuiltin ? (
                    <span className="mini-tag">
                      {skill.isCustomized ? '官方内置 · 已自定义' : '官方内置'}
                    </span>
                  ) : (
                    <span className="mini-tag entity">自定义技能</span>
                  )
                ) : (
                  <span className="mini-tag">兼容 SKILL.md</span>
                )}
              </div>
              <div className="muted" style={{ fontSize: 11.5 }}>
                支持查看、微调提示词、配置上下文策略，或导入 GitHub 开源 SKILL.md
              </div>
            </div>
          </div>

          <button
            type="button"
            className="btn btn-sm"
            onClick={onClose}
            aria-label="关闭技能抽屉"
          >
            ✕
          </button>
        </div>

        {/* 模式切换 + SKILL.md 快捷导入导出栏 */}
        <div className="skill-drawer-toolbar">
          <div className="segmented">
            <button
              type="button"
              className={tab === 'visual' ? 'active' : ''}
              onClick={() => handleSwitchTab('visual')}
            >
              📝 可视化编辑
            </button>
            <button
              type="button"
              className={tab === 'markdown' ? 'active' : ''}
              onClick={() => handleSwitchTab('markdown')}
            >
              📄 SKILL.md 源码
            </button>
            <button
              type="button"
              className={tab === 'templates' ? 'active' : ''}
              onClick={() => handleSwitchTab('templates')}
            >
              ✨ 模板库 & URL 导入
            </button>
          </div>

          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <input
              ref={fileInputRef}
              type="file"
              accept=".md,.markdown,.txt"
              style={{ display: 'none' }}
              onChange={handleImportFile}
            />
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => fileInputRef.current?.click()}
            >
              📥 导入 SKILL.md
            </button>
            <button type="button" className="btn btn-sm" onClick={() => void handleCopyMd()}>
              📋 复制
            </button>
            <button type="button" className="btn btn-sm" onClick={handleExportMd}>
              📤 导出
            </button>
          </div>
        </div>

        {/* 主体区域 */}
        <div className="skill-drawer-body">
          {tab === 'visual' ? (
            <>
              <div>
                <div className="skill-field-label">图标与名称</div>
                <div className="skill-emoji-grid">
                  {EMOJI_PRESETS.map(em => (
                    <button
                      key={em}
                      type="button"
                      className={`skill-emoji-btn ${icon === em ? 'active' : ''}`}
                      onClick={() => setIcon(em)}
                    >
                      {em}
                    </button>
                  ))}
                  <input
                    type="text"
                    className="input"
                    style={{ width: 52, textAlign: 'center', height: 30, padding: '0 4px' }}
                    value={icon}
                    maxLength={4}
                    aria-label="自定义图标"
                    onChange={e => setIcon(e.target.value)}
                  />
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginTop: 8 }}>
                  <input
                    type="text"
                    className="input"
                    placeholder="技能显示名称（如：荣格心理）"
                    value={name}
                    onChange={e => setName(e.target.value)}
                  />
                  <input
                    type="text"
                    className="input"
                    placeholder="英文标识 slug（可选）"
                    disabled={Boolean(skill?.isBuiltin)}
                    value={slug}
                    onChange={e => setSlug(e.target.value)}
                  />
                </div>
              </div>

              <div>
                <div className="skill-field-label">一句话定位</div>
                <input
                  type="text"
                  className="input"
                  style={{ width: '100%' }}
                  placeholder="说明这个技能适合分析什么场景…"
                  value={description}
                  onChange={e => setDescription(e.target.value)}
                />
              </div>

              <div>
                <div className="skill-field-label" style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span>核心指令与分析框架（System Prompt）</span>
                  <span className="muted" style={{ fontWeight: 400 }}>{systemPrompt.length} 字</span>
                </div>
                <textarea
                  className="input skill-prompt-textarea"
                  rows={8}
                  placeholder="编写希望星梦助手在此技能下遵循的分析步骤、语气偏好与注意点…"
                  value={systemPrompt}
                  onChange={e => setSystemPrompt(e.target.value)}
                />
              </div>

              <div>
                <div className="skill-field-label" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span>推荐开场白（空对话时展示的快捷卡片）</span>
                  {starters.length < 5 && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => setStarters(prev => [...prev, ''])}
                    >
                      + 添加
                    </button>
                  )}
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {starters.map((st, idx) => (
                    <div key={idx} style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                      <input
                        type="text"
                        className="input"
                        style={{ flex: 1 }}
                        placeholder={`示例提问 ${idx + 1}`}
                        value={st}
                        onChange={e =>
                          setStarters(prev => prev.map((x, i) => (i === idx ? e.target.value : x)))
                        }
                      />
                      <button
                        type="button"
                        className="btn btn-sm"
                        title="移除"
                        onClick={() =>
                          setStarters(prev =>
                            prev.length > 1 ? prev.filter((_, i) => i !== idx) : ['']
                          )
                        }
                      >
                        ✕
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              <div>
                <div className="skill-field-label">上下文与输出权限开关</div>
                <div className="skill-toggle-grid">
                  <label className="skill-toggle-card">
                    <input
                      type="checkbox"
                      checked={includeSeries}
                      onChange={e => setIncludeSeries(e.target.checked)}
                    />
                    <div>
                      <div className="skill-toggle-title">附带连续剧集设定</div>
                      <div className="muted" style={{ fontSize: 11 }}>
                        解梦类建议关闭，避免无关剧集串台
                      </div>
                    </div>
                  </label>
                  <label className="skill-toggle-card">
                    <input
                      type="checkbox"
                      checked={includeSleep}
                      onChange={e => setIncludeSleep(e.target.checked)}
                    />
                    <div>
                      <div className="skill-toggle-title">附带近 7 天睡眠节律</div>
                      <div className="muted" style={{ fontSize: 11 }}>
                        关闭时仅在明确聊到睡眠/熬夜时读取
                      </div>
                    </div>
                  </label>
                  <label className="skill-toggle-card">
                    <input
                      type="checkbox"
                      checked={allowActions}
                      onChange={e => setAllowActions(e.target.checked)}
                    />
                    <div>
                      <div className="skill-toggle-title">允许推荐归档动作卡片</div>
                      <div className="muted" style={{ fontSize: 11 }}>
                        在回答结尾提供归入系列/标签确认按钮
                      </div>
                    </div>
                  </label>
                  <label className="skill-toggle-card">
                    <input
                      type="checkbox"
                      checked={allowEntities}
                      onChange={e => setAllowEntities(e.target.checked)}
                    />
                    <div>
                      <div className="skill-toggle-title">允许提炼入库实体</div>
                      <div className="muted" style={{ fontSize: 11 }}>
                        自动推荐值得存入星云图谱的新词条
                      </div>
                    </div>
                  </label>
                </div>
              </div>
            </>
          ) : tab === 'markdown' ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, flex: 1, minHeight: 0 }}>
              <div className="muted" style={{ fontSize: 12 }}>
                标准 YAML Frontmatter + Markdown 指令正文，可直接粘贴 GitHub 开源仓库的{' '}
                <code>SKILL.md</code> 内容：
              </div>
              <textarea
                className="input skill-md-editor"
                value={mdSource}
                onChange={e => setMdSource(e.target.value)}
              />
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div className="sec-card">
                <div className="sec-card-title">
                  <span>🌐 从 GitHub / HTTPS 链接一键导入 SKILL.md</span>
                </div>
                <div className="muted" style={{ fontSize: 12, marginBottom: 8 }}>
                  支持直接粘贴 GitHub 文件网页链接（自动转换为 raw 下载地址）或任意 HTTPS Markdown 直链：
                </div>
                <div style={{ display: 'flex', gap: 8 }}>
                  <input
                    type="text"
                    className="input"
                    style={{ flex: 1 }}
                    placeholder="https://github.com/owner/repo/blob/main/skills/my-skill/SKILL.md"
                    value={importUrl}
                    onChange={e => setImportUrl(e.target.value)}
                  />
                  <button
                    type="button"
                    className="btn btn-teal btn-sm"
                    disabled={fetchingUrl}
                    onClick={() => void handleFetchFromUrl()}
                  >
                    {fetchingUrl ? '拉取中…' : '⬇ 拉取载入'}
                  </button>
                </div>
              </div>

              <div>
                <div className="skill-field-label" style={{ marginBottom: 8 }}>
                  🧩 精选梦境专业流派模板（一键载入后可继续微调）
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  {CURATED_SKILL_TEMPLATES.map(tpl => (
                    <div key={tpl.id} className="sec-card" style={{ padding: '12px 14px' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <span style={{ fontSize: 20 }}>{tpl.skill.icon}</span>
                          <div>
                            <div style={{ fontWeight: 700, fontSize: 13.5 }}>{tpl.skill.name}</div>
                            <div style={{ display: 'flex', gap: 6, marginTop: 2 }}>
                              <span className="mini-tag entity">{tpl.category}</span>
                              <span className="mini-tag">{tpl.badge}</span>
                            </div>
                          </div>
                        </div>
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          onClick={() => {
                            applyParsedInput(tpl.skill);
                            setMdSource(tpl.markdownPreview);
                            setTab('visual');
                            onToast(`已载入模板「${tpl.skill.name}」，点击底部保存即可创建/覆盖`);
                          }}
                        >
                          载入此模板
                        </button>
                      </div>
                      <div className="muted" style={{ fontSize: 12, marginTop: 8, lineHeight: 1.55 }}>
                        {tpl.skill.description}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* 底部操作栏 */}
        <div className="skill-drawer-footer">
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            {skill?.isBuiltin && skill.isCustomized && (
              <button
                type="button"
                className="btn btn-sm"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  try {
                    const restored = await onReset(skill.id);
                    if (restored) {
                      onClose();
                    }
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                ↺ 恢复默认
              </button>
            )}
            {skill && (
              <button
                type="button"
                className="btn btn-sm"
                disabled={busy}
                onClick={() => onDuplicate(skill)}
              >
                📑 复制为新技能
              </button>
            )}
            {skill && !skill.isBuiltin && (
              <button
                type="button"
                className={`btn btn-sm ${confirmDelete ? 'btn-danger' : ''}`}
                style={!confirmDelete ? { color: 'var(--danger)' } : undefined}
                disabled={busy}
                onClick={async () => {
                  if (!confirmDelete) {
                    setConfirmDelete(true);
                    return;
                  }
                  setBusy(true);
                  try {
                    const ok = await onDelete(skill.id);
                    if (ok) onClose();
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                {confirmDelete ? '确认删除?' : '🗑 删除'}
              </button>
            )}
          </div>

          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="btn btn-sm" onClick={onClose}>
              取消
            </button>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={busy}
              onClick={() => void handleSave()}
            >
              {busy ? '保存中…' : '💾 保存技能'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
