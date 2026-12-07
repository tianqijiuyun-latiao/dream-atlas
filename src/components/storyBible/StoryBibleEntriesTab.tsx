import React, { useEffect, useMemo, useRef, useState } from 'react';
import { bridge } from '../../services/bridge';
import {
  DreamRecordDto,
  SeriesBibleCategory,
  SeriesBibleEntryDto,
  SeriesBibleStatus,
  getDreamDisplayTitle
} from '../../types/domain';

export const BIBLE_CATEGORIES: SeriesBibleCategory[] = [
  'world_rule',
  'foreshadow',
  'character',
  'location'
];

export const BIBLE_CATEGORY_META: Record<
  SeriesBibleCategory,
  {
    label: string;
    icon: string;
    bg: string;
    color: string;
    border: string;
    titlePlaceholder: string;
    contentPlaceholder: string;
  }
> = {
  world_rule: {
    label: '世界法则',
    icon: '🌌',
    bg: 'var(--accent-primary-soft)',
    color: 'var(--accent-primary)',
    border: 'rgba(126, 148, 255, 0.34)',
    titlePlaceholder: '例如：潮汐倒流定律 / 镜面不可越界法则',
    contentPlaceholder: '记录该连续梦系列底层运行的物理规律、时间流速、禁忌代价或梦境法则...'
  },
  foreshadow: {
    label: '伏笔线索',
    icon: '🪝',
    bg: 'var(--accent-amber-soft)',
    color: 'var(--accent-amber)',
    border: 'rgba(245, 185, 113, 0.36)',
    titlePlaceholder: '例如：缺失第七节车厢的铜钥匙',
    contentPlaceholder: '记录尚未解释的异常细节、人物台词暗喻或需要后续梦境呼应回收的线索...'
  },
  character: {
    label: '人物档案',
    icon: '👤',
    bg: 'var(--accent-teal-soft)',
    color: 'var(--accent-teal)',
    border: 'rgba(56, 226, 199, 0.34)',
    titlePlaceholder: '例如：守塔人林默',
    contentPlaceholder: '补充人物外貌特征、与主角的关系、核心执念、立场变化与关键台词...'
  },
  location: {
    label: '地标设定',
    icon: '🏛️',
    bg: 'var(--accent-violet-soft)',
    color: 'var(--accent-violet)',
    border: 'rgba(176, 142, 255, 0.34)',
    titlePlaceholder: '例如：沉没的钟楼图书馆',
    contentPlaceholder: '描述地标的空间结构、光线氛围、感官印象及与其他梦境场景的连接通道...'
  }
};

export interface BibleFormState {
  id?: string;
  category: SeriesBibleCategory;
  title: string;
  content: string;
  status: SeriesBibleStatus;
  linkedDreamIds: string[];
}

export interface BibleFormRequest {
  key: number;
  category?: SeriesBibleCategory;
  entry?: SeriesBibleEntryDto;
}

export interface StoryBibleEntriesTabProps {
  seriesId: string;
  seriesDreams: DreamRecordDto[];
  bibleEntries: SeriesBibleEntryDto[];
  loading: boolean;
  formRequest?: BibleFormRequest | null;
  onEntriesChange: React.Dispatch<React.SetStateAction<SeriesBibleEntryDto[]>>;
  onJumpToDream: (dreamId: string) => void;
  onToast: (msg: string) => void;
}

function createEmptyForm(category: SeriesBibleCategory = 'world_rule'): BibleFormState {
  return {
    category,
    title: '',
    content: '',
    status: 'open',
    linkedDreamIds: []
  };
}

