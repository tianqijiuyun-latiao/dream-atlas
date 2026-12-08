import React, { useEffect, useMemo, useRef, useState } from 'react';
import { bridge, isTauriRuntime } from '../services/bridge';
import {
  AtlasNodePosDto,
  DreamRecordDto,
  DreamRelationDto,
  DreamSeriesDto,
  EntityDto,
  EntityType,
  getDreamDisplayTitle
} from '../types/domain';
import { NebulaCanvas } from './NebulaCanvas';

interface AtlasViewProps {
  dreams: DreamRecordDto[];
  entities: EntityDto[];
  series: DreamSeriesDto[];
  dreamRelations?: DreamRelationDto[];
  initialNodeKey?: string | null;
  onOpenDream: (dreamId: string) => void;
  onUpdateEntity?: (
    entityId: string,
    name: string,
    entityType: EntityType,
    aliases: string[],
    isRealWorld: boolean,
    description: string
  ) => Promise<void>;
  onMergeEntities?: (sourceId: string, targetId: string) => Promise<void>;
  onToast: (msg: string) => void;
}

function buildFallbackPositions(
  dreams: DreamRecordDto[],
  entities: EntityDto[],
  existing: Record<string, AtlasNodePosDto>
): Record<string, AtlasNodePosDto> {
  const W = 960;
  const H = 560;
  const cx = W / 2;
  const cy = H / 2;
  const next = { ...existing };

  dreams.forEach((d, i) => {
    const key = `drm:${d.id}`;
    if (!next[key]) {
      const ang = (i / Math.max(1, dreams.length)) * Math.PI * 2 - Math.PI / 2;
      next[key] = {
        nodeKey: key,
        x: cx + Math.cos(ang) * 205,
        y: cy + Math.sin(ang) * 170,
        pinned: false
      };
    }
  });

  entities.forEach((e, i) => {
    const key = `ent:${e.id}`;
    if (!next[key]) {
      const ang = (i / Math.max(1, entities.length)) * Math.PI * 2 + 0.35;
      const r = 82 + (i % 4) * 34;
      next[key] = {
        nodeKey: key,
        x: cx + Math.cos(ang) * r,
        y: cy + Math.sin(ang) * r,
        pinned: false
      };
    }
  });

  return next;
}

