import React, { useMemo } from 'react';
import { computeSimilarDreams } from '../../core/similarity';
import {
  DreamRecordDto,
  DreamRelationDto,
  DreamSeriesDto,
  EntityDto,
  EntityType,
  SimilarDreamDto,
  getDreamDisplayTitle
} from '../../types/domain';
import { SensoryRadar } from '../SensoryRadar';

const RELATION_LABELS: Record<string, string> = {
  sequel: '🎬 续集 / 连续剧情',
  same_location: '📍 同一核心地标',
  same_person: '👤 同一人物/NPC',
  similar_vibe: '🌙 镜像 / 相似氛围',
  shared_sensory: '🎧 同源感官共振'
};

export interface WorkbenchEntitiesTabProps {
  dream: DreamRecordDto;
  allDreams: DreamRecordDto[];
  entities: EntityDto[];
  series: DreamSeriesDto[];
  dreamRelations: DreamRelationDto[];
  hybridSimilar: SimilarDreamDto[];
  aiBusy: boolean;
  manualEntType: EntityType;
  manualEntName: string;
  newSeriesName: string;
  relTargetId: string;
  relType: string;
  onChangeManualEntType: (value: EntityType) => void;
  onChangeManualEntName: (value: string) => void;
  onChangeNewSeriesName: (value: string) => void;
  onChangeRelTargetId: (value: string) => void;
  onChangeRelType: (value: string) => void;
  onUpdateDream: (updated: DreamRecordDto, syncEntities?: boolean) => void;
  onAddManualEntity: (dreamId: string, entityType: EntityType, name: string) => void;
  onUnlinkEntity: (dreamId: string, entityId: string) => void;
  onRunAiExtract: (dreamId: string) => void;
  onAcceptAiCandidate: (dreamId: string, idx: number) => void;
  onRejectAiCandidate: (dreamId: string, idx: number) => void;
  onCreateSeriesForDream: (dreamId: string, seriesName: string) => void;
  onOpenEntityInAtlas: (entityId: string) => void;
  onOpenDream: (dreamId: string) => void;
  onOpenStoryBible?: (seriesId: string) => void;
  onAddDreamRelation?: (
    sourceDreamId: string,
    targetDreamId: string,
    relationType: string
  ) => Promise<void>;
  onDeleteDreamRelation?: (relationId: string) => Promise<void>;
}

/**
 * Right-inspector entities, series, and cross-dream relation tab (`inspectorTab === 'graph'`).
 */
