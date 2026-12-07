import React, { useEffect, useMemo, useState } from 'react';
import { ProviderModelItemDto } from '../types/domain';

interface ModelPickerModalProps {
  open: boolean;
  loading: boolean;
  error: string | null;
  models: ProviderModelItemDto[];
  selectedIds: string[];
  activeModel: string;
  protocolLabel: string;
  onRefresh: () => void;
  onClose: () => void;
  onApply: (nextSelected: string[], nextActiveModel: string) => void;
}

function formatContextWindow(tokens?: number | null): string | null {
  if (!tokens || tokens <= 0) return null;
  if (tokens >= 1000) {
    return `${Math.round(tokens / 1000)}K`;
  }
  return `${tokens}`;
}

export const ModelPickerModal: React.FC<ModelPickerModalProps> = ({
  open,
  loading,
  error,
  models,
  selectedIds,
  activeModel,
  protocolLabel,
  onRefresh,
  onClose,
  onApply
}) => {
  const [search, setSearch] = useState('');
  const [onlySelected, setOnlySelected] = useState(false);
  const [draftSelected, setDraftSelected] = useState<string[]>([]);
  const [draftActive, setDraftActive] = useState('');

  useEffect(() => {
    if (!open) return;
    setSearch('');
    setOnlySelected(false);
    const initial = Array.from(new Set([...selectedIds, activeModel].filter(Boolean)));
    setDraftSelected(initial);
    setDraftActive(activeModel || initial[0] || '');
  }, [open, selectedIds, activeModel]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, onClose]);

  const mergedList = useMemo<ProviderModelItemDto[]>(() => {
    const map = new Map<string, ProviderModelItemDto>();
    for (const item of models) {
      map.set(item.id, item);
    }
    for (const id of draftSelected) {
      if (!map.has(id)) {
        map.set(id, {
          id,
          ownedBy: protocolLabel,
          contextWindow: null,
          tags: ['已选']
        });
      }
    }
    return Array.from(map.values());
  }, [models, draftSelected, protocolLabel]);

  const selectedSet = useMemo(() => new Set(draftSelected), [draftSelected]);

  const filteredList = useMemo(() => {
    const q = search.trim().toLowerCase();
    return mergedList.filter(item => {
      if (onlySelected && !selectedSet.has(item.id)) return false;
      if (!q) return true;
      return (
        item.id.toLowerCase().includes(q) ||
        item.ownedBy.toLowerCase().includes(q) ||
        item.tags.some(t => t.toLowerCase().includes(q))
      );
    });
  }, [mergedList, onlySelected, selectedSet, search]);

  if (!open) return null;

  const toggleModel = (id: string) => {
    setDraftSelected(prev => {
      if (prev.includes(id)) {
        const next = prev.filter(x => x !== id);
        if (draftActive === id) {
          setDraftActive(next[0] ?? '');
        }
        return next;
      }
      const next = [...prev, id];
      if (!draftActive) setDraftActive(id);
      return next;
    });
  };

  const selectAllVisible = () => {
    const visibleIds = filteredList.map(m => m.id);
    setDraftSelected(prev => Array.from(new Set([...prev, ...visibleIds])));
    if (!draftActive && visibleIds.length > 0) {
      setDraftActive(visibleIds[0]);
    }
  };

  const clearAllVisible = () => {
    const visibleSet = new Set(filteredList.map(m => m.id));
    setDraftSelected(prev => {
      const next = prev.filter(id => !visibleSet.has(id));
      if (visibleSet.has(draftActive)) {
        setDraftActive(next[0] ?? '');
      }
      return next;
    });
  };

  const handleApply = () => {
    const nextActive =
      draftActive && draftSelected.includes(draftActive)
        ? draftActive
        : draftSelected[0] || activeModel;
    onApply(draftSelected, nextActive);
  };

  return (
    <div
      className="modal-backdrop model-picker-backdrop"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="选择模型"
    >
      <div className="modal model-picker-modal" onClick={e => e.stopPropagation()}>
        <div className="modal-header model-picker-header">
          <div>
            <div className="modal-title">选择模型</div>
            <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
              勾选的模型会加入常用列表并设为主用，取消勾选会从列表中移除。
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              disabled={loading}
              onClick={onRefresh}
              title="重新从端点拉取模型列表"
            >
              {loading ? '拉取中…' : '🔄 刷新'}
            </button>
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              onClick={onClose}
              aria-label="关闭选择模型弹窗"
            >
              ✕
            </button>
          </div>
        </div>

        <div className="model-picker-body">
          <div className="model-picker-search-row">
            <input
              type="text"
              className="input model-picker-search"
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="🔍 搜索模型名称、标签或归属..."
              autoFocus
            />
            <button type="button" className="btn btn-sm" onClick={selectAllVisible}>
              全选
            </button>
            <button type="button" className="btn btn-sm" onClick={clearAllVisible}>
              全不选
            </button>
          </div>

          <div className="model-picker-meta-row">
            <span>
              已选 <strong>{draftSelected.length}</strong> / 共 {mergedList.length}
            </span>
            <label className="model-picker-only-check">
              <input
                type="checkbox"
                checked={onlySelected}
                onChange={e => setOnlySelected(e.target.checked)}
              />
              <span>只看已选</span>
            </label>
          </div>

          {error && (
            <div className="model-picker-error">
              <span>⚠ {error}</span>
              <button type="button" className="btn btn-sm" onClick={onRefresh} disabled={loading}>
                重试获取
              </button>
            </div>
          )}

          <div className="model-picker-list">
            {loading && mergedList.length === 0 ? (
              <div className="model-picker-empty">
                正在连接端点获取模型列表…
              </div>
            ) : filteredList.length === 0 ? (
              <div className="model-picker-empty">
                {search || onlySelected
                  ? '没有匹配条件的模型，可尝试清空搜索或取消「只看已选」'
                  : '端点未返回可用模型，请检查 Base URL、API Key 或点击右上角刷新'}
              </div>
            ) : (
              filteredList.map(item => {
                const checked = selectedSet.has(item.id);
                const isMain = draftActive === item.id;
                const ctxLabel = formatContextWindow(item.contextWindow);
                const metaParts = [ctxLabel, ...item.tags].filter(Boolean);
                return (
                  <div
                    key={item.id}
                    className={`model-picker-row ${checked ? 'selected' : ''}`}
                    onClick={() => toggleModel(item.id)}
                  >
                    <div className="model-picker-row-left">
                      <span className={`model-picker-box ${checked ? 'checked' : ''}`}>
                        {checked ? '✓' : ''}
                      </span>
                      <span className="model-picker-id">{item.id}</span>
                      {isMain && <span className="model-picker-main-tag">主用</span>}
                    </div>

                    <div className="model-picker-row-mid">
                      {metaParts.length > 0 ? metaParts.join(' · ') : '—'}
                    </div>

                    <div className="model-picker-row-right">
                      {checked && !isMain && (
                        <button
                          type="button"
                          className="model-picker-set-main"
                          onClick={e => {
                            e.stopPropagation();
                            setDraftActive(item.id);
                          }}
                        >
                          设为主用
                        </button>
                      )}
                      <span className="model-picker-owner">{item.ownedBy || protocolLabel}</span>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        <div className="modal-footer">
          <span className="muted" style={{ fontSize: 12 }}>
            {draftActive ? `当前主用模型：${draftActive}` : '请至少选择 1 个模型'}
          </span>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="btn" onClick={onClose}>
              取消
            </button>
            <button type="button" className="btn btn-primary" onClick={handleApply}>
              应用
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
