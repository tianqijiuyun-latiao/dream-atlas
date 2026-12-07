import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AI_VENDOR_PRESETS,
  AiMode,
  AiProtocol,
  AiProviderDto,
  AiProviderSaveInput,
  AiVendorPreset,
  ProviderModelItemDto
} from '../types/domain';
import { useVaultStore } from '../store/useVaultStore';
import { ModelPickerModal } from './ModelPickerModal';

const PROTOCOL_LABELS: Record<AiProtocol, string> = {
  openai_compat: 'OpenAI 兼容',
  anthropic: 'Anthropic Claude',
  gemini: 'Google Gemini',
  ollama: '本地 Ollama'
};

interface ProviderFormState {
  id: string;
  name: string;
  vendorPreset: string;
  protocol: AiProtocol;
  baseUrl: string;
  model: string;
  embedModel: string;
  selectedModels: string[];
  apiKey: string;
  clearApiKey: boolean;
  activate: boolean;
  hasExistingKey: boolean;
}

function createFormFromProvider(p: AiProviderDto): ProviderFormState {
  const selected = Array.from(
    new Set([...(p.selectedModels ?? []), p.model].filter(Boolean))
  );
  return {
    id: p.id,
    name: p.name,
    vendorPreset: p.vendorPreset,
    protocol: p.protocol,
    baseUrl: p.baseUrl,
    model: p.model,
    embedModel: p.embedModel,
    selectedModels: selected,
    apiKey: '',
    clearApiKey: false,
    activate: p.isActive,
    hasExistingKey: p.hasApiKey
  };
}

function createFormFromPreset(preset: AiVendorPreset, existing?: AiProviderDto): ProviderFormState {
  const model = existing?.model ?? preset.defaultModel;
  const selected = Array.from(
    new Set([...(existing?.selectedModels ?? preset.suggestedModels ?? []), model].filter(Boolean))
  );
  return {
    id: existing?.id ?? `prov_${preset.preset}_${Date.now().toString(36)}`,
    name: existing?.name ?? preset.name,
    vendorPreset: preset.preset,
    protocol: preset.protocol,
    baseUrl: existing?.baseUrl ?? preset.baseUrl,
    model,
    embedModel: existing?.embedModel ?? (preset.protocol === 'ollama' ? 'nomic-embed-text' : ''),
    selectedModels: selected,
    apiKey: '',
    clearApiKey: false,
    activate: true,
    hasExistingKey: existing?.hasApiKey ?? false
  };
}