export const WorkbenchEntitiesTab: React.FC<WorkbenchEntitiesTabProps> = ({
  dream,
  allDreams,
  entities,
  series,
  dreamRelations,
  hybridSimilar,
  aiBusy,
  manualEntType,
  manualEntName,
  newSeriesName,
  relTargetId,
  relType,
  onChangeManualEntType,
  onChangeManualEntName,
  onChangeNewSeriesName,
  onChangeRelTargetId,
  onChangeRelType,
  onUpdateDream,
  onAddManualEntity,
  onUnlinkEntity,
  onRunAiExtract,
  onAcceptAiCandidate,
  onRejectAiCandidate,
  onCreateSeriesForDream,
  onOpenEntityInAtlas,
  onOpenDream,
  onOpenStoryBible,
  onAddDreamRelation,
  onDeleteDreamRelation
}) => {
  const entityMap = useMemo(() => new Map(entities.map(e => [e.id, e])), [entities]);
  const dreamMap = useMemo(() => new Map(allDreams.map(d => [d.id, d])), [allDreams]);

  const linkedEntities = useMemo(
    () =>
      dream.confirmedEntityIds
        .map(id => entityMap.get(id))
        .filter((e): e is EntityDto => Boolean(e)),
    [dream.confirmedEntityIds, entityMap]
  );

  const localSimilar = useMemo(
    () => computeSimilarDreams(dream, allDreams, entities),
    [dream, allDreams, entities]
  );

  const mergedSimilar = useMemo(() => {
    if (hybridSimilar.length > 0) {
      return hybridSimilar
        .map(item => {
          const d = dreamMap.get(item.dreamId);
          if (!d) return null;
          return {
            dream: d,
            score: item.score,
            matchKind: item.matchKind,
            sharedNames: item.sharedNames
          };
        })
        .filter((x): x is NonNullable<typeof x> => Boolean(x));
    }
    return localSimilar.map(item => ({
      ...item,
      matchKind: 'entity'
    }));
  }, [hybridSimilar, localSimilar, dreamMap]);

  const myDreamRelations = useMemo(
    () =>
      dreamRelations.filter(
        r => r.sourceDreamId === dream.id || r.targetDreamId === dream.id
      ),
    [dreamRelations, dream.id]
  );

  return (
    <>
      <div className="sec-card">
        <div className="sec-card-title">
          <span>📡 本梦感官拟真雷达</span>
        </div>
        <SensoryRadar sensory={dream.sensoryIntensities} size={180} />
      </div>

      <div className="sec-card">
        <div className="sec-card-title">
          <span>📌 本梦关联实体 ({linkedEntities.length})</span>
          <button
            className="btn btn-sm"
            disabled={aiBusy}
            onClick={() => onRunAiExtract(dream.id)}
          >
            {aiBusy ? '⏳ 提取中...' : '✨ AI 提取'}
          </button>
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
          {linkedEntities.length > 0 ? (
            linkedEntities.map(e => (
              <span
                key={e.id}
                className="chip active"
                onClick={() => onOpenEntityInAtlas(e.id)}
                title="在图谱中查看"
              >
                {e.entityType === 'person' ? '@' : e.entityType === 'location' ? '📍' : '#'} {e.name}
                <span
                  style={{ marginLeft: 4, opacity: 0.7 }}
                  onClick={ev => {
                    ev.stopPropagation();
                    onUnlinkEntity(dream.id, e.id);
                  }}
                >
                  ✕
                </span>
              </span>
            ))
          ) : (
            <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
              在正文输入 [[ 或 @ 即可联想，或手动添加
            </span>
          )}
        </div>
        <div style={{ display: 'flex', gap: 5 }}>
          <select
            className="input"
            style={{ width: 74, padding: 4 }}
            value={manualEntType}
            onChange={e => onChangeManualEntType(e.target.value as EntityType)}
          >
            <option value="location">地点</option>
            <option value="person">人物</option>
            <option value="symbol">意象</option>
          </select>
          <input
            type="text"
            className="input"
            placeholder="手动添加实体..."
            style={{ flex: 1, minWidth: 0, padding: '4px 8px' }}
            value={manualEntName}
            onChange={e => onChangeManualEntName(e.target.value)}
          />
          <button
            className="btn btn-sm"
            onClick={() => {
              if (!manualEntName.trim()) return;
              onAddManualEntity(dream.id, manualEntType, manualEntName.trim());
              onChangeManualEntName('');
            }}
          >
            +
          </button>
        </div>

        {dream.aiSuggestions.length > 0 && (
          <>
            <div style={{ marginTop: 10, fontSize: 11.5, color: 'var(--accent-primary)' }}>
              AI 候选实体（待人工确认）：
            </div>
            {dream.aiSuggestions.map((sg, idx) => (
              <div key={`${sg.name}-${idx}`} className="ai-suggest-item">
                <span>
                  {sg.type === 'person' ? '@' : '#'} <b>{sg.name}</b>{' '}
                  <span style={{ color: 'var(--text-muted)' }}>({sg.typeLabel})</span>
                </span>
                <span style={{ display: 'flex', gap: 4 }}>
                  <button
                    className="btn btn-teal btn-sm"
                    style={{ padding: '2px 6px' }}
                    onClick={() => onAcceptAiCandidate(dream.id, idx)}
                  >
                    ✓
                  </button>
                  <button
                    className="btn btn-ghost btn-sm"
                    style={{ padding: '2px 6px' }}
                    onClick={() => onRejectAiCandidate(dream.id, idx)}
                  >
                    ✕
                  </button>
                </span>
              </div>
            ))}
          </>
        )}
      </div>

      <div className="sec-card">
        <div className="sec-card-title">
          <span>🎬 所属连续梦剧集</span>
          <span
            className="mini-tag"
            style={
              dream.seriesId
                ? { background: 'var(--accent-violet-soft)', color: 'var(--accent-violet)' }
                : undefined
            }
          >
            {dream.seriesId ? '已归入剧集' : '独立单梦'}
          </span>
        </div>
        <div className="insp-card-stack">
          <div className="insp-field">
            <div className="insp-field-label">
              <span>选择归属剧集</span>
            </div>
            <select
              className="insp-select"
              value={dream.seriesId ?? ''}
              onChange={e => onUpdateDream({ ...dream, seriesId: e.target.value || null })}
            >
              <option value="">暂未归入（独立单梦）</option>
              {series.map(s => (
                <option key={s.id} value={s.id}>
                  《{s.name}》
                </option>
              ))}
            </select>
            {dream.seriesId && onOpenStoryBible && (
              <button
                type="button"
                className="btn btn-sm"
                style={{ marginTop: 6, width: '100%', justifyContent: 'center' }}
                onClick={() => onOpenStoryBible(dream.seriesId!)}
              >
                📖 打开设定圣经 · 导出 EPUB 电子书
              </button>
            )}
          </div>
          <div className="insp-field">
            <div className="insp-field-label">
              <span>快速新建并归入</span>
            </div>
            <div className="insp-action-row">
              <input
                type="text"
                className="input insp-input"
                placeholder="输入新连续剧集名称..."
                value={newSeriesName}
                onChange={e => onChangeNewSeriesName(e.target.value)}
                onKeyDown={e => {
                  if (e.key === 'Enter' && newSeriesName.trim() && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    onCreateSeriesForDream(dream.id, newSeriesName.trim());
                    onChangeNewSeriesName('');
                  }
                }}
              />
              <button
                type="button"
                className="btn insp-btn"
                disabled={!newSeriesName.trim()}
                onClick={() => {
                  if (!newSeriesName.trim()) return;
                  onCreateSeriesForDream(dream.id, newSeriesName.trim());
                  onChangeNewSeriesName('');
                }}
              >
                + 创建
              </button>
            </div>
          </div>
        </div>
      </div>

      <div className="sec-card">
        <div className="sec-card-title">
          <span>🔗 跨梦关联</span>
          <span
            className="mini-tag"
            style={
              myDreamRelations.length > 0
                ? { background: 'var(--accent-teal-soft)', color: 'var(--accent-teal)' }
                : undefined
            }
          >
            {myDreamRelations.length > 0 ? `${myDreamRelations.length} 条关联` : '独立梦境'}
          </span>
        </div>

        <div className="insp-card-stack">
          {onAddDreamRelation && allDreams.length > 1 && (
            <div className="insp-subpanel">
              <div className="insp-field">
                <div className="insp-field-label">
                  <span>目标梦境</span>
                  <span>可不选</span>
                </div>
                <select
                  className="insp-select"
                  value={relTargetId}
                  onChange={e => onChangeRelTargetId(e.target.value)}
                >
                  <option value="">暂不关联（全新独立梦境）</option>
                  {allDreams
                    .filter(d => d.id !== dream.id)
                    .map(d => (
                      <option key={d.id} value={d.id}>
                        {getDreamDisplayTitle(d).text} ·{' '}
                        {d.dateType === 'exact'
                          ? d.dreamDate || '日期未填'
                          : d.fuzzyEra || '旧梦'}
                      </option>
                    ))}
                </select>
              </div>
              <div className="insp-field">
                <div className="insp-field-label">
                  <span>关联类型</span>
                </div>
                <div className="insp-action-row">
                  <select
                    className="insp-select"
                    value={relType}
                    onChange={e => onChangeRelType(e.target.value)}
                  >
                    {Object.entries(RELATION_LABELS).map(([k, lbl]) => (
                      <option key={k} value={k}>
                        {lbl}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="btn btn-primary insp-btn"
                    disabled={!relTargetId}
                    onClick={async () => {
                      if (!relTargetId) return;
                      await onAddDreamRelation(dream.id, relTargetId, relType);
                      onChangeRelTargetId('');
                    }}
                  >
                    + 关联
                  </button>
                </div>
              </div>
            </div>
          )}

          {myDreamRelations.length > 0 && (
            <div className="rel-chip-list">
              {myDreamRelations.map(rel => {
                const otherId =
                  rel.sourceDreamId === dream.id ? rel.targetDreamId : rel.sourceDreamId;
                const other = dreamMap.get(otherId);
                if (!other) return null;
                return (
                  <div key={rel.id} className="rel-chip-item">
                    <span
                      className="rel-chip-text"
                      title={`${RELATION_LABELS[rel.relationType] ?? rel.relationType} → ${getDreamDisplayTitle(other).text}`}
                      onClick={() => onOpenDream(other.id)}
                    >
                      {RELATION_LABELS[rel.relationType] ?? rel.relationType} →{' '}
                      <b>{getDreamDisplayTitle(other).text}</b>
                    </span>
                    {onDeleteDreamRelation && (
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        style={{ padding: '0 4px', flexShrink: 0 }}
                        onClick={() => void onDeleteDreamRelation(rel.id)}
                      >
                        ✕
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          <div className="insp-divider" />
          <div className="insp-subhead">
            <span>✨ 相似共鸣推荐</span>
            <span>{mergedSimilar.length} 条</span>
          </div>
        </div>

        {mergedSimilar.length > 0 ? (
          mergedSimilar.map(item => (
            <div
              key={item.dream.id}
              style={{
                padding: '8px 0',
                borderBottom: '1px solid var(--border-subtle)',
                fontSize: 12
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 6 }}>
                <b
                  style={{ cursor: 'pointer', color: 'var(--accent-primary)' }}
                  onClick={() => onOpenDream(item.dream.id)}
                >
                  {getDreamDisplayTitle(item.dream).text}
                </b>
                <span style={{ color: 'var(--accent-teal)', whiteSpace: 'nowrap' }}>
                  {item.matchKind === 'hybrid'
                    ? '🧠✦ 混合 '
                    : item.matchKind === 'semantic'
                      ? '🧠 语义 '
                      : ''}
                  {item.score}%
                </span>
              </div>
              <div
                style={{
                  color: 'var(--text-muted)',
                  marginTop: 3,
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center'
                }}
              >
                <span>
                  {item.sharedNames.length > 0
                    ? `共同要素: ${item.sharedNames.join('、')}`
                    : item.matchKind === 'semantic'
                      ? '本地语义向量余弦共振'
                      : '感官/主题接近'}
                </span>
                {item.dream.seriesId && !dream.seriesId && (
                  <button
                    className="btn btn-sm"
                    style={{ padding: '2px 6px' }}
                    onClick={() => onUpdateDream({ ...dream, seriesId: item.dream.seriesId })}
                  >
                    归入同系列
                  </button>
                )}
              </div>
            </div>
          ))
        ) : (
          <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
            存在共同实体或本地语义向量索引时，这里会自动显现历史相似梦境。
          </span>
        )}
      </div>
    </>
  );
};
