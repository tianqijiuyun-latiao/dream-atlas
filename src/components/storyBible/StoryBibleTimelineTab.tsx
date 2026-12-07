import React from 'react';
import {
  DREAM_TYPES,
  DreamRecordDto,
  getDreamDisplayTitle
} from '../../types/domain';

export interface StoryBibleTimelineTabProps {
  seriesName: string;
  seriesDreams: DreamRecordDto[];
  onJumpToDream: (dreamId: string) => void;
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

export const StoryBibleTimelineTab: React.FC<StoryBibleTimelineTabProps> = ({
  seriesName,
  seriesDreams,
  onJumpToDream
}) => {
  return (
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
            可在梦境工作台右侧检视面板中将梦境归属到「{seriesName}」。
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
                      onClick={() => onJumpToDream(dream.id)}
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
  );
};
