import React, { useEffect, useRef, useState } from 'react';
import { bridge, isTauriRuntime } from '../../services/bridge';
import { DreamRecordDto, EntityDto, getDreamDisplayTitle } from '../../types/domain';

interface SearchModalProps {
  open: boolean;
  dreams: DreamRecordDto[];
  entities: EntityDto[];
  onClose: () => void;
  onSelectDream: (id: string) => void;
  onSelectEntity: (id: string) => void;
}

export const SearchModal: React.FC<SearchModalProps> = ({
  open,
  dreams,
  entities,
  onClose,
  onSelectDream,
  onSelectEntity
}) => {
  const [query, setQuery] = useState('');
  const [matchedDreams, setMatchedDreams] = useState<DreamRecordDto[]>(dreams.slice(0, 6));
  const [matchedEnts, setMatchedEnts] = useState<EntityDto[]>(entities.slice(0, 6));
  const [elapsedMs, setElapsedMs] = useState<number | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setQuery('');
      window.setTimeout(() => inputRef.current?.focus(), 40);
    }
  }, [open]);

  const dreamsRef = useRef(dreams);
  const entitiesRef = useRef(entities);
  dreamsRef.current = dreams;
  entitiesRef.current = entities;

  useEffect(() => {
    if (!open) return;
    let active = true;
    const timer = window.setTimeout(async () => {
      const curDreams = dreamsRef.current;
      const curEntities = entitiesRef.current;
      if (isTauriRuntime()) {
        const res = await bridge.searchDreams(query, {
          theme: 'starlight',
          aiMode: 'offline',
          heroCollapsed: false,
          celebrationEnabled: true,
          dreams: curDreams,
          entities: curEntities,
          series: [],
          desensitizeRules: [],
          squarePosts: [],
          realityLogs: [],
          celebratedMilestones: []
        });
        if (!active || !res.ok || !res.data) return;
        setMatchedDreams(res.data.dreams.slice(0, 6));
        setMatchedEnts(res.data.entities.slice(0, 6));
        setElapsedMs(res.data.elapsedMs);
      } else {
        const q = query.trim().toLowerCase();
        setMatchedDreams(
          curDreams
            .filter(d => !q || `${d.title} ${d.rawContent} ${d.fuzzyEra}`.toLowerCase().includes(q))
            .slice(0, 6)
        );
        setMatchedEnts(
          curEntities
            .filter(e => !q || `${e.name} ${e.description}`.toLowerCase().includes(q))
            .slice(0, 6)
        );
        setElapsedMs(1);
      }
    }, 60);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [open, query]);

  if (!open) return null;

  return (
    <div
      className="modal-backdrop search-modal-backdrop"
      onMouseDown={e => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal">
        <div className="modal-header search-modal-header">
          <svg
            width="15"
            height="15"
            viewBox="0 0 24 24"
            fill="none"
            stroke="var(--accent-teal)"
            strokeWidth="2.1"
            strokeLinecap="round"
            strokeLinejoin="round"
            style={{ flexShrink: 0 }}
            aria-hidden="true"
          >
            <circle cx="11" cy="11" r="7.5" />
            <path d="M20 20l-3.8-3.8" />
          </svg>
          <input
            ref={inputRef}
            type="text"
            className="search-modal-input"
            placeholder="全文搜索梦境标题、正文、人物、地点或情绪 (FTS5 + jieba)..."
            value={query}
            onChange={e => setQuery(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Escape') onClose();
            }}
          />
          {elapsedMs !== null && (
            <span className="mini-tag" style={{ flexShrink: 0, color: 'var(--accent-teal)' }}>
              {elapsedMs} ms
            </span>
          )}
          <button className="btn btn-ghost btn-sm" onClick={onClose}>
            ESC
          </button>
        </div>
        <div className="modal-body" style={{ maxHeight: 440 }}>
          <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>梦境记录</div>
          {matchedDreams.length > 0 ? (
            matchedDreams.map(d => (
              <div
                key={d.id}
                className="sec-card"
                style={{ cursor: 'pointer' }}
                onClick={() => {
                  onClose();
                  onSelectDream(d.id);
                }}
              >
                <b>📖 {getDreamDisplayTitle(d).text}</b>
                <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 3 }}>
                  {d.rawContent.slice(0, 64)}...
                </div>
              </div>
            ))
          ) : (
            <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>无匹配梦境</div>
          )}

          <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginTop: 6 }}>世界观实体</div>
          {matchedEnts.length > 0 ? (
            matchedEnts.map(e => (
              <div
                key={e.id}
                className="sec-card"
                style={{ cursor: 'pointer' }}
                onClick={() => {
                  onClose();
                  onSelectEntity(e.id);
                }}
              >
                <b>
                  {e.entityType === 'person' ? '@' : '#'} {e.name}
                </b>{' '}
                <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>— {e.description}</span>
              </div>
            ))
          ) : (
            <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>无匹配实体</div>
          )}
        </div>
        <div
          className="modal-footer"
          style={{ padding: '8px 16px', fontSize: 11.5, color: 'var(--text-muted)' }}
        >
          <span>点击空白处或按 ESC 关闭 · 点击结果直接跳转</span>
          <span>
            {matchedDreams.length} 条梦境 · {matchedEnts.length} 个实体
          </span>
        </div>
      </div>
    </div>
  );
};
