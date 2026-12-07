import React from 'react';
import { getDayAlmanac } from '../core/lunarCalendar';
import { getLocalIsoDate } from '../core/streak';
import {
  DREAM_TYPES,
  DreamRecordDto,
  RealityLogDto,
  SLEEP_QUALITY_OPTIONS,
  getDreamDisplayTitle
} from '../types/domain';

interface AlmanacDetailModalProps {
  isoDate: string | null;
  dayDreams: DreamRecordDto[];
  realityLog?: RealityLogDto;
  onClose: () => void;
  onOpenDream: (dreamId: string) => void;
  onQuickCreateDream: (isoDate: string) => void;
}

export const AlmanacDetailModal: React.FC<AlmanacDetailModalProps> = ({
  isoDate,
  dayDreams,
  realityLog,
  onClose,
  onOpenDream,
  onQuickCreateDream
}) => {
  if (!isoDate) return null;

  const info = getDayAlmanac(isoDate);
  const isFuture = isoDate > getLocalIsoDate();
  const sleepMeta = realityLog?.sleepQuality
    ? SLEEP_QUALITY_OPTIONS.find(o => o.score === realityLog.sleepQuality)
    : undefined;

  return (
    <div
      className="modal-backdrop"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={`${isoDate} 农历黄历详情`}
    >
      <div className="modal modal-wide almanac-modal" onClick={e => e.stopPropagation()}>
        <div className="modal-header almanac-modal-header">
          <div>
            <div className="almanac-kicker">
              <span>{info.isoDate}</span>
              <span>·</span>
              <span>{info.weekdayLabel}</span>
              <span>·</span>
              <span>{info.constellation}</span>
              {info.holidayName && (
                <span className="almanac-holiday-pill">{info.holidayName}</span>
              )}
              {info.holidayBadge && (
                <span
                  className={`almanac-badge-inline ${info.holidayBadge === '休' ? 'rest' : 'work'}`}
                >
                  {info.holidayBadge === '休' ? '法定休假' : '调休上班'}
                </span>
              )}
            </div>
            <h3 className="almanac-title-main">
              {info.lunarFullText}
              <span className="almanac-title-sub">
                {info.ganZhiYear} · {info.zodiac}年
              </span>
            </h3>
            <div className="almanac-ganzhi-row">
              <span>{info.ganZhiMonth}月</span>
              <span>·</span>
              <span>{info.ganZhiDay}日</span>
              {info.solarTerm && (
                <>
                  <span>·</span>
                  <span className="almanac-term-pill">节气：{info.solarTerm}</span>
                </>
              )}
              {info.shuJiuOrFu && (
                <>
                  <span>·</span>
                  <span className="almanac-term-pill">{info.shuJiuOrFu}</span>
                </>
              )}
              {info.distanceLabel && (
                <>
                  <span>·</span>
                  <span className="almanac-distance">{info.distanceLabel}</span>
                </>
              )}
            </div>
          </div>
          <button type="button" className="btn btn-sm" onClick={onClose} aria-label="关闭黄历弹窗">
            ✕
          </button>
        </div>

        <div className="modal-body almanac-modal-body">
          {/* 宜 / 忌 双栏卡 */}
          <div className="almanac-yiji-grid">
            <div className="almanac-yiji-card yi">
              <div className="almanac-yiji-badge yi">宜</div>
              <div className="almanac-yiji-tags">
                {info.yi.length > 0 ? (
                  info.yi.map(item => (
                    <span key={item} className="almanac-tag yi">
                      {item}
                    </span>
                  ))
                ) : (
                  <span className="muted">诸事不宜</span>
                )}
              </div>
            </div>

            <div className="almanac-yiji-card ji">
              <div className="almanac-yiji-badge ji">忌</div>
              <div className="almanac-yiji-tags">
                {info.ji.length > 0 ? (
                  info.ji.map(item => (
                    <span key={item} className="almanac-tag ji">
                      {item}
                    </span>
                  ))
                ) : (
                  <span className="muted">诸事不忌</span>
                )}
              </div>
            </div>
          </div>

          {/* 传统星宿与神煞参数 */}
          <div className="almanac-meta-grid">
            <div className="almanac-meta-item">
              <div className="almanac-meta-label">冲煞</div>
              <div className="almanac-meta-val">{info.chongSha || '—'}</div>
            </div>
            <div className="almanac-meta-item">
              <div className="almanac-meta-label">彭祖百忌</div>
              <div className="almanac-meta-val">{info.pengZu || '—'}</div>
            </div>
            <div className="almanac-meta-item">
              <div className="almanac-meta-label">吉神宜趋</div>
              <div className="almanac-meta-val">{info.jiShen.join('、') || '—'}</div>
            </div>
            <div className="almanac-meta-item">
              <div className="almanac-meta-label">凶煞宜忌</div>
              <div className="almanac-meta-val">{info.xiongSha.join('、') || '—'}</div>
            </div>
          </div>

          {/* 当日梦境与睡眠联动档案 */}
          <div className="almanac-dream-section">
            <div className="almanac-dream-header">
              <div>
                <strong>🌙 当日星夜档案</strong>
                <span className="muted" style={{ marginLeft: 8, fontSize: 12 }}>
                  {isFuture
                    ? '该日期尚未到来'
                    : dayDreams.length > 0
                      ? `共记录 ${dayDreams.length} 场梦境`
                      : realityLog?.dreamRecallState === 'none'
                        ? '当日已标记无梦轻打卡'
                        : '当日尚无梦境记录'}
                  {!isFuture && sleepMeta ? ` · 睡眠状态「${sleepMeta.icon} ${sleepMeta.label}」` : ''}
                </span>
              </div>
              {isFuture ? (
                <span className="mini-tag" style={{ color: 'var(--accent-amber)' }}>
                  ⏳ 尚未到来，暂不可打卡记梦
                </span>
              ) : (
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  onClick={() => {
                    onClose();
                    onQuickCreateDream(isoDate);
                  }}
                >
                  + 补记该日梦境
                </button>
              )}
            </div>

            {dayDreams.length > 0 && (
              <div className="almanac-dream-list">
                {dayDreams.map(d => {
                  const tm = DREAM_TYPES[d.dreamType];
                  return (
                    <button
                      key={d.id}
                      type="button"
                      className="almanac-dream-row"
                      onClick={() => {
                        onClose();
                        onOpenDream(d.id);
                      }}
                    >
                      <span className={`tag ${tm.cls}`}>{tm.label}</span>
                      <span className="almanac-dream-title">{getDreamDisplayTitle(d).text}</span>
                      <span className="almanac-dream-open">打开工作台 ▸</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        <div className="modal-footer">
          <span className="muted" style={{ fontSize: 12 }}>
            💡 提示：在日历卡片上双击任意日期均可唤出完整黄历与当日档案
          </span>
          <button type="button" className="btn" onClick={onClose}>
            关闭
          </button>
        </div>
      </div>
    </div>
  );
};
