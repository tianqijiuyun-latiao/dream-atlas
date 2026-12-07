import React, { useMemo, useState } from 'react';
import { computeResonances } from '../core/similarity';
import { DreamRecordDto, SquarePostDto, getSensoryMeta } from '../types/domain';
import { RichText } from './RichText';

interface SquareViewProps {
  localDreams: DreamRecordDto[];
  posts: SquarePostDto[];
  onLikePost: (postId: string) => void;
  onAddComment: (postId: string, text: string) => void;
}

const SQUARE_TAGS = ['#味觉梦', '#清醒梦', '#无尽商场', '#连续梦', '#高拟真触觉'];

export const SquareView: React.FC<SquareViewProps> = ({
  localDreams,
  posts,
  onLikePost,
  onAddComment
}) => {
  const [tagFilter, setTagFilter] = useState('all');
  const [commentInputs, setCommentInputs] = useState<Record<string, string>>({});

  const resonances = useMemo(() => computeResonances(localDreams, posts), [localDreams, posts]);
  const filteredPosts = useMemo(
    () => posts.filter(p => tagFilter === 'all' || p.tags.includes(tagFilter)),
    [posts, tagFilter]
  );

  return (
    <>
      <div className="topbar">
        <div className="topbar-left">
          <span className="topbar-title">💬 梦友广场（Phase 2 · 脱敏匿名交流区）</span>
          <span className="topbar-sub">只接收经用户显式脱敏发布的副本，与本地私密梦库物理隔离</span>
        </div>
      </div>

      <div className="content-scroll">
        <div className="resonance-banner">
          <div>
            <span style={{ fontWeight: 700, fontSize: 15, color: 'var(--accent-teal)' }}>
              📡 共梦雷达（基于本地梦库特征的匿名共鸣匹配）
            </span>
            <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
              以下梦友与你的历史梦境拥有高度相似的感官或空间意象：
            </div>
          </div>
          <div className="resonance-grid">
            {resonances.map(r => (
              <div
                key={r.post.id}
                className="resonance-card"
                onClick={() => document.getElementById(`post-${r.post.id}`)?.scrollIntoView({ behavior: 'smooth' })}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 5 }}>
                  <b>🎭 {r.post.author}</b>
                  <span
                    className="mini-tag"
                    style={{ background: 'var(--accent-teal-soft)', color: 'var(--accent-teal)', fontWeight: 600 }}
                  >
                    {r.score}% 共鸣
                  </span>
                </div>
                <div style={{ fontSize: 12.5, marginBottom: 6 }}>{r.post.title}</div>
                <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                  共同特征：
                  {r.sharedSensory
                    .map(s => getSensoryMeta(s).label)
                    .concat(r.sharedMotifs)
                    .slice(0, 4)
                    .join(' · ') || '高拟真梦体验'}
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="filter-panel">
          <div className="filter-row">
            <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>按同类梦境标签聚合：</span>
            <span
              className={`chip ${tagFilter === 'all' ? 'active' : ''}`}
              onClick={() => setTagFilter('all')}
            >
              全部动态
            </span>
            {SQUARE_TAGS.map(t => (
              <span
                key={t}
                className={`chip violet ${tagFilter === t ? 'active' : ''}`}
                onClick={() => setTagFilter(t)}
              >
                {t}
              </span>
            ))}
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {filteredPosts.map(p => (
            <div key={p.id} id={`post-${p.id}`} className="dream-card" style={{ cursor: 'default' }}>
              <div className="card-top">
                <div className="card-meta-left">
                  <span
                    className="mini-tag"
                    style={{ background: 'var(--accent-teal-soft)', color: 'var(--accent-teal)' }}
                  >
                    🎭 {p.author}
                  </span>
                  <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>{p.timeLabel}</span>
                </div>
                <button className="btn btn-sm" onClick={() => onLikePost(p.id)}>
                  ✨ 我也梦过类似 ({p.likes})
                </button>
              </div>
              <h3 className="card-title" style={{ margin: '6px 0' }}>
                {p.title}
              </h3>
              <p style={{ fontSize: 13.5, color: 'var(--text-secondary)', margin: '6px 0 10px' }}>
                <RichText text={p.excerpt} />
              </p>
              <div className="tag-group" style={{ marginBottom: 10 }}>
                {p.tags.map(t => (
                  <span key={t} className="series-tag">
                    {t}
                  </span>
                ))}
              </div>
              <div style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: 10 }}>
                {p.comments.map(c => (
                  <div key={c.id} style={{ fontSize: 12.5, color: 'var(--text-secondary)', marginBottom: 5 }}>
                    <b>{c.user}：</b>
                    {c.text}
                  </div>
                ))}
                <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
                  <input
                    type="text"
                    className="input"
                    placeholder="留下一条共鸣评论..."
                    style={{ flex: 1, padding: '5px 9px', fontSize: 12 }}
                    value={commentInputs[p.id] ?? ''}
                    onChange={e => setCommentInputs(prev => ({ ...prev, [p.id]: e.target.value }))}
                    onKeyDown={e => {
                      if (e.key === 'Enter' && (commentInputs[p.id] ?? '').trim()) {
                        onAddComment(p.id, commentInputs[p.id].trim());
                        setCommentInputs(prev => ({ ...prev, [p.id]: '' }));
                      }
                    }}
                  />
                  <button
                    className="btn btn-sm"
                    onClick={() => {
                      const val = (commentInputs[p.id] ?? '').trim();
                      if (!val) return;
                      onAddComment(p.id, val);
                      setCommentInputs(prev => ({ ...prev, [p.id]: '' }));
                    }}
                  >
                    评论
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </>
  );
};
