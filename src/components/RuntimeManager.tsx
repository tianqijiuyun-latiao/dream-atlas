import React, { useCallback, useEffect, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import { open as openDialog } from '@tauri-apps/plugin-dialog';
import { bridge, isTauriRuntime } from '../services/bridge';
import { useVaultStore } from '../store/useVaultStore';
import {
  EmbedProbeResultDto,
  RuntimeProgressEvent,
  RuntimeStatusDto,
  VectorIndexStatusDto,
  WhisperConfigDto
} from '../types/domain';

interface RuntimeManagerProps {
  onToast: (msg: string) => void;
}

export const RuntimeManager: React.FC<RuntimeManagerProps> = ({ onToast }) => {
  const refreshProviders = useVaultStore(s => s.refreshProviders);
  const aiMode = useVaultStore(s => s.vault.aiMode);
  const providers = useVaultStore(s => s.providers);

  const [runtimeStatus, setRuntimeStatus] = useState<RuntimeStatusDto | null>(null);
  const [vecStatus, setVecStatus] = useState<VectorIndexStatusDto | null>(null);
  const [embedProbe, setEmbedProbe] = useState<EmbedProbeResultDto | null>(null);
  const [probingEmbed, setProbingEmbed] = useState(false);
  const [rebuildingVec, setRebuildingVec] = useState(false);
  const [customEmbedInput, setCustomEmbedInput] = useState('');

  const [whisperTier, setWhisperTier] = useState<'base' | 'small'>('base');
  const [whisperCfg, setWhisperCfg] = useState<WhisperConfigDto>({
    cliPath: '',
    modelPath: '',
    apiModel: 'whisper-1'
  });

  const [customOllamaModel, setCustomOllamaModel] = useState('');
  const [activeTaskId, setActiveTaskId] = useState<string | null>(null);
  const [progress, setProgress] = useState<RuntimeProgressEvent | null>(null);

  const refreshAll = useCallback(async () => {
    const [rtRes, vecRes, wRes] = await Promise.all([
      bridge.getRuntimeStatus(),
      bridge.getVectorStatus(),
      bridge.getWhisperConfig()
    ]);
    if (rtRes.ok && rtRes.data) {
      setRuntimeStatus(rtRes.data);
      setCustomEmbedInput(rtRes.data.activeEmbedModel || '');
    }
    if (vecRes.ok && vecRes.data) setVecStatus(vecRes.data);
    if (wRes.ok && wRes.data) setWhisperCfg(wRes.data);
  }, []);

  useEffect(() => {
    void refreshAll();
  }, [refreshAll, aiMode, providers.length]);

  useEffect(() => {
    if (!isTauriRuntime()) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void listen<RuntimeProgressEvent>('runtime://progress', ev => {
      if (!disposed) {
        setProgress(ev.payload);
      }
    }).then(fn => {
      if (disposed) fn();
      else unlisten = fn;
    });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  const formatMb = (bytes: number) => `${(bytes / (1024 * 1024)).toFixed(1)} MB`;

  const handleProbeEmbed = async () => {
    setProbingEmbed(true);
    try {
      const res = await bridge.probeEmbeddingCapabilities();
      if (res.ok && res.data) {
        setEmbedProbe(res.data);
        setCustomEmbedInput(res.data.currentEmbedModel || res.data.testedModel || '');
        if (res.data.supported) {
          onToast(res.data.message);
          await refreshProviders();
          await refreshAll();
        }
      } else {
        onToast(res.error?.message ?? '检测向量模型失败');
      }
    } finally {
      setProbingEmbed(false);
    }
  };

  const handleSelectEmbedModel = async (model: string) => {
    const clean = model.trim();
    if (!clean) return;
    const res = await bridge.setActiveEmbedModel(clean);
    if (res.ok) {
      setCustomEmbedInput(clean);
      await refreshProviders();
      await refreshAll();
      onToast(`已将当前供应商的向量模型设为「${clean}」`);
    } else {
      onToast(res.error?.message ?? '更新向量模型失败');
    }
  };

  const handleInstallWhisper = async () => {
    if (!isTauriRuntime()) {
      onToast('浏览器预览模式不支持本地引擎下载，请在桌面端客户端中一键安装');
      return;
    }
    const tid = `rt_whisper_${Date.now()}`;
    setActiveTaskId(tid);
    setProgress({
      taskId: tid,
      component: 'whisper',
      stage: 'downloading',
      message: '准备下载离线语音引擎 (Whisper.cpp)…',
      downloadedBytes: 0,
      totalBytes: null,
      percent: 0
    });
    try {
      const res = await bridge.installWhisperRuntime(tid, whisperTier);
      if (res.ok && res.data) {
        setRuntimeStatus(res.data);
        await refreshAll();
        onToast('🎉 离线语音转写引擎已自动安装并自检通过！');
      } else {
        onToast(res.error?.message ?? '安装离线语音引擎失败');
      }
    } finally {
      setActiveTaskId(null);
      window.setTimeout(() => setProgress(null), 1500);
    }
  };

  const handleUninstallWhisper = async () => {
    const res = await bridge.uninstallWhisperRuntime();
    if (res.ok && res.data) {
      setRuntimeStatus(res.data);
      await refreshAll();
      onToast('已卸载托管的本地语音引擎并释放空间');
    } else {
      onToast(res.error?.message ?? '卸载失败');
    }
  };

  const handleInstallOllama = async () => {
    if (!isTauriRuntime()) {
      onToast('请在桌面端客户端中使用一键下载安装 Ollama');
      return;
    }
    const tid = `rt_ollama_${Date.now()}`;
    setActiveTaskId(tid);
    setProgress({
      taskId: tid,
      component: 'ollama',
      stage: 'downloading',
      message: '正在准备下载 Ollama 官方安装程序…',
      downloadedBytes: 0,
      totalBytes: null,
      percent: 0
    });
    try {
      const res = await bridge.installOllamaRuntime(tid);
      if (res.ok && res.data) {
        setRuntimeStatus(res.data);
        onToast('已拉起 Ollama 安装向导，完成安装后点「刷新状态」即可使用');
      } else {
        onToast(res.error?.message ?? '下载安装 Ollama 失败');
      }
    } finally {
      setActiveTaskId(null);
      window.setTimeout(() => setProgress(null), 1500);
    }
  };

  const handleStartOllama = async () => {
    const res = await bridge.startOllamaService();
    if (res.ok && res.data) {
      setRuntimeStatus(res.data);
      onToast(res.data.ollamaRunning ? 'Ollama 本地服务已启动！' : '正在启动 Ollama，请稍候点刷新查看');
    } else {
      onToast(res.error?.message ?? '启动 Ollama 失败');
    }
  };

  const handlePullOllamaModel = async (modelName: string) => {
    const clean = modelName.trim();
    if (!clean) {
      onToast('请输入要拉取的模型名称');
      return;
    }
    if (!isTauriRuntime()) {
      onToast('请在桌面端中一键拉取本地模型');
      return;
    }
    const tid = `rt_pull_${Date.now()}`;
    setActiveTaskId(tid);
    setProgress({
      taskId: tid,
      component: 'ollama_model',
      stage: 'pulling',
      message: `准备拉取模型 ${clean}…`,
      downloadedBytes: 0,
      totalBytes: null,
      percent: 0
    });
    try {
      const res = await bridge.pullOllamaModel(tid, clean);
      if (res.ok && res.data) {
        setRuntimeStatus(res.data);
        setCustomOllamaModel('');
        await refreshProviders();
        await refreshAll();
        onToast(`🎉 本地模型 ${clean} 安装完成，已自动同步到供应商配置！`);
      } else {
        onToast(res.error?.message ?? `拉取模型 ${clean} 失败`);
      }
    } finally {
      setActiveTaskId(null);
      window.setTimeout(() => setProgress(null), 1500);
    }
  };

  const pickFilePath = async (title: string, target: 'cliPath' | 'modelPath') => {
    if (!isTauriRuntime()) return;
    const selected = await openDialog({ directory: false, multiple: false, title });
    if (typeof selected === 'string' && selected) {
      setWhisperCfg(prev => ({ ...prev, [target]: selected }));
    }
  };

  const candidateEmbedModels = Array.from(
    new Set(
      [
        ...(embedProbe?.availableModels ?? []),
        runtimeStatus?.activeEmbedModel || '',
        customEmbedInput
      ].filter(Boolean)
    )
  );

  return (
    <>
      {/* 1. 本地语义向量索引（云端自动探测 / 本地 Ollama 渐进增强） */}
      <div className="sec-card">
        <div className="sec-card-title">
          <span>🧠 本地语义向量索引（跨词跨年相似梦召回）</span>
          <span
            className="mini-tag"
            style={{ color: vecStatus?.indexedCount ? 'var(--accent-teal)' : 'var(--text-muted)' }}
          >
            {vecStatus ? `已索引 ${vecStatus.indexedCount} / ${vecStatus.totalDreams} 场` : '读取中…'}
          </span>
        </div>

        <div className="muted" style={{ fontSize: 12, marginBottom: 10, lineHeight: 1.55 }}>
          不用搜字面原词也能找回意象相似的老梦（例如搜「车站」召回「月台/铁轨」）。优先自动复用你现有的云端中转站或本地 Ollama；
          <b style={{ color: 'var(--text-secondary)' }}>若中转站未开放向量接口，软件内置的 FTS5 + 实体图谱匹配仍可 100% 正常使用。</b>
        </div>

        <div className="insp-card-stack">
          <div className="insp-action-row">
            <button
              type="button"
              className="btn insp-btn"
              disabled={probingEmbed}
              onClick={() => void handleProbeEmbed()}
            >
              {probingEmbed ? '检测中…' : '🔍 自动检测可用向量模型'}
            </button>
            <button
              type="button"
              className="btn btn-primary insp-btn"
              disabled={rebuildingVec}
              onClick={async () => {
                setRebuildingVec(true);
                try {
                  const res = await bridge.rebuildEmbeddings();
                  if (res.ok && res.data) {
                    setVecStatus(res.data);
                    onToast(`语义向量索引构建完成（${res.data.indexedCount}/${res.data.totalDreams} 场）`);
                  } else {
                    onToast(res.error?.message ?? '构建向量索引失败，请先点击「自动检测可用向量模型」确认向量模型可用');
                  }
                } finally {
                  setRebuildingVec(false);
                }
              }}
            >
              {rebuildingVec ? '构建中…' : '🔄 一键构建/更新向量索引'}
            </button>
          </div>

          {embedProbe && (
            <div
              className="rt-probe-banner"
              style={{
                borderColor: embedProbe.supported
                  ? 'rgba(56, 226, 199, 0.4)'
                  : 'rgba(245, 185, 113, 0.38)',
                background: embedProbe.supported
                  ? 'rgba(56, 226, 199, 0.08)'
                  : 'rgba(245, 185, 113, 0.07)',
                color: embedProbe.supported ? 'var(--accent-teal)' : 'var(--text-secondary)'
              }}
            >
              {embedProbe.message}
            </div>
          )}

          {aiMode !== 'offline' && (
            <div className="insp-subpanel">
              <div className="insp-field-label">
                <span>
                  当前供应商（{runtimeStatus?.activeProviderName || '默认'}）向量模型
                </span>
                {vecStatus?.sqliteVecEnabled && (
                  <span style={{ color: 'var(--accent-teal)' }}>sqlite-vec 原生加速</span>
                )}
              </div>
              {candidateEmbedModels.length > 0 && (
                <select
                  className="insp-select"
                  value={customEmbedInput}
                  onChange={e => void handleSelectEmbedModel(e.target.value)}
                >
                  {candidateEmbedModels.map(m => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              )}
              <div className="insp-action-row">
                <input
                  type="text"
                  className="input insp-input cc-mono-input"
                  value={customEmbedInput}
                  onChange={e => setCustomEmbedInput(e.target.value)}
                  placeholder="手填向量模型名，如 text-embedding-3-small / nomic-embed-text"
                />
                <button
                  type="button"
                  className="btn insp-btn"
                  disabled={!customEmbedInput.trim()}
                  onClick={() => void handleSelectEmbedModel(customEmbedInput)}
                >
                  应用模型
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* 2. 清晨离线语音转写引擎（Whisper.cpp 软件内全自动下载解压托管） */}
      <div className="sec-card">
        <div className="sec-card-title">
          <span>🎙️ 清晨语音转写引擎（一键托管安装 · 免配环境）</span>
          <span
            className="mini-tag"
            style={{
              color: runtimeStatus?.whisperReady ? 'var(--accent-teal)' : 'var(--text-muted)',
              background: runtimeStatus?.whisperReady ? 'var(--accent-teal-soft)' : undefined
            }}
          >
            {runtimeStatus?.whisperReady
              ? `✓ 离线就绪 · ${runtimeStatus.whisperModelName || '已配置'}`
              : '未安装本地引擎'}
          </span>
        </div>

        <div className="muted" style={{ fontSize: 12, marginBottom: 10, lineHeight: 1.55 }}>
          清晨 60s 速记支持先保存高保真 WAV 录音，再由软件内置下载的 Whisper.cpp <b>100% 离线转写</b>（免装系统插件，不弹窗）。未安装时也可自动尝试云端 Whisper API 回退。
        </div>

        <div className="rt-tier-row">
          <div className="segmented">
            <button
              type="button"
              className={whisperTier === 'base' ? 'active' : ''}
              disabled={Boolean(activeTaskId)}
              onClick={() => setWhisperTier('base')}
            >
              ⚡ 轻量极速版 (~68MB)
            </button>
            <button
              type="button"
              className={whisperTier === 'small' ? 'active' : ''}
              disabled={Boolean(activeTaskId)}
              onClick={() => setWhisperTier('small')}
            >
              🎯 中文高精版 (~199MB)
            </button>
          </div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-sm btn-primary"
              disabled={Boolean(activeTaskId)}
              onClick={() => void handleInstallWhisper()}
            >
              {activeTaskId?.startsWith('rt_whisper')
                ? '安装中…'
                : runtimeStatus?.whisperReady
                  ? '🔄 更新 / 切换模型版本'
                  : '⬇️ 一键下载并安装离线语音引擎'}
            </button>
            {runtimeStatus && runtimeStatus.whisperManagedBytes > 0 && (
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                style={{ color: 'var(--accent-rose)' }}
                disabled={Boolean(activeTaskId)}
                onClick={() => void handleUninstallWhisper()}
              >
                🗑 卸载 ({formatMb(runtimeStatus.whisperManagedBytes)})
              </button>
            )}
          </div>
        </div>

        {progress && progress.component === 'whisper' && (
          <div className="rt-progress-box">
            <div className="rt-progress-head">
              <span>{progress.message}</span>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                <span>{progress.percent}%</span>
                {activeTaskId && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    style={{ padding: '0 6px', color: 'var(--accent-rose)' }}
                    onClick={() => void bridge.cancelRuntimeTask(activeTaskId)}
                  >
                    ✕ 取消
                  </button>
                )}
              </span>
            </div>
            <div className="rt-progress-track">
              <div className="rt-progress-fill" style={{ width: `${progress.percent}%` }} />
            </div>
          </div>
        )}

        <details className="rt-advanced">
          <summary>高级选项：手动指定已有程序路径 / 云端回退模型 ({whisperCfg.apiModel})</summary>
          <div className="insp-card-stack" style={{ marginTop: 8 }}>
            <div className="insp-action-row">
              <input
                className="input insp-input"
                value={whisperCfg.cliPath}
                onChange={e => setWhisperCfg(c => ({ ...c, cliPath: e.target.value }))}
                placeholder="whisper-cli.exe 路径"
              />
              {isTauriRuntime() && (
                <button
                  type="button"
                  className="btn insp-btn"
                  onClick={() => void pickFilePath('选择 whisper-cli.exe', 'cliPath')}
                >
                  选择程序
                </button>
              )}
            </div>
            <div className="insp-action-row">
              <input
                className="input insp-input"
                value={whisperCfg.modelPath}
                onChange={e => setWhisperCfg(c => ({ ...c, modelPath: e.target.value }))}
                placeholder="GGML 模型文件路径 (.bin)"
              />
              {isTauriRuntime() && (
                <button
                  type="button"
                  className="btn insp-btn"
                  onClick={() => void pickFilePath('选择 ggml Whisper 模型文件', 'modelPath')}
                >
                  选择模型
                </button>
              )}
            </div>
            <div className="insp-action-row">
              <input
                className="input insp-input"
                value={whisperCfg.apiModel}
                onChange={e => setWhisperCfg(c => ({ ...c, apiModel: e.target.value }))}
                placeholder="云端 Whisper 回退模型（默认 whisper-1）"
              />
              <button
                type="button"
                className="btn insp-btn btn-primary"
                onClick={async () => {
                  const res = await bridge.saveWhisperConfig(whisperCfg);
                  if (res.ok && res.data) {
                    setWhisperCfg(res.data);
                    await refreshAll();
                    onToast('语音转写配置已保存');
                  }
                }}
              >
                💾 保存高级配置
              </button>
            </div>
          </div>
        </details>
      </div>

      {/* 3. 本地 Ollama 离线 AI 引擎（可选 · 一键安装 + 图形化拉模型） */}
      <div className="sec-card">
        <div className="sec-card-title">
          <span>🖥️ 本地 Ollama 离线 AI 引擎（可选 · 数据 0 出网）</span>
          <span
            className="mini-tag"
            style={{
              color: runtimeStatus?.ollamaRunning
                ? 'var(--accent-teal)'
                : runtimeStatus?.ollamaInstalled
                  ? 'var(--accent-amber)'
                  : 'var(--text-muted)'
            }}
          >
            {runtimeStatus?.ollamaRunning
              ? `✓ 服务运行中 · ${runtimeStatus.ollamaModels.length} 个模型`
              : runtimeStatus?.ollamaInstalled
                ? '已安装 · 未启动'
                : '未安装（可不装，用云端即可）'}
          </span>
        </div>

        <div className="muted" style={{ fontSize: 12, marginBottom: 10, lineHeight: 1.55 }}>
          <b>Ollama 是装在你自己电脑上的本地大模型运行管家</b>：无需买 API Key、断网可解梦、不触发云端内容拦截。
          如果你已经配置了好用的云端中转站，<b>完全不需要安装它</b>；需要极度私密离线体验时，点下方按钮全图形化完成安装与拉模型：
        </div>

        <div className="rt-status-row">
          {!runtimeStatus?.ollamaInstalled ? (
            <button
              type="button"
              className="btn btn-sm btn-primary"
              disabled={Boolean(activeTaskId)}
              onClick={() => void handleInstallOllama()}
            >
              {activeTaskId?.startsWith('rt_ollama_') ? '下载中…' : '⬇️ 一键下载并安装 Ollama'}
            </button>
          ) : !runtimeStatus?.ollamaRunning ? (
            <button
              type="button"
              className="btn btn-sm btn-teal"
              onClick={() => void handleStartOllama()}
            >
              ▶ 一键启动 Ollama 服务
            </button>
          ) : null}
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => void refreshAll()}
          >
            🔄 刷新状态
          </button>
        </div>

        {runtimeStatus?.ollamaRunning && (
          <div className="insp-subpanel" style={{ marginTop: 10 }}>
            <div className="insp-field-label">
              <span>本机已安装模型</span>
              <span>点击即可免命令行拉取推荐模型</span>
            </div>
            {runtimeStatus.ollamaModels.length > 0 && (
              <div className="rt-model-chips">
                {runtimeStatus.ollamaModels.map(m => (
                  <span key={m} className="mini-tag" style={{ color: 'var(--accent-teal)' }}>
                    ✓ {m}
                  </span>
                ))}
              </div>
            )}
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn btn-sm"
                disabled={Boolean(activeTaskId)}
                onClick={() => void handlePullOllamaModel('nomic-embed-text')}
              >
                ⬇️ 拉取本地向量模型 (nomic-embed-text · ~274MB)
              </button>
              <button
                type="button"
                className="btn btn-sm"
                disabled={Boolean(activeTaskId)}
                onClick={() => void handlePullOllamaModel('qwen2.5:7b')}
              >
                ⬇️ 拉取中文对话模型 (qwen2.5:7b · ~4.7GB)
              </button>
            </div>
            <div className="insp-action-row">
              <input
                type="text"
                className="input insp-input cc-mono-input"
                value={customOllamaModel}
                onChange={e => setCustomOllamaModel(e.target.value)}
                placeholder="或输入其他 Ollama 模型名，如 qwen2.5:3b / llama3.2"
              />
              <button
                type="button"
                className="btn insp-btn btn-primary"
                disabled={Boolean(activeTaskId) || !customOllamaModel.trim()}
                onClick={() => void handlePullOllamaModel(customOllamaModel)}
              >
                拉取
              </button>
            </div>
          </div>
        )}

        {progress && (progress.component === 'ollama' || progress.component === 'ollama_model') && (
          <div className="rt-progress-box">
            <div className="rt-progress-head">
              <span>{progress.message}</span>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                <span>{progress.percent}%</span>
                {activeTaskId && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    style={{ padding: '0 6px', color: 'var(--accent-rose)' }}
                    onClick={() => void bridge.cancelRuntimeTask(activeTaskId)}
                  >
                    ✕ 取消
                  </button>
                )}
              </span>
            </div>
            <div className="rt-progress-track">
              <div className="rt-progress-fill" style={{ width: `${progress.percent}%` }} />
            </div>
          </div>
        )}
      </div>
    </>
  );
};
