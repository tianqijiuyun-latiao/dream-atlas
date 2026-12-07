import React, { useEffect, useMemo, useState } from 'react';
import { save as saveDialog } from '@tauri-apps/plugin-dialog';
import { bridge, isTauriRuntime } from '../services/bridge';
import {
  DREAM_TYPES,
  DreamRecordDto,
  DreamSeriesDto,
  EntityDto,
  EntityType,
  SeriesBibleCategory,
  SeriesBibleEntryDto,
  SeriesBibleStatus,
  getDreamDisplayTitle
} from '../types/domain';

export interface StoryBibleModalProps {
  open: boolean;
  series: DreamSeriesDto | null;
  dreams: DreamRecordDto[];
  entities: EntityDto[];
  onClose: () => void;
  onOpenDream: (dreamId: string) => void;
  onToast: (msg: string) => void;
}

type StoryBibleTab = 'timeline' | 'lore' | 'bible' | 'export';

interface BibleFormState {
  id?: string;
  category: SeriesBibleCategory;
  title: string;
  content: string;
  status: SeriesBibleStatus;
  linkedDreamIds: string[];
}

interface AggregatedLoreEntity {
  entity: EntityDto;
  appearances: DreamRecordDto[];
}

const TAB_ITEMS: Array<{ id: StoryBibleTab; label: string }> = [
  { id: 'timeline', label: '📜 剧情时间轴' },
  { id: 'lore', label: '👥 人物与地点志' },
  { id: 'bible', label: '🌌 世界法则与伏笔' },
  { id: 'export', label: '📕 导出电子书' }
];

const BIBLE_CATEGORIES: SeriesBibleCategory[] = [
  'world_rule',
  'foreshadow',
  'character',
  'location'
];

const BIBLE_CATEGORY_META: Record<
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

const ENTITY_TYPE_META: Record<EntityType, { label: string; icon: string }> = {
  person: { label: '人物', icon: '👤' },
  location: { label: '地点', icon: '📍' },
  symbol: { label: '意象/物品', icon: '🔮' }
};

function createEmptyForm(category: SeriesBibleCategory = 'world_rule'): BibleFormState {
  return {
    category,
    title: '',
    content: '',
    status: 'open',
    linkedDreamIds: []
  };
}