export const AtlasView: React.FC<AtlasViewProps> = ({
  dreams,
  entities,
  series,
  dreamRelations = [],
  initialNodeKey = null,
  onOpenDream,
  onUpdateEntity,
  onMergeEntities,
  onToast
}) => {
  const [atlasTab, setAtlasTab] = useState<'graph' | 'wiki' | 'series'>('graph');
  const [filterType, setFilterType] = useState<EntityType | 'all'>('all');
  const [selectedNode, setSelectedNode] = useState<string | null>(initialNodeKey);
  const [atlasStep, setAtlasStep] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [positions, setPositions] = useState<Record<string, AtlasNodePosDto>>({});

  const [editingEntity, setEditingEntity] = useState<EntityDto | null>(null);
  const [editName, setEditName] = useState('');
  const [editType, setEditType] = useState<EntityType>('location');
  const [editAliases, setEditAliases] = useState('');
  const [editRealWorld, setEditRealWorld] = useState(false);
  const [editDesc, setEditDesc] = useState('');
  const [mergeTargetId, setMergeTargetId] = useState('');

  const openEntityEditor = (ent: EntityDto) => {
    setEditingEntity(ent);
    setEditName(ent.name);
    setEditType(ent.entityType);
    setEditAliases(ent.aliases.join('、'));
    setEditRealWorld(ent.isRealWorld);
    setEditDesc(ent.description);
    const other = entities.find(x => x.id !== ent.id);
    setMergeTargetId(other?.id ?? '');
  };

  useEffect(() => {
    if (initialNodeKey) {
      setSelectedNode(initialNodeKey);
      setAtlasTab('graph');
    }
  }, [initialNodeKey]);

  const chronoDreams = useMemo(
    () => [...dreams].sort((a, b) => (a.eraOrder || 0) - (b.eraOrder || 0)),
    [dreams]
  );

  // 仅当节点集合增删时重拉数据库坐标，编辑正文/标签等非结构变更不重复请求布局
  const layoutSignature = useMemo(() => {
    const dIds = dreams.map(d => d.id).sort().join(',');
    const eIds = entities.map(e => e.id).sort().join(',');
    return `${dIds}|${eIds}`;
  }, [dreams, entities]);

  const chronoDreamsRef = useRef(chronoDreams);
  const entitiesRef = useRef(entities);
  chronoDreamsRef.current = chronoDreams;
  entitiesRef.current = entities;

  // 加载持久化坐标（Tauri 走 SQLite atlas_layout_cache，浏览器走确定性分布）
  useEffect(() => {
    let active = true;
    const dSnap = chronoDreamsRef.current;
    const eSnap = entitiesRef.current;
    if (isTauriRuntime()) {
      bridge.getAtlasLayout().then(res => {
        if (!active) return;
        if (res.ok && res.data) {
          const map: Record<string, AtlasNodePosDto> = {};
          res.data.forEach(p => {
            map[p.nodeKey] = p;
          });
          setPositions(prev =>
            buildFallbackPositions(chronoDreamsRef.current, entitiesRef.current, { ...prev, ...map })
          );
        } else {
          setPositions(prev =>
            buildFallbackPositions(chronoDreamsRef.current, entitiesRef.current, prev)
          );
        }
      });
    } else {
      setPositions(prev => buildFallbackPositions(dSnap, eSnap, prev));
    }
    return () => {
      active = false;
    };
  }, [layoutSignature]);

  useEffect(() => {
    if (!playing) return;
    const timer = window.setInterval(() => {
      setAtlasStep(prev => {
        if (prev < chronoDreams.length) return prev + 1;
        setPlaying(false);
        return prev;
      });
    }, 1150);
    return () => window.clearInterval(timer);
  }, [playing, chronoDreams.length]);

  const visibleDreams = useMemo(
    () => (atlasStep > 0 ? chronoDreams.slice(0, atlasStep) : chronoDreams),
    [atlasStep, chronoDreams]
  );

  const visibleEntities = useMemo(() => {
    const allowedIds = new Set<string>();
    visibleDreams.forEach(d => d.confirmedEntityIds.forEach(id => allowedIds.add(id)));
    return entities.filter(
      e =>
        (filterType === 'all' || e.entityType === filterType) &&
        (atlasStep === 0 || allowedIds.has(e.id))
    );
  }, [entities, filterType, atlasStep, visibleDreams]);

  const handleDragNode = (nodeKey: string, x: number, y: number) => {
    setPositions(prev => ({
      ...prev,
      [nodeKey]: { nodeKey, x, y, pinned: true }
    }));
  };

  const handleCommitPositions = (updated: AtlasNodePosDto[]) => {
    if (isTauriRuntime()) {
      void bridge.saveAtlasPositions(updated);
    }
  };

  const handleRecomputeLayout = async (clearPins: boolean) => {
    if (isTauriRuntime()) {
      const res = await bridge.recomputeAtlasLayout(clearPins);
      if (res.ok && res.data) {
        const map: Record<string, AtlasNodePosDto> = {};
        res.data.forEach(p => {
          map[p.nodeKey] = p;
        });
        setPositions(map);
        setZoom(1);
        setPan({ x: 0, y: 0 });
        onToast(clearPins ? '已重置全部图钉并重新排布星图' : '已按力导向算法重新聚拢星图（保留已固定节点）');
      }
    } else {
      setPositions(buildFallbackPositions(chronoDreams, entities, {}));
      setZoom(1);
      setPan({ x: 0, y: 0 });
    }
  };

  const currentMilestone =
    atlasStep > 0 && visibleDreams[visibleDreams.length - 1]
      ? `${visibleDreams[visibleDreams.length - 1].eraLabel} · ${getDreamDisplayTitle(visibleDreams[visibleDreams.length - 1]).text}`
      : `全部时期 (${chronoDreams.length} 场梦完整星图)`;

  const selectedEntity = selectedNode?.startsWith('ent:')
    ? entities.find(e => e.id === selectedNode.slice(4))
    : undefined;
  const selectedDream = selectedNode?.startsWith('drm:')
    ? dreams.find(d => d.id === selectedNode.slice(4))
    : undefined;

  return (
    <>
      <div className="topbar">
        <div className="topbar-left">
          <span className="topbar-title">🕸 梦境世界图谱 Atlas</span>
          <span className="topbar-sub">
            {dreams.length} 场梦境 · {entities.length} 个实体 · 高帧率 Canvas 2D 星云引擎（拖拽自动固定坐标）
          </span>
        </div>
        <div className="topbar-right">
          <div className="segmented">
            <button className={atlasTab === 'graph' ? 'active' : ''} onClick={() => setAtlasTab('graph')}>
              星云关系图谱
            </button>
            <button className={atlasTab === 'wiki' ? 'active' : ''} onClick={() => setAtlasTab('wiki')}>
              实体百科目录
            </button>
            <button className={atlasTab === 'series' ? 'active' : ''} onClick={() => setAtlasTab('series')}>
              连续梦剧集线
            </button>
          </div>
        </div>
      </div>

      <div className="content-scroll">
        {atlasTab === 'graph' && (
          <>
            <div style={{ display: 'flex', gap: 8, marginBottom: 12, alignItems: 'center', flexWrap: 'wrap' }}>
              <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>过滤实体：</span>
              <span className={`chip ${filterType === 'all' ? 'active' : ''}`} onClick={() => setFilterType('all')}>
                全部
              </span>
              <span
                className={`chip ${filterType === 'location' ? 'active' : ''}`}
                onClick={() => setFilterType('location')}
              >
                📍 地点
              </span>
              <span className={`chip ${filterType === 'person' ? 'active' : ''}`} onClick={() => setFilterType('person')}>
                👤 人物
              </span>
              <span className={`chip ${filterType === 'symbol' ? 'active' : ''}`} onClick={() => setFilterType('symbol')}>
                ✦ 意象
              </span>
              {selectedNode && (
                <button className="btn btn-ghost btn-sm" onClick={() => setSelectedNode(null)}>
                  取消聚光灯
                </button>
              )}
              <button
                className="btn btn-sm"
                style={{ marginLeft: 'auto' }}
                onClick={() => void handleRecomputeLayout(false)}
              >
                ✨ 自动星云排布
              </button>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1.85fr 1fr', gap: 14, alignItems: 'start' }}>
              <div className="atlas-viewport">
                <div className="atlas-hint">✨ 拖拽节点固定坐标 · 双击梦境进工作台 · 滚轮缩放</div>
                <div className="atlas-toolbar">
                  <button className="btn btn-sm" onClick={() => setZoom(z => Math.min(2.8, z * 1.18))}>
                    ＋
                  </button>
                  <button className="btn btn-sm" onClick={() => setZoom(z => Math.max(0.45, z * 0.85))}>
                    －
                  </button>
                  <button className="btn btn-sm" onClick={() => void handleRecomputeLayout(true)}>
                    ↺ 复位
                  </button>
                </div>

                <NebulaCanvas
                  dreams={visibleDreams}
                  entities={visibleEntities}
                  dreamRelations={dreamRelations}
                  positions={positions}
                  selectedNode={selectedNode}
                  onSelectNode={setSelectedNode}
                  onDoubleClickDream={onOpenDream}
                  onDragNode={handleDragNode}
                  onCommitPositions={handleCommitPositions}
                  zoom={zoom}
                  onZoomChange={setZoom}
                  pan={pan}
                  onPanChange={setPan}
                />
              </div>

              <div className="panel-box">
                {selectedEntity ? (
                  <>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 4 }}>
                      <div style={{ fontWeight: 700, fontSize: 15 }}>
                        {selectedEntity.entityType === 'person'
                          ? '@'
                          : selectedEntity.entityType === 'location'
                            ? '📍'
                            : '#'}{' '}
                        {selectedEntity.name}
                      </div>
                      {onUpdateEntity && (
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => openEntityEditor(selectedEntity)}
                        >
                          ✏ 编辑 / 合并
                        </button>
                      )}
                    </div>
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 6 }}>
                      <span className="mini-tag" style={{ color: selectedEntity.isRealWorld ? 'var(--accent-teal)' : 'var(--accent-violet)' }}>
                        {selectedEntity.isRealWorld ? '🌍 现实映射' : '✨ 梦境原创'}
                      </span>
                      {selectedEntity.aliases.length > 0 && (
                        <span className="mini-tag">别名: {selectedEntity.aliases.join(' / ')}</span>
                      )}
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 10 }}>
                      {selectedEntity.description || '暂无百科描述'}
                    </div>
                    <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 6 }}>
                      出现在{' '}
                      {dreams.filter(d => d.confirmedEntityIds.includes(selectedEntity.id)).length} 场梦中：
                    </div>
                    {dreams
                      .filter(d => d.confirmedEntityIds.includes(selectedEntity.id))
                      .map(d => (
                        <div
                          key={d.id}
                          style={{
                            padding: '7px 9px',
                            background: 'var(--bg-input)',
                            borderRadius: 6,
                            marginBottom: 5,
                            cursor: 'pointer',
                            fontSize: 12
                          }}
                          onClick={() => onOpenDream(d.id)}
                        >
                          📖 {getDreamDisplayTitle(d).text}
                        </div>
                      ))}
                  </>
                ) : selectedDream ? (
                  <>
                    <div style={{ fontWeight: 700, fontSize: 15, marginBottom: 6 }}>
                      📖 {getDreamDisplayTitle(selectedDream).text}
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 10 }}>
                      {selectedDream.rawContent.slice(0, 120)}...
                    </div>
                    <button className="btn btn-primary btn-sm" onClick={() => onOpenDream(selectedDream.id)}>
                      进入梦境工作台 →
                    </button>
                  </>
                ) : (
                  <div style={{ color: 'var(--text-muted)', fontSize: 12.5, lineHeight: 1.7 }}>
                    💡 <b>交互提示</b>：
                    <br />• 鼠标拖拽任意星辰节点，松手后自动钉住（金色标记）并持久化至 SQLite；
                    <br />• 单击节点开启「聚光灯模式」，双击蓝色梦境星辰直接进入工作台；
                    <br />• 滚轮以指针为中心缩放，拖空白处平移画布。
                  </div>
                )}
              </div>
            </div>

            <div className="atlas-playback">
              <button
                className="btn btn-primary btn-sm"
                onClick={() => {
                  if (playing) {
                    setPlaying(false);
                  } else {
                    if (atlasStep === 0 || atlasStep >= chronoDreams.length) setAtlasStep(1);
                    setPlaying(true);
                  }
                }}
              >
                {playing ? '⏸ 暂停演化' : '▶ 播放梦境世界演化'}
              </button>
              <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>时间轴回放:</span>
              <input
                type="range"
                min={0}
                max={chronoDreams.length}
                value={atlasStep}
                style={{ flex: 1, minWidth: 160, accentColor: 'var(--accent-primary)' }}
                onChange={e => {
                  setPlaying(false);
                  setAtlasStep(Number(e.target.value));
                }}
              />
              <span className="mini-tag" style={{ color: 'var(--accent-teal)' }}>
                {currentMilestone}
              </span>
            </div>
          </>
        )}

        {atlasTab === 'wiki' && (
          <>
            {(
              [
                { type: 'location', title: '📍 梦境地点集（世界地图要素）' },
                { type: 'person', title: '👤 梦境人物志（现实映射 & 常驻 NPC）' },
                { type: 'symbol', title: '✦ 高频意象与物品库' }
              ] as const
            ).map(group => {
              const list = entities.filter(e => e.entityType === group.type);
              return (
                <div key={group.type} className="panel-box" style={{ marginBottom: 14 }}>
                  <div style={{ fontWeight: 600, marginBottom: 10 }}>
                    {group.title} ({list.length})
                  </div>
                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: 'repeat(auto-fill, minmax(230px, 1fr))',
                      gap: 10
                    }}
                  >
                    {list.map(e => {
                      const count = dreams.filter(d => d.confirmedEntityIds.includes(e.id)).length;
                      return (
                        <div
                          key={e.id}
                          className="sec-card"
                          style={{ cursor: 'pointer' }}
                          onClick={() => {
                            setSelectedNode(`ent:${e.id}`);
                            setAtlasTab('graph');
                          }}
                        >
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                            <b>{e.name}</b>
                            <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                              <span className="mini-tag">出现 {count} 次</span>
                              {onUpdateEntity && (
                                <button
                                  type="button"
                                  className="btn btn-ghost btn-sm"
                                  style={{ padding: '1px 6px', fontSize: 11 }}
                                  onClick={ev => {
                                    ev.stopPropagation();
                                    openEntityEditor(e);
                                  }}
                                >
                                  ✏
                                </button>
                              )}
                            </div>
                          </div>
                          {e.aliases.length > 0 && (
                            <div style={{ fontSize: 11, color: 'var(--accent-primary)', marginTop: 4 }}>
                              别名：{e.aliases.join('、')}
                            </div>
                          )}
                          <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 6 }}>
                            {e.description || '点击右上角 ✏ 补全该实体百科与现实映射'}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </>
        )}

        {atlasTab === 'series' && (
          <>
            {series.map(s => {
              const eps = dreams
                .filter(d => d.seriesId === s.id)
                .sort((a, b) => (a.dreamDate ?? '').localeCompare(b.dreamDate ?? ''));
              return (
                <div key={s.id} className="panel-box" style={{ marginBottom: 16 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                    <strong style={{ fontSize: 16, color: 'var(--accent-violet)' }}>🎬 《{s.name}》</strong>
                    <span className="mini-tag">共 {eps.length} 集</span>
                  </div>
                  <p style={{ fontSize: 13, color: 'var(--text-secondary)', margin: '0 0 14px' }}>
                    世界观设定：{s.worldSetting}
                  </p>
                  <div style={{ display: 'flex', gap: 12, overflowX: 'auto', paddingBottom: 6 }}>
                    {eps.map((ep, idx) => (
                      <div
                        key={ep.id}
                        className="sec-card"
                        style={{ minWidth: 255, cursor: 'pointer' }}
                        onClick={() => onOpenDream(ep.id)}
                      >
                        <div style={{ fontSize: 11, color: 'var(--accent-violet)', marginBottom: 4 }}>
                          第 {idx + 1} 集 · {ep.dreamDate || ep.fuzzyEra}
                        </div>
                        <div style={{ fontWeight: 600, marginBottom: 6 }}>{getDreamDisplayTitle(ep).text}</div>
                        <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                          {ep.rawContent.slice(0, 70)}...
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
          </>
        )}
      </div>

      {editingEntity && (
        <div className="modal-backdrop" onClick={() => setEditingEntity(null)}>
          <div className="modal" onClick={e => e.stopPropagation()}>
            <div className="modal-header">
              <div className="modal-title">✏ 实体百科编辑与合并 — {editingEntity.name}</div>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditingEntity(null)}>
                ✕
              </button>
            </div>
            <div className="modal-body">
              <div className="cc-form-grid">
                <div className="form-group">
                  <label>实体名称</label>
                  <input
                    className="input"
                    value={editName}
                    onChange={e => setEditName(e.target.value)}
                  />
                </div>
                <div className="form-group">
                  <label>类型</label>
                  <select
                    className="input"
                    value={editType}
                    onChange={e => setEditType(e.target.value as EntityType)}
                  >
                    <option value="location">📍 地点</option>
                    <option value="person">@ 人物</option>
                    <option value="symbol">✦ 意象 / 物品</option>
                  </select>
                </div>
              </div>

              <div className="form-group" style={{ marginTop: 10 }}>
                <label>别名列表（顿号或逗号分隔，合并旧称后便于查阅）</label>
                <input
                  className="input"
                  value={editAliases}
                  onChange={e => setEditAliases(e.target.value)}
                  placeholder="如：透明站台、深海月台"
                />
              </div>

              <div className="form-group" style={{ marginTop: 10 }}>
                <label>世界观百科描述</label>
                <textarea
                  className="input"
                  rows={3}
                  style={{ width: '100%', resize: 'vertical' }}
                  value={editDesc}
                  onChange={e => setEditDesc(e.target.value)}
                  placeholder="记录该地点、人物或物品在潜意识世界中的规律与象征..."
                />
              </div>

              <label className="cc-check-label" style={{ marginTop: 10 }}>
                <input
                  type="checkbox"
                  checked={editRealWorld}
                  onChange={e => setEditRealWorld(e.target.checked)}
                />
                <span>属于现实世界映射（如现实亲友、真实去过的地方）</span>
              </label>

              {onMergeEntities && entities.length > 1 && (
                <div className="sec-card" style={{ marginTop: 14 }}>
                  <div style={{ fontWeight: 600, fontSize: 12.5, marginBottom: 6 }}>
                    🔀 合并重复实体（将「{editingEntity.name}」并入下方主实体）
                  </div>
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                    <select
                      className="input"
                      style={{ flex: 1 }}
                      value={mergeTargetId}
                      onChange={e => setMergeTargetId(e.target.value)}
                    >
                      {entities
                        .filter(x => x.id !== editingEntity.id)
                        .map(x => (
                          <option key={x.id} value={x.id}>
                            {x.name} ({x.entityType})
                          </option>
                        ))}
                    </select>
                    <button
                      type="button"
                      className="btn btn-sm"
                      style={{ color: 'var(--accent-amber)' }}
                      onClick={async () => {
                        if (!mergeTargetId) return;
                        await onMergeEntities(editingEntity.id, mergeTargetId);
                        setSelectedNode(`ent:${mergeTargetId}`);
                        setEditingEntity(null);
                      }}
                    >
                      合并并保留关联
                    </button>
                  </div>
                </div>
              )}
            </div>
            <div className="modal-footer">
              <button type="button" className="btn" onClick={() => setEditingEntity(null)}>
                取消
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={async () => {
                  if (!onUpdateEntity || !editName.trim()) return;
                  const aliases = editAliases
                    .split(/[、,，/]+/)
                    .map(s => s.trim())
                    .filter(Boolean);
                  await onUpdateEntity(
                    editingEntity.id,
                    editName.trim(),
                    editType,
                    aliases,
                    editRealWorld,
                    editDesc
                  );
                  setEditingEntity(null);
                }}
              >
                💾 保存百科档案
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