export const ProviderManager: React.FC = () => {
  const aiMode = useVaultStore(s => s.vault.aiMode);
  const providers = useVaultStore(s => s.providers);
  const setAiMode = useVaultStore(s => s.setAiMode);
  const upsertProvider = useVaultStore(s => s.upsertProvider);
  const deleteProvider = useVaultStore(s => s.deleteProvider);
  const activateProvider = useVaultStore(s => s.activateProvider);
  const testProvider = useVaultStore(s => s.testProvider);
  const probeProviderModels = useVaultStore(s => s.probeProviderModels);

  const initialTarget = providers.find(p => p.isActive) ?? providers[0];
  const [form, setForm] = useState<ProviderFormState>(() =>
    initialTarget ? createFormFromProvider(initialTarget) : createFormFromPreset(AI_VENDOR_PRESETS[0])
  );
  const [showKey, setShowKey] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerLoading, setPickerLoading] = useState(false);
  const [pickerError, setPickerError] = useState<string | null>(null);
  const [probedModels, setProbedModels] = useState<ProviderModelItemDto[]>([]);
  const [saving, setSaving] = useState(false);
  const formCardRef = useRef<HTMLDivElement | null>(null);
  const prevProviderIdsRef = useRef<string[]>(providers.map(p => p.id));

  const selectProviderForForm = (p: AiProviderDto, scrollToForm = false) => {
    setProbedModels([]);
    setPickerError(null);
    setShowKey(false);
    setForm(createFormFromProvider(p));
    if (scrollToForm) {
      window.requestAnimationFrame(() =>
        formCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
      );
    }
  };

  useEffect(() => {
    const prevIds = prevProviderIdsRef.current;
    const currIds = providers.map(p => p.id);
    prevProviderIdsRef.current = currIds;

    setForm(prev => {
      const matched = providers.find(p => p.id === prev.id);
      if (matched) {
        if (matched.hasApiKey === prev.hasExistingKey && matched.isActive === prev.activate) {
          return prev;
        }
        return {
          ...prev,
          hasExistingKey: matched.hasApiKey,
          activate: matched.isActive
        };
      }
      // 若当前编辑的供应商刚被删除，则自动切回当前活跃供应商
      if (prevIds.includes(prev.id) && providers.length > 0) {
        const nextActive = providers.find(p => p.isActive) ?? providers[0];
        return createFormFromProvider(nextActive);
      }
      return prev;
    });
  }, [providers]);

  const currentPreset = useMemo(
    () => AI_VENDOR_PRESETS.find(v => v.preset === form.vendorPreset),
    [form.vendorPreset]
  );

  const modelPool = useMemo(() => {
    const merged = new Set<string>([...form.selectedModels, form.model]);
    if (merged.size <= 1) {
      for (const m of currentPreset?.suggestedModels ?? []) {
        merged.add(m);
      }
    }
    return Array.from(merged).filter(Boolean);
  }, [form.selectedModels, form.model, currentPreset]);

  const endpointPreview = useMemo(() => {
    const trimmed = form.baseUrl.trim().replace(/\/+$/, '');
    if (!trimmed) return '';
    if (form.protocol === 'ollama') return `${trimmed}/api/chat`;
    if (form.protocol === 'anthropic') {
      return trimmed.endsWith('/v1') ? `${trimmed}/messages` : `${trimmed}/v1/messages`;
    }
    if (form.protocol === 'gemini') {
      const base = trimmed.endsWith('/v1beta') || trimmed.endsWith('/v1') ? trimmed : `${trimmed}/v1beta`;
      return `${base}/models/${form.model || '{model}'}:streamGenerateContent`;
    }
    if (trimmed.endsWith('/chat/completions')) return trimmed;
    const lower = trimmed.toLowerCase();
    const lastSeg = lower.split('/').pop() ?? '';
    const hasVer =
      lower.endsWith('/openai') ||
      lower.endsWith('/v1beta') ||
      (lastSeg.startsWith('v') && lastSeg.length > 1 && /^\d+$/.test(lastSeg.slice(1)));
    return hasVer ? `${trimmed}/chat/completions` : `${trimmed}/v1/chat/completions`;
  }, [form.baseUrl, form.protocol, form.model]);

  const handleSelectPreset = (preset: AiVendorPreset) => {
    setProbedModels([]);
    setPickerError(null);
    const matchExisting = providers.find(
      p => p.vendorPreset === preset.preset && preset.preset !== 'custom'
    );
    if (matchExisting) {
      setForm({ ...createFormFromProvider(matchExisting), activate: true });
    } else {
      setForm(createFormFromPreset(preset));
    }
  };

  const handleNewCustom = () => {
    setProbedModels([]);
    setPickerError(null);
    const customPreset = AI_VENDOR_PRESETS.find(p => p.preset === 'custom') ?? AI_VENDOR_PRESETS[0];
    setForm({
      id: `prov_custom_${Date.now().toString(36)}`,
      name: '自定义端点',
      vendorPreset: 'custom',
      protocol: 'openai_compat',
      baseUrl: customPreset.baseUrl,
      model: customPreset.defaultModel,
      embedModel: '',
      selectedModels: [customPreset.defaultModel],
      apiKey: '',
      clearApiKey: false,
      activate: true,
      hasExistingKey: false
    });
  };

  const handleSave = async (andTest = false) => {
    if (!form.name.trim() || !form.model.trim()) return;
    if (form.protocol !== 'ollama' && !form.baseUrl.trim()) return;
    setSaving(true);
    try {
      const normalizedSelected = Array.from(
        new Set([...form.selectedModels, form.model.trim()].filter(Boolean))
      );
      const payload: AiProviderSaveInput = {
        id: form.id,
        name: form.name.trim(),
        vendorPreset: form.vendorPreset,
        protocol: form.protocol,
        baseUrl: form.baseUrl.trim() || 'http://127.0.0.1:11434',
        model: form.model.trim(),
        embedModel: form.embedModel.trim() || undefined,
        selectedModels: normalizedSelected,
        apiKey: form.apiKey.trim() ? form.apiKey.trim() : undefined,
        clearApiKey: form.clearApiKey,
        activate: form.activate
      };
      const ok = await upsertProvider(payload);
      if (ok) {
        setForm(prev => ({
          ...prev,
          selectedModels: normalizedSelected,
          apiKey: '',
          clearApiKey: false,
          hasExistingKey: form.clearApiKey
            ? false
            : Boolean(form.apiKey.trim()) || prev.hasExistingKey
        }));
        if (andTest) {
          setTestingId(form.id);
          try {
            await testProvider(form.id);
          } finally {
            setTestingId(null);
          }
        }
      }
    } finally {
      setSaving(false);
    }
  };

  const probeModelsForForm = async () => {
    setPickerLoading(true);
    setPickerError(null);
    try {
      const savedExists = providers.some(p => p.id === form.id);
      const result = await probeProviderModels({
        providerId: savedExists ? form.id : undefined,
        protocol: form.protocol,
        baseUrl: form.baseUrl.trim(),
        apiKey: form.apiKey.trim() || undefined
      });
      if (result.error) {
        setPickerError(result.error);
        const fallback = (currentPreset?.suggestedModels ?? []).map<ProviderModelItemDto>(id => ({
          id,
          ownedBy: form.vendorPreset,
          contextWindow: null,
          tags: ['预设']
        }));
        if (fallback.length > 0 && probedModels.length === 0) {
          setProbedModels(fallback);
        }
      } else {
        setProbedModels(result.models);
      }
    } finally {
      setPickerLoading(false);
    }
  };

  const openModelPicker = () => {
    setPickerOpen(true);
    void probeModelsForForm();
  };

  const handleTest = async (providerId: string) => {
    setTestingId(providerId);
    try {
      await testProvider(providerId);
    } finally {
      setTestingId(null);
    }
  };

  return (
    <div className="cc-provider-shell">
      {/* 运行总开关 */}
      <div className="sec-card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10, gap: 10, flexWrap: 'wrap' }}>
          <div>
            <strong>AI 隐私运行策略</strong>
            <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
              离线模式下所有大模型请求硬短路拦截；密钥仅写入系统安全凭据库（Windows Keyring）。
            </div>
          </div>
          <span className="mini-tag" style={{ color: aiMode === 'offline' ? 'var(--accent-teal)' : 'var(--accent-amber)' }}>
            {aiMode === 'offline' ? '🔒 绝对离线' : aiMode === 'local' ? '🖥️ 本地 Ollama' : '☁️ 云端厂商已启用'}
          </span>
        </div>
        <div className="segmented" style={{ width: '100%' }}>
          {(
            [
              { key: 'offline', label: '🔒 离线静默（零网络）' },
              { key: 'local', label: '🖥️ 本地模型（Ollama）' },
              { key: 'cloud', label: '☁️ 云端多厂商切换' }
            ] as { key: AiMode; label: string }[]
          ).map(opt => (
            <button
              key={opt.key}
              style={{ flex: 1 }}
              className={aiMode === opt.key ? 'active' : ''}
              onClick={() => setAiMode(opt.key)}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* 已配置供应商卡片池（CC-Switch 风格一键热切换） */}
      <div className="sec-card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
          <div>
            <strong>已配置供应商（点击卡片切换查看，点「启用」一键热切换）</strong>
          </div>
          <button type="button" className="btn btn-sm btn-primary" onClick={handleNewCustom}>
            + 新增供应商
          </button>
        </div>

        <div className="cc-provider-grid">
          {providers.map(p => {
            const isEditing = form.id === p.id;
            return (
              <div
                key={p.id}
                role="button"
                tabIndex={0}
                className={`cc-provider-card ${p.isActive ? 'active' : ''} ${isEditing ? 'editing' : ''}`}
                onClick={() => selectProviderForForm(p)}
                onKeyDown={e => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    selectProviderForForm(p);
                  }
                }}
              >
                <div className="cc-provider-card-top">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    <span className={`cc-status-dot ${p.isActive ? 'on' : ''}`} />
                    <strong style={{ fontSize: 13.5 }}>{p.name}</strong>
                    <span className="mini-tag">{PROTOCOL_LABELS[p.protocol]}</span>
                  </div>
                  {p.isActive ? (
                    <span className="cc-active-pill">✓ 当前主用</span>
                  ) : (
                    <button
                      type="button"
                      className="btn btn-sm btn-teal"
                      onClick={e => {
                        e.stopPropagation();
                        selectProviderForForm({ ...p, isActive: true });
                        void activateProvider(p.id, true);
                      }}
                    >
                      启用
                    </button>
                  )}
                </div>

                <div className="cc-provider-meta">
                  <div>模型：<code>{p.model}</code></div>
                  <div className="cc-url" title={p.baseUrl}>{p.baseUrl}</div>
                </div>

                <div className="cc-provider-badges">
                  <span className="mini-tag">
                    {p.protocol === 'ollama'
                      ? '无需 Key'
                      : p.hasApiKey
                        ? '🔑 Keyring 已存'
                        : '⚠ 未填 Key'}
                  </span>
                  {isEditing && (
                    <span
                      className="mini-tag"
                      style={{
                        background: 'var(--accent-primary-soft)',
                        color: 'var(--accent-primary)'
                      }}
                    >
                      ✎ 当前编辑
                    </span>
                  )}
                  {p.lastLatencyMs !== null && (
                    <span
                      className="mini-tag"
                      style={{
                        color: p.lastTestOk ? 'var(--accent-teal)' : 'var(--accent-rose)'
                      }}
                    >
                      {p.lastTestOk ? `⚡ ${p.lastLatencyMs}ms` : '✕ 连接失败'}
                    </span>
                  )}
                </div>

                <div className="cc-provider-actions">
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={testingId === p.id}
                    onClick={e => {
                      e.stopPropagation();
                      void handleTest(p.id);
                    }}
                  >
                    {testingId === p.id ? '测速中…' : '⚡ 测试连接'}
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={e => {
                      e.stopPropagation();
                      selectProviderForForm(p, true);
                    }}
                  >
                    编辑
                  </button>
                  {providers.length > 1 && (
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost"
                      style={{ color: 'var(--accent-rose)' }}
                      onClick={e => {
                        e.stopPropagation();
                        void deleteProvider(p.id);
                      }}
                    >
                      删除
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* 供应商预设快速填充 & 编辑表单 */}
      <div className="sec-card" ref={formCardRef}>
        <div style={{ marginBottom: 10 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <strong>主流大模型厂商一键预设（CC-Switch 快捷填充）</strong>
            <span className="mini-tag" style={{ color: 'var(--accent-primary)' }}>
              当前编辑：{form.name || '新建自定义供应商'}
            </span>
          </div>
          <div className="cc-preset-row">
            {AI_VENDOR_PRESETS.map(preset => (
              <button
                key={preset.preset}
                type="button"
                className={`chip ${form.vendorPreset === preset.preset ? 'active' : ''}`}
                onClick={() => handleSelectPreset(preset)}
              >
                {preset.name}
                <span className="muted" style={{ fontSize: 10.5, marginLeft: 4 }}>
                  ({preset.badge})
                </span>
              </button>
            ))}
          </div>
        </div>

        <div className="cc-form-stack">
          <div className="cc-form-grid">
            <div className="form-group">
              <label>供应商显示名称</label>
              <input
                className="input"
                value={form.name}
                onChange={e => setForm(f => ({ ...f, name: e.target.value }))}
                placeholder="例如 DeepSeek 官方 / 公司中转站"
              />
            </div>

            <div className="form-group">
              <label>接口协议</label>
              <select
                className="input"
                value={form.protocol}
                onChange={e => setForm(f => ({ ...f, protocol: e.target.value as AiProtocol }))}
              >
                <option value="openai_compat">OpenAI 兼容 (/chat/completions)</option>
                <option value="anthropic">Anthropic Claude (/v1/messages)</option>
                <option value="gemini">Google Gemini (generateContent)</option>
                <option value="ollama">本地 Ollama (/api/chat)</option>
              </select>
            </div>
          </div>

          <div className="form-group">
            <label>
              端点地址 (Base URL)
              {currentPreset?.badge && (
                <span className="muted" style={{ fontWeight: 400 }}>
                  — {currentPreset.badge} · 填根域名或带 /v1 均可自动适配
                </span>
              )}
            </label>
            <input
              className="input cc-mono-input"
              value={form.baseUrl}
              onChange={e => setForm(f => ({ ...f, baseUrl: e.target.value }))}
              placeholder="例如 https://api.deepseek.com/v1 或中转站根域名 https://example.com/"
            />
            {endpointPreview && (
              <div className="cc-endpoint-preview">
                实际请求预览：{endpointPreview}
              </div>
            )}
          </div>

          <div className="form-group">
            <div className="cc-field-head">
              <label>主用模型 & 常用模型列表</label>
              <span className="muted" style={{ fontSize: 11.5 }}>
                已选 {form.selectedModels.length} 个常用模型
              </span>
            </div>
            <div className="cc-model-input-row">
              <input
                className="input cc-mono-input"
                style={{ flex: 1 }}
                value={form.model}
                onChange={e => setForm(f => ({ ...f, model: e.target.value }))}
                placeholder="输入模型 ID，或点击右侧「选择模型」从端点实时拉取并勾选"
              />
              <button
                type="button"
                className="btn btn-sm"
                onClick={openModelPicker}
              >
                ☰ 选择模型
              </button>
            </div>
            {modelPool.length > 0 && (
              <div className="cc-selected-models">
                {modelPool.slice(0, 20).map(m => {
                  const isMain = form.model === m;
                  const inPicked = form.selectedModels.includes(m);
                  return (
                    <div
                      key={m}
                      className={`cc-selected-model-pill ${isMain ? 'active' : ''}`}
                      onClick={() =>
                        setForm(f => ({
                          ...f,
                          model: m,
                          selectedModels: f.selectedModels.includes(m)
                            ? f.selectedModels
                            : [...f.selectedModels, m]
                        }))
                      }
                      title={isMain ? '当前主用模型' : '点击设为主用模型'}
                    >
                      <span>{isMain ? `★ ${m}` : m}</span>
                      {inPicked && form.selectedModels.length > 1 && (
                        <button
                          type="button"
                          className="cc-model-remove"
                          aria-label={`移除 ${m}`}
                          onClick={e => {
                            e.stopPropagation();
                            setForm(f => {
                              const nextSelected = f.selectedModels.filter(x => x !== m);
                              return {
                                ...f,
                                selectedModels: nextSelected,
                                model: f.model === m ? (nextSelected[0] ?? '') : f.model
                              };
                            });
                          }}
                        >
                          ✕
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {form.protocol !== 'ollama' && (
            <div className="form-group">
              <div className="cc-field-head">
                <label>
                  API Key
                  {form.hasExistingKey && !form.clearApiKey && (
                    <span style={{ color: 'var(--accent-teal)', fontWeight: 400 }}>
                      ✓ 已加密存储在系统 Keyring（留空则保留原密钥）
                    </span>
                  )}
                </label>
                {form.hasExistingKey && (
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    style={{ color: 'var(--accent-rose)' }}
                    onClick={() => setForm(f => ({ ...f, apiKey: '', clearApiKey: !f.clearApiKey }))}
                  >
                    {form.clearApiKey ? '撤销清除' : '清除旧密钥'}
                  </button>
                )}
              </div>
              <div className="cc-key-input-row">
                <input
                  type={showKey ? 'text' : 'password'}
                  className="input cc-mono-input"
                  value={form.apiKey}
                  disabled={form.clearApiKey}
                  onChange={e => setForm(f => ({ ...f, apiKey: e.target.value }))}
                  placeholder={
                    form.clearApiKey
                      ? '保存后将移除该供应商密钥'
                      : form.hasExistingKey
                        ? '••••••••（已存在，输入新密钥将覆盖）'
                        : '输入 sk-... 或供应商 API Key'
                  }
                />
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => setShowKey(s => !s)}
                >
                  {showKey ? '🙈 隐藏' : '👁 显示'}
                </button>
              </div>
            </div>
          )}
        </div>

        <div className="cc-form-footer">
          <label className="cc-check-label">
            <input
              type="checkbox"
              checked={form.activate}
              onChange={e => setForm(f => ({ ...f, activate: e.target.checked }))}
            />
            <span>保存后立即设为当前活跃供应商</span>
          </label>
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              type="button"
              className="btn"
              disabled={saving}
              onClick={() => handleSave(false)}
            >
              {saving ? '保存中…' : '💾 保存供应商'}
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={saving}
              onClick={() => handleSave(true)}
            >
              {saving ? '处理中…' : '💾 保存并测试连接'}
            </button>
          </div>
        </div>
      </div>

      <ModelPickerModal
        open={pickerOpen}
        loading={pickerLoading}
        error={pickerError}
        models={probedModels}
        selectedIds={form.selectedModels}
        activeModel={form.model}
        protocolLabel={PROTOCOL_LABELS[form.protocol]}
        onRefresh={() => void probeModelsForForm()}
        onClose={() => setPickerOpen(false)}
        onApply={(nextSelected, nextActiveModel) => {
          setForm(f => ({
            ...f,
            selectedModels: nextSelected,
            model: nextActiveModel || f.model
          }));
          setPickerOpen(false);
        }}
      />
    </div>
  );
};