function getDreamSnippet(dream: DreamRecordDto, maxLen = 136): string {
  const source =
    dream.rawContent?.trim() ||
    dream.acts
      .map(a => a.content.trim())
      .filter(Boolean)
      .join(' ');
  const cleaned = source.replace(/\[\[([^[\]]+)\]\]/g, '$1').replace(/\s+/g, ' ').trim();
  if (!cleaned) return '暂无正文记录，点击进入工作台补充梦境细节。';
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen)}…` : cleaned;
}

function getDreamWordCount(dream: DreamRecordDto): number {
  const baseText =
    dream.rawContent?.trim() ||
    dream.acts
      .map(a => a.content)
      .join('')
      .trim();
  const chapterText = dream.novelChapters.map(c => c.body).join('');
  return (baseText + chapterText).replace(/\s+/g, '').length;
}

function sanitizeFileName(name: string): string {
  const cleaned = name.replace(/[\\/:*?"<>|]/g, '_').trim();
  return cleaned || 'dream-atlas-series';
}

export const StoryBibleModal: React.FC<StoryBibleModalProps> = ({
  open,
  series,
  dreams,
  entities,
  onClose,
  onOpenDream,
  onToast
}) => {
  const [activeTab, setActiveTab] = useState<StoryBibleTab>('timeline');
  const [bibleEntries, setBibleEntries] = useState<SeriesBibleEntryDto[]>([]);
  const [loadingBible, setLoadingBible] = useState(false);

  const [loreFilter, setLoreFilter] = useState<'all' | EntityType>('all');
  const [bibleCategoryFilter, setBibleCategoryFilter] = useState<'all' | SeriesBibleCategory>('all');

  const [formOpen, setFormOpen] = useState(false);
  const [formState, setFormState] = useState<BibleFormState>(() => createEmptyForm());
  const [savingEntry, setSavingEntry] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const [exportingKind, setExportingKind] = useState<'epub' | 'html' | null>(null);
  const [lastExportMsg, setLastExportMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !series) return;
    let cancelled = false;

    setFormOpen(false);
    setFormState(createEmptyForm());
    setConfirmDeleteId(null);
    setLastExportMsg(null);
    setLoadingBible(true);

    bridge
      .listSeriesBibleEntries(series.id)
      .then(res => {
        if (cancelled) return;
        if (res.ok && res.data) {
          setBibleEntries(res.data);
        } else {
          setBibleEntries([]);
          if (res.error?.message) {
            onToast(res.error.message);
          }
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingBible(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, series?.id]);

  const seriesDreams = useMemo(() => {
    if (!series) return [];
    return dreams
      .filter(d => d.seriesId === series.id)
      .slice()
      .sort((a, b) => {
        if (a.eraOrder !== b.eraOrder) return a.eraOrder - b.eraOrder;
        const da = a.dreamDate ?? a.createdAt;
        const db = b.dreamDate ?? b.createdAt;
        return da.localeCompare(db);
      });
  }, [dreams, series]);

  const dreamById = useMemo(() => {
    const map = new Map<string, DreamRecordDto>();
    for (const d of seriesDreams) {
      map.set(d.id, d);
    }
    return map;
  }, [seriesDreams]);

  const aggregatedLore = useMemo<AggregatedLoreEntity[]>(() => {
    const entityById = new Map<string, EntityDto>();
    for (const ent of entities) {
      entityById.set(ent.id, ent);
    }

    const bucket = new Map<string, AggregatedLoreEntity>();
    for (const dream of seriesDreams) {
      const seenInDream = new Set(dream.confirmedEntityIds);
      for (const eid of seenInDream) {
        const ent = entityById.get(eid);
        if (!ent) continue;
        if (
          ent.entityType !== 'person' &&
          ent.entityType !== 'location' &&
          ent.entityType !== 'symbol'
        ) {
          continue;
        }
        const existing = bucket.get(ent.id);
        if (existing) {
          existing.appearances.push(dream);
        } else {
          bucket.set(ent.id, { entity: ent, appearances: [dream] });
        }
      }
    }

    return Array.from(bucket.values()).sort((a, b) => {
      if (b.appearances.length !== a.appearances.length) {
        return b.appearances.length - a.appearances.length;
      }
      return a.entity.name.localeCompare(b.entity.name, 'zh-Hans-CN');
    });
  }, [entities, seriesDreams]);

  const filteredLore = useMemo(() => {
    if (loreFilter === 'all') return aggregatedLore;
    return aggregatedLore.filter(item => item.entity.entityType === loreFilter);
  }, [aggregatedLore, loreFilter]);

  const loreBibleEntries = useMemo(
    () => bibleEntries.filter(e => e.category === 'character' || e.category === 'location'),
    [bibleEntries]
  );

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

  const exportSummary = useMemo(() => {
    const totalChars = seriesDreams.reduce((sum, d) => sum + getDreamWordCount(d), 0);
    const organizedCount = seriesDreams.filter(d => d.status === 'organized').length;
    const openForeshadowCount = bibleEntries.filter(
      e => e.category === 'foreshadow' && e.status === 'open'
    ).length;
    return { totalChars, organizedCount, openForeshadowCount };
  }, [seriesDreams, bibleEntries]);

  if (!open || !series) return null;

  const jumpToDream = (dreamId: string) => {
    onOpenDream(dreamId);
    onClose();
  };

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
        seriesId: series.id,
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
      setBibleEntries(prev => {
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
    setBibleEntries(prev => prev.map(item => (item.id === updated.id ? updated : item)));
    onToast(nextStatus === 'resolved' ? `伏笔「${updated.title}」已标记为已回收` : `伏笔「${updated.title}」已重新开启`);
  };

  const handleDeleteBibleEntry = async (entryId: string) => {
    const res = await bridge.deleteSeriesBibleEntry(entryId, series.id);
    if (!res.ok) {
      onToast(res.error?.message ?? '删除设定条目失败');
      return;
    }
    setBibleEntries(prev => prev.filter(item => item.id !== entryId));
    setConfirmDeleteId(null);
    onToast('已删除设定条目');
  };

  const handleExport = async (kind: 'epub' | 'html') => {
    if (!isTauriRuntime()) {
      const msg =
        kind === 'epub'
          ? '当前为浏览器预览模式，请在桌面端导出 .epub 电子书文件'
          : '当前为浏览器预览模式，请在桌面端导出打印版设定集 .html 文件';
      setLastExportMsg(msg);
      onToast(msg);
      return;
    }

    const baseName = sanitizeFileName(series.name);
    const filePath = await saveDialog({
      title: kind === 'epub' ? '导出系列 EPUB 3 电子书' : '导出系列设定集与小说排版 HTML',
      defaultPath: `${baseName}.${kind}`,
      filters: [
        {
          name: kind === 'epub' ? 'EPUB 3 电子书' : 'HTML 打印排版电子书',
          extensions: [kind]
        }
      ]
    });

    if (!filePath) return;

    setExportingKind(kind);
    try {
      const res =
        kind === 'epub'
          ? await bridge.exportSeriesEpub(series.id, filePath)
          : await bridge.exportSeriesBookHtml(series.id, filePath);

      if (res.ok) {
        const bytes = res.data ?? 0;
        const successMsg =
          kind === 'epub'
            ? `已生成 EPUB 3 电子书：${filePath}（${bytes} 字节）`
            : `已导出打印排版书稿 HTML：${filePath}（${bytes} 字节）`;
        setLastExportMsg(successMsg);
        onToast(successMsg);
      } else {
        const errMsg = res.error?.message ?? '导出失败';
        setLastExportMsg(errMsg);
        onToast(errMsg);
      }
    } finally {
      setExportingKind(null);
    }
  };

  const activeCategoryMeta = BIBLE_CATEGORY_META[formState.category];

  return (
    <div
      className="modal-backdrop"
      onMouseDown={e => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal wide" style={{ maxWidth: 920 }}>
        {/* 顶部标题栏 */}
        <div className="modal-header" style={{ alignItems: 'flex-start', gap: 12 }}>
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <div className="modal-title">📖 {series.name} · 连续梦设定集</div>
              <span
                className="mini-tag"
                style={{
                  fontFamily: 'var(--font-mono)',
                  background: 'var(--accent-primary-soft)',
                  color: 'var(--accent-primary)',
                  border: '1px solid rgba(126, 148, 255, 0.28)'
                }}
              >
                {seriesDreams.length} 篇梦境
              </span>
              {exportSummary.openForeshadowCount > 0 && (
                <span
                  className="mini-tag"
                  style={{
                    background: 'var(--accent-amber-soft)',
                    color: 'var(--accent-amber)',
                    border: '1px solid rgba(245, 185, 113, 0.30)'
                  }}
                >
                  🪝 {exportSummary.openForeshadowCount} 条未解伏笔
                </span>
              )}
            </div>
            <div
              style={{
                fontSize: 12.5,
                color: 'var(--text-secondary)',
                marginTop: 4,
                lineHeight: 1.5
              }}
            >
              {series.worldSetting?.trim() || '尚未填写世界观总纲，可在「世界法则与伏笔」中补充核心设定。'}
            </div>
          </div>
          <button className="btn btn-ghost btn-sm" onClick={onClose} title="关闭">
            ✕
          </button>
        </div>

        {/* 四大功能标签页 */}
        <div className="inspector-tabs">
          {TAB_ITEMS.map(tab => (
            <button
              key={tab.id}
              type="button"
              className={`inspector-tab ${activeTab === tab.id ? 'active' : ''}`}
              onClick={() => setActiveTab(tab.id)}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* 主体内容区 */}
        <div className="modal-body" style={{ minHeight: 420 }}>
          {/* Tab 1: 剧情时间轴 */}
          {activeTab === 'timeline' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  flexWrap: 'wrap',
                  gap: 8
                }}
              >
                <span style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
                  按纪年序号（eraOrder）升序排列，点击任意节点可直接跳转至对应梦境工作台。
                </span>
                <span className="mini-tag" style={{ fontFamily: 'var(--font-mono)' }}>
                  已收录 {seriesDreams.length} 幕
                </span>
              </div>

              {seriesDreams.length === 0 ? (
                <div className="sec-card" style={{ textAlign: 'center', padding: '32px 16px' }}>
                  <div style={{ fontSize: 24, marginBottom: 6 }}>🌑</div>
                  <div style={{ fontSize: 13.5, fontWeight: 600 }}>该系列暂无梦境篇章</div>
                  <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', marginTop: 4 }}>
                    可在梦境工作台右侧检视面板中将梦境归属到「{series.name}」。
                  </div>
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  {seriesDreams.map((dream, idx) => {
                    const titleObj = getDreamDisplayTitle(dream);
                    const typeMeta = DREAM_TYPES[dream.dreamType];
                    const eraText = dream.eraLabel?.trim() || dream.dreamDate || '未标纪年';
                    return (
                      <div
                        key={dream.id}
                        className="sec-card"
                        style={{
                          background: 'var(--bg-panel)',
                          borderColor: 'var(--border-subtle)',
                          display: 'flex',
                          gap: 12,
                          alignItems: 'flex-start'
                        }}
                      >
                        {/* 序号徽标 */}
                        <div
                          style={{
                            width: 34,
                            height: 34,
                            borderRadius: 10,
                            flexShrink: 0,
                            display: 'grid',
                            placeItems: 'center',
                            fontFamily: 'var(--font-mono)',
                            fontSize: 12,
                            fontWeight: 700,
                            background: 'var(--accent-primary-soft)',
                            color: 'var(--accent-primary)',
                            border: '1px solid rgba(126, 148, 255, 0.30)'
                          }}
                        >
                          #{idx + 1}
                        </div>

                        {/* 剧情正文信息 */}
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              gap: 10,
                              flexWrap: 'wrap'
                            }}
                          >
                            <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
                              <span
                                style={{
                                  fontSize: 14,
                                  fontWeight: 600,
                                  color: titleObj.untitled ? 'var(--text-secondary)' : 'var(--text-primary)'
                                }}
                              >
                                {titleObj.text}
                              </span>
                              <span
                                className="mini-tag"
                                style={{
                                  fontFamily: 'var(--font-mono)',
                                  background: 'var(--accent-teal-soft)',
                                  color: 'var(--accent-teal)',
                                  border: '1px solid rgba(56, 226, 199, 0.28)'
                                }}
                              >
                                {eraText} · Order {dream.eraOrder}
                              </span>
                              <span className="mini-tag">清醒度 {dream.lucidityScore}/5</span>
                              {typeMeta && <span className="mini-tag">{typeMeta.label}</span>}
                            </div>

                            <button
                              type="button"
                              className="btn btn-sm btn-teal"
                              onClick={() => jumpToDream(dream.id)}
                            >
                              打开工作台
                            </button>
                          </div>

                          <div
                            style={{
                              fontSize: 12.5,
                              color: 'var(--text-secondary)',
                              marginTop: 6,
                              lineHeight: 1.6
                            }}
                          >
                            {getDreamSnippet(dream)}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Tab 2: 人物与地点志 */}
          {activeTab === 'lore' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div className="sec-card" style={{ background: 'var(--bg-panel)' }}>
                <div className="sec-card-title" style={{ marginBottom: 10 }}>
                  <span>✨ 梦境图谱自动聚合实体（{aggregatedLore.length} 项）</span>
                  <div className="segmented">
                    {(
                      [
                        { id: 'all', label: '全部' },
                        { id: 'person', label: '👤 人物' },
                        { id: 'location', label: '📍 地点' },
                        { id: 'symbol', label: '🔮 意象' }
                      ] as const
                    ).map(opt => (
                      <button
                        key={opt.id}
                        type="button"
                        className={loreFilter === opt.id ? 'active' : ''}
                        onClick={() => setLoreFilter(opt.id)}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                {filteredLore.length === 0 ? (
                  <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', padding: '14px 4px' }}>
                    暂无已确认的实体词条。可在单篇梦境工作台中确认人物、地点或意象双链，这里将自动统计出场频次与章节索引。
                  </div>
                ) : (
                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))',
                      gap: 10
                    }}
                  >
                    {filteredLore.map(({ entity, appearances }) => {
                      const meta = ENTITY_TYPE_META[entity.entityType];
                      return (
                        <div
                          key={entity.id}
                          style={{
                            background: 'var(--bg-surface-solid)',
                            border: '1px solid var(--border-subtle)',
                            borderRadius: 'var(--radius-sm)',
                            padding: '10px 12px',
                            display: 'flex',
                            flexDirection: 'column',
                            gap: 6
                          }}
                        >
                          <div
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              gap: 8
                            }}
                          >
                            <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                              <span>{meta.icon}</span>
                              <span style={{ fontWeight: 600, fontSize: 13.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                {entity.name}
                              </span>
                            </div>
                            <span className="mini-tag entity" style={{ flexShrink: 0 }}>
                              出场 {appearances.length} 篇
                            </span>
                          </div>

                          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                            <span className="mini-tag">{meta.label}</span>
                            {entity.isRealWorld && <span className="mini-tag">现实映射</span>}
                            {entity.aliases.length > 0 && (
                              <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                                别名：{entity.aliases.join(' / ')}
                              </span>
                            )}
                          </div>

                          {entity.description && (
                            <div style={{ fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.55 }}>
                              {entity.description}
                            </div>
                          )}

                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, marginTop: 2 }}>
                            {appearances.map(d => (
                              <button
                                key={d.id}
                                type="button"
                                className="btn btn-ghost btn-sm"
                                style={{
                                  padding: '2px 7px',
                                  fontSize: 11.5,
                                  border: '1px solid var(--border-subtle)',
                                  background: 'rgba(140, 160, 210, 0.08)'
                                }}
                                onClick={() => jumpToDream(d.id)}
                                title="打开此梦境工作台"
                              >
                                ↗ {getDreamDisplayTitle(d).text}
                              </button>
                            ))}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* 设定集内的人物档案与地标设定条目 */}
              <div className="sec-card" style={{ background: 'var(--bg-panel)' }}>
                <div className="sec-card-title">
                  <span>🏛️ 设定集人物档案与地标设定（{loreBibleEntries.length} 项）</span>
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    onClick={() => {
                      setActiveTab('bible');
                      openCreateForm('character');
                    }}
                  >
                    + 在设定集中新增
                  </button>
                </div>

                {loreBibleEntries.length === 0 ? (
                  <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', padding: '10px 4px' }}>
                    尚未在设定集中创建「人物档案」或「地标设定」，点击右上角按钮即可为本系列撰写深度档案。
                  </div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    {loreBibleEntries.map(entry => {
                      const catMeta = BIBLE_CATEGORY_META[entry.category];
                      return (
                        <div
                          key={entry.id}
                          style={{
                            background: 'var(--bg-surface-solid)',
                            border: '1px solid var(--border-subtle)',
                            borderRadius: 'var(--radius-sm)',
                            padding: '10px 12px',
                            display: 'flex',
                            flexDirection: 'column',
                            gap: 6
                          }}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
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
                              <span style={{ fontWeight: 600, fontSize: 13.5 }}>{entry.title}</span>
                            </div>
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm"
                              onClick={() => {
                                setActiveTab('bible');
                                openEditForm(entry);
                              }}
                            >
                              编辑
                            </button>
                          </div>

                          {entry.content && (
                            <div
                              style={{
                                fontSize: 12.5,
                                color: 'var(--text-secondary)',
                                lineHeight: 1.6,
                                whiteSpace: 'pre-wrap'
                              }}
                            >
                              {entry.content}
                            </div>
                          )}

                          {entry.linkedDreamIds.length > 0 && (
                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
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
                                      border: '1px solid var(--border-subtle)'
                                    }}
                                    onClick={() => jumpToDream(did)}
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
            </div>
          )}

          {/* Tab 3: 世界法则与伏笔 */}
          {activeTab === 'bible' && (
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

                  <div style={{ display: 'grid', gridTemplateColumns: formState.category === 'foreshadow' ? '1fr 1fr' : '1fr', gap: 8 }}>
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
              {loadingBible ? (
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
                                  onClick={() => jumpToDream(did)}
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
          )}

          {/* Tab 4: 导出电子书 */}
          {activeTab === 'export' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {/* 汇总卡片 */}
              <div
                className="sec-card"
                style={{
                  background: 'var(--bg-panel)',
                  display: 'grid',
                  gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
                  gap: 10
                }}
              >
                <div>
                  <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>系列章节数</div>
                  <div style={{ fontSize: 18, fontWeight: 700, fontFamily: 'var(--font-mono)', marginTop: 2 }}>
                    {seriesDreams.length}
                  </div>
                </div>
                <div>
                  <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>总字数估算</div>
                  <div style={{ fontSize: 18, fontWeight: 700, fontFamily: 'var(--font-mono)', marginTop: 2 }}>
                    {exportSummary.totalChars.toLocaleString()}
                  </div>
                </div>
                <div>
                  <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>已整理篇章</div>
                  <div style={{ fontSize: 18, fontWeight: 700, fontFamily: 'var(--font-mono)', marginTop: 2 }}>
                    {exportSummary.organizedCount}/{seriesDreams.length}
                  </div>
                </div>
                <div>
                  <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>设定集词条</div>
                  <div style={{ fontSize: 18, fontWeight: 700, fontFamily: 'var(--font-mono)', marginTop: 2 }}>
                    {bibleEntries.length}
                  </div>
                </div>
              </div>

              {/* 导出格式选项 */}
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))',
                  gap: 12
                }}
              >
                <div
                  className="sec-card"
                  style={{
                    background: 'var(--bg-panel)',
                    display: 'flex',
                    flexDirection: 'column',
                    justifyContent: 'space-between',
                    gap: 10
                  }}
                >
                  <div>
                    <div className="sec-card-title">
                      <span>📕 EPUB 3 标准电子书 (.epub)</span>
                      <span className="mini-tag entity">阅读器兼容</span>
                    </div>
                    <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', lineHeight: 1.6 }}>
                      将全系列梦境正文、分幕小说章节与设定集附录打包为标准 EPUB 3 电子书，可直接导入 Apple Books、Kindle、微信读书或 Calibre 阅读。
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={exportingKind !== null || seriesDreams.length === 0}
                    onClick={() => handleExport('epub')}
                  >
                    {exportingKind === 'epub' ? '正在生成 EPUB…' : '导出 .epub 电子书'}
                  </button>
                </div>

                <div
                  className="sec-card"
                  style={{
                    background: 'var(--bg-panel)',
                    display: 'flex',
                    flexDirection: 'column',
                    justifyContent: 'space-between',
                    gap: 10
                  }}
                >
                  <div>
                    <div className="sec-card-title">
                      <span>🖨️ 打印级排版书稿 (.html)</span>
                      <span className="mini-tag">Print-to-PDF</span>
                    </div>
                    <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', lineHeight: 1.6 }}>
                      生成包含封面、世界观总纲、目录与分章正文的精致排版 HTML 书稿；在浏览器中打开并按 Ctrl+P / Cmd+P 即可一键另存为 PDF 实体打印稿。
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn btn-teal"
                    disabled={exportingKind !== null || seriesDreams.length === 0}
                    onClick={() => handleExport('html')}
                  >
                    {exportingKind === 'html' ? '正在生成排版 HTML…' : '导出 .html 打印版书稿'}
                  </button>
                </div>
              </div>

              {!isTauriRuntime() && (
                <div
                  className="sec-card"
                  style={{
                    borderColor: 'rgba(245, 185, 113, 0.36)',
                    background: 'var(--accent-amber-soft)',
                    fontSize: 12.5,
                    color: 'var(--text-primary)'
                  }}
                >
                  💡 当前运行在浏览器预览模式，原生系统保存对话框与 Rust 打包引擎仅在桌面端可用。
                </div>
              )}

              {lastExportMsg && (
                <div
                  className="sec-card"
                  style={{
                    borderColor: 'rgba(56, 226, 199, 0.34)',
                    background: 'var(--accent-teal-soft)',
                    fontSize: 12.5,
                    color: 'var(--text-primary)',
                    fontFamily: 'var(--font-mono)',
                    wordBreak: 'break-all'
                  }}
                >
                  {lastExportMsg}
                </div>
              )}

              {/* 章节目录预览 */}
              <div className="sec-card" style={{ background: 'var(--bg-panel)' }}>
                <div className="sec-card-title">
                  <span>📑 章节目录预览（按纪年顺序）</span>
                  <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                    共 {seriesDreams.length} 章
                  </span>
                </div>

                {seriesDreams.length === 0 ? (
                  <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', padding: '12px 4px' }}>
                    系列内暂无章节，至少关联 1 篇梦境后即可导出电子书。
                  </div>
                ) : (
                  <div
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 6,
                      maxHeight: 210,
                      overflowY: 'auto'
                    }}
                  >
                    {seriesDreams.map((d, idx) => {
                      const titleObj = getDreamDisplayTitle(d);
                      const charCount = getDreamWordCount(d);
                      return (
                        <div
                          key={d.id}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: 10,
                            padding: '6px 9px',
                            borderRadius: 'var(--radius-sm)',
                            background: 'var(--bg-surface-solid)',
                            border: '1px solid var(--border-subtle)',
                            fontSize: 12.5
                          }}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                            <span
                              style={{
                                fontFamily: 'var(--font-mono)',
                                fontSize: 11.5,
                                color: 'var(--accent-primary)',
                                flexShrink: 0
                              }}
                            >
                              第 {idx + 1} 章
                            </span>
                            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {titleObj.text}
                            </span>
                          </div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
                            {d.eraLabel && (
                              <span className="mini-tag" style={{ fontFamily: 'var(--font-mono)' }}>
                                {d.eraLabel}
                              </span>
                            )}
                            {d.novelChapters.length > 0 && (
                              <span className="mini-tag entity">含 {d.novelChapters.length} 节小说稿</span>
                            )}
                            <span style={{ fontSize: 11.5, color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>
                              {charCount} 字
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* 底部栏 */}
        <div className="modal-footer">
          <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
            系列 ID：<span style={{ fontFamily: 'var(--font-mono)' }}>{series.id}</span>
          </div>
          <button type="button" className="btn btn-sm" onClick={onClose}>
            关闭设定集
          </button>
        </div>
      </div>
    </div>
  );
};