export const StoryBibleEntriesTab: React.FC<StoryBibleEntriesTabProps> = ({
  seriesId,
  seriesDreams,
  bibleEntries,
  loading,
  formRequest,
  onEntriesChange,
  onJumpToDream,
  onToast
}) => {
  const [bibleCategoryFilter, setBibleCategoryFilter] = useState<'all' | SeriesBibleCategory>('all');
  const [formOpen, setFormOpen] = useState(false);
  const [formState, setFormState] = useState<BibleFormState>(() => createEmptyForm());
  const [savingEntry, setSavingEntry] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const prevSeriesIdRef = useRef(seriesId);

  useEffect(() => {
    if (prevSeriesIdRef.current !== seriesId) {
      prevSeriesIdRef.current = seriesId;
      setBibleCategoryFilter('all');
      setFormOpen(false);
      setFormState(createEmptyForm());
      setConfirmDeleteId(null);
    }
  }, [seriesId]);

  useEffect(() => {
    if (!formRequest) return;
    if (formRequest.entry) {
      const entry = formRequest.entry;
      setFormState({
        id: entry.id,
        category: entry.category,
        title: entry.title,
        content: entry.content,
        status: entry.status,
        linkedDreamIds: [...entry.linkedDreamIds]
      });
    } else {
      setFormState(createEmptyForm(formRequest.category ?? 'world_rule'));
    }
    setFormOpen(true);
    setConfirmDeleteId(null);
  }, [formRequest]);

  const dreamById = useMemo(() => {
    const map = new Map<string, DreamRecordDto>();
    for (const d of seriesDreams) {
      map.set(d.id, d);
    }
    return map;
  }, [seriesDreams]);

  const filteredBibleEntries = useMemo(() => {
    if (bibleCategoryFilter === 'all') return bibleEntries;
    return bibleEntries.filter(e => e.category === bibleCategoryFilter);
  }, [bibleEntries, bibleCategoryFilter]);

  const bibleCategoryCounts = useMemo(() => {
    const counts: Record<SeriesBibleCategory, number> = {
      world_rule: 0,
      foreshadow: 0,
      character: 0,
      location: 0
    };
    for (const entry of bibleEntries) {
      counts[entry.category] = (counts[entry.category] ?? 0) + 1;
    }
    return counts;
  }, [bibleEntries]);

  const openCreateForm = (category: SeriesBibleCategory = 'world_rule') => {
    setFormState(createEmptyForm(category));
    setFormOpen(true);
    setConfirmDeleteId(null);
  };

  const openEditForm = (entry: SeriesBibleEntryDto) => {
    setFormState({
      id: entry.id,
      category: entry.category,
      title: entry.title,
      content: entry.content,
      status: entry.status,
      linkedDreamIds: [...entry.linkedDreamIds]
    });
    setFormOpen(true);
    setConfirmDeleteId(null);
  };

  const toggleLinkedDream = (dreamId: string) => {
    setFormState(prev => {
      const exists = prev.linkedDreamIds.includes(dreamId);
      return {
        ...prev,
        linkedDreamIds: exists
          ? prev.linkedDreamIds.filter(id => id !== dreamId)
          : [...prev.linkedDreamIds, dreamId]
      };
    });
  };

  const handleSaveBibleEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedTitle = formState.title.trim();
    if (!trimmedTitle) {
      onToast('请填写设定条目标题');
      return;
    }

    setSavingEntry(true);
    try {
      const res = await bridge.upsertSeriesBibleEntry({
        id: formState.id,
        seriesId,
        category: formState.category,
        title: trimmedTitle,
        content: formState.content.trim(),
        status: formState.category === 'foreshadow' ? formState.status : 'open',
        linkedDreamIds: formState.linkedDreamIds
      });

      if (!res.ok || !res.data) {
        onToast(res.error?.message ?? '保存设定条目失败');
        return;
      }

      const saved = res.data;
      onEntriesChange(prev => {
        const exists = prev.some(item => item.id === saved.id);
        return exists
          ? prev.map(item => (item.id === saved.id ? saved : item))
          : [saved, ...prev];
      });
      setFormOpen(false);
      setFormState(createEmptyForm(formState.category));
      onToast(formState.id ? '已更新设定条目' : '已新增设定条目');
    } finally {
      setSavingEntry(false);
    }
  };

  const handleToggleForeshadowStatus = async (entry: SeriesBibleEntryDto) => {
    const nextStatus: SeriesBibleStatus = entry.status === 'open' ? 'resolved' : 'open';
    const res = await bridge.upsertSeriesBibleEntry({
      id: entry.id,
      seriesId: entry.seriesId,
      category: entry.category,
      title: entry.title,
      content: entry.content,
      status: nextStatus,
      linkedDreamIds: entry.linkedDreamIds
    });

    if (!res.ok || !res.data) {
      onToast(res.error?.message ?? '切换伏笔状态失败');
      return;
    }

    const updated = res.data;
    onEntriesChange(prev => prev.map(item => (item.id === updated.id ? updated : item)));
    onToast(
      nextStatus === 'resolved'
        ? `伏笔「${updated.title}」已标记为已回收`
        : `伏笔「${updated.title}」已重新开启`
    );
  };

  const handleDeleteBibleEntry = async (entryId: string) => {
    const res = await bridge.deleteSeriesBibleEntry(entryId, seriesId);
    if (!res.ok) {
      onToast(res.error?.message ?? '删除设定条目失败');
      return;
    }
    onEntriesChange(prev => prev.filter(item => item.id !== entryId));
    setConfirmDeleteId(null);
    onToast('已删除设定条目');
  };

  const activeCategoryMeta = BIBLE_CATEGORY_META[formState.category];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {/* 顶部分类筛选与新增按钮 */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
          flexWrap: 'wrap'
        }}
      >
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <button
            type="button"
            className={`btn btn-sm ${bibleCategoryFilter === 'all' ? 'btn-primary' : ''}`}
            onClick={() => setBibleCategoryFilter('all')}
          >
            全部 ({bibleEntries.length})
          </button>
          {BIBLE_CATEGORIES.map(cat => {
            const meta = BIBLE_CATEGORY_META[cat];
            const active = bibleCategoryFilter === cat;
            return (
              <button
                key={cat}
                type="button"
                className={`btn btn-sm ${active ? 'btn-primary' : ''}`}
                onClick={() => setBibleCategoryFilter(cat)}
              >
                {meta.icon} {meta.label} ({bibleCategoryCounts[cat]})
              </button>
            );
          })}
        </div>

        <button
          type="button"
          className="btn btn-sm btn-teal"
          onClick={() =>
            openCreateForm(bibleCategoryFilter === 'all' ? 'world_rule' : bibleCategoryFilter)
          }
        >
          + 新增设定条目
        </button>
      </div>

      {/* 新增 / 编辑表单 */}
      {formOpen && (
        <form
          onSubmit={handleSaveBibleEntry}
          className="sec-card"
          style={{
            background: 'var(--bg-panel)',
            borderColor: 'var(--accent-primary)',
            display: 'flex',
            flexDirection: 'column',
            gap: 10
          }}
        >
          <div className="sec-card-title" style={{ marginBottom: 2 }}>
            <span>{formState.id ? '✏️ 编辑设定条目' : '✨ 新建设定条目'}</span>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => setFormOpen(false)}
            >
              收起
            </button>
          </div>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: formState.category === 'foreshadow' ? '1fr 1fr' : '1fr',
              gap: 8
            }}
          >
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
              <span style={{ color: 'var(--text-secondary)' }}>设定分类</span>
              <select
                className="input"
                value={formState.category}
                onChange={e =>
                  setFormState(prev => ({
                    ...prev,
                    category: e.target.value as SeriesBibleCategory
                  }))
                }
              >
                {BIBLE_CATEGORIES.map(cat => (
                  <option key={cat} value={cat}>
                    {BIBLE_CATEGORY_META[cat].icon} {BIBLE_CATEGORY_META[cat].label}
                  </option>
                ))}
              </select>
            </label>

            {formState.category === 'foreshadow' && (
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
                <span style={{ color: 'var(--text-secondary)' }}>伏笔状态</span>
                <select
                  className="input"
                  value={formState.status}
                  onChange={e =>
                    setFormState(prev => ({
                      ...prev,
                      status: e.target.value as SeriesBibleStatus
                    }))
                  }
                >
                  <option value="open">⏳ 未解 (open)</option>
                  <option value="resolved">✓ 已回收 (resolved)</option>
                </select>
              </label>
            )}
          </div>

          <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
            <span style={{ color: 'var(--text-secondary)' }}>条目标题</span>
            <input
              className="input"
              type="text"
              value={formState.title}
              onChange={e => setFormState(prev => ({ ...prev, title: e.target.value }))}
              placeholder={activeCategoryMeta.titlePlaceholder}
            />
          </label>

          <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
            <span style={{ color: 'var(--text-secondary)' }}>详细设定与备注</span>
            <textarea
              className="input"
              rows={3}
              style={{ resize: 'vertical', lineHeight: 1.55 }}
              value={formState.content}
              onChange={e => setFormState(prev => ({ ...prev, content: e.target.value }))}
              placeholder={activeCategoryMeta.contentPlaceholder}
            />
          </label>

          {/* 关联本系列梦境 */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
              关联梦境篇章（已选 {formState.linkedDreamIds.length} 篇）
            </span>
            {seriesDreams.length === 0 ? (
              <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                当前系列暂无可关联梦境。
              </span>
            ) : (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {seriesDreams.map((d, idx) => {
                  const selected = formState.linkedDreamIds.includes(d.id);
                  return (
                    <button
                      key={d.id}
                      type="button"
                      className={`btn btn-sm ${selected ? 'btn-teal' : ''}`}
                      onClick={() => toggleLinkedDream(d.id)}
                    >
                      {selected ? '✓ ' : ''}#{idx + 1} {getDreamDisplayTitle(d).text}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 4 }}>
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              onClick={() => setFormOpen(false)}
            >
              取消
            </button>
            <button
              type="submit"
              className="btn btn-sm btn-primary"
              disabled={savingEntry}
            >
              {savingEntry ? '保存中…' : formState.id ? '保存修改' : '确认添加'}
            </button>
          </div>
        </form>
      )}

      {/* 条目列表 */}
      {loading ? (
        <div className="sec-card" style={{ textAlign: 'center', padding: 28, color: 'var(--text-secondary)' }}>
          正在加载设定集条目…
        </div>
      ) : filteredBibleEntries.length === 0 ? (
        <div className="sec-card" style={{ textAlign: 'center', padding: '28px 16px' }}>
          <div style={{ fontSize: 22, marginBottom: 6 }}>🌌</div>
          <div style={{ fontSize: 13.5, fontWeight: 600 }}>暂无匹配的设定条目</div>
          <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', marginTop: 4 }}>
            点击右上角「+ 新增设定条目」，沉淀连续梦的世界法则、未解伏笔、人物档案或核心地标。
          </div>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {filteredBibleEntries.map(entry => {
            const catMeta = BIBLE_CATEGORY_META[entry.category];
            const isForeshadow = entry.category === 'foreshadow';
            const isResolved = entry.status === 'resolved';

            return (
              <div
                key={entry.id}
                className="sec-card"
                style={{
                  background: 'var(--bg-panel)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 8
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 10,
                    flexWrap: 'wrap'
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <span
                      className="mini-tag"
                      style={{
                        background: catMeta.bg,
                        color: catMeta.color,
                        border: `1px solid ${catMeta.border}`
                      }}
                    >
                      {catMeta.icon} {catMeta.label}
                    </span>

                    {isForeshadow && (
                      <button
                        type="button"
                        className={`btn btn-sm ${isResolved ? 'btn-teal' : 'btn-amber'}`}
                        style={{ padding: '2px 8px', fontSize: 11.5 }}
                        onClick={() => handleToggleForeshadowStatus(entry)}
                        title="点击切换伏笔回收状态"
                      >
                        {isResolved ? '✓ 已回收' : '⏳ 未解'}
                      </button>
                    )}

                    <span style={{ fontWeight: 600, fontSize: 14 }}>{entry.title}</span>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => openEditForm(entry)}
                    >
                      编辑
                    </button>
                    {confirmDeleteId === entry.id ? (
                      <>
                        <button
                          type="button"
                          className="btn btn-sm btn-danger"
                          onClick={() => handleDeleteBibleEntry(entry.id)}
                        >
                          确认删除
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm btn-ghost"
                          onClick={() => setConfirmDeleteId(null)}
                        >
                          取消
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        style={{ color: 'var(--danger)' }}
                        onClick={() => setConfirmDeleteId(entry.id)}
                      >
                        删除
                      </button>
                    )}
                  </div>
                </div>

                {entry.content && (
                  <div
                    style={{
                      fontSize: 12.5,
                      color: 'var(--text-secondary)',
                      lineHeight: 1.65,
                      whiteSpace: 'pre-wrap'
                    }}
                  >
                    {entry.content}
                  </div>
                )}

                {entry.linkedDreamIds.length > 0 && (
                  <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
                    <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>关联梦境：</span>
                    {entry.linkedDreamIds.map(did => {
                      const linked = dreamById.get(did);
                      if (!linked) return null;
                      return (
                        <button
                          key={did}
                          type="button"
                          className="btn btn-ghost btn-sm"
                          style={{
                            padding: '2px 7px',
                            fontSize: 11.5,
                            border: '1px solid var(--border-subtle)',
                            background: 'rgba(140, 160, 210, 0.08)'
                          }}
                          onClick={() => onJumpToDream(did)}
                        >
                          ↗ {getDreamDisplayTitle(linked).text}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
