import React, { useEffect, useMemo, useState } from 'react';
import {
  buildMonthlyReportSummary,
  listAvailableReportMonths
} from '../core/insightsAnalytics';
import { DreamRecordDto, EntityDto, RealityLogDto } from '../types/domain';

interface MonthlyReportModalProps {
  open: boolean;
  dreams: DreamRecordDto[];
  entities: EntityDto[];
  realityLogs: RealityLogDto[];
  celebratedMilestones: number[];
  onClose: () => void;
  onToast: (msg: string) => void;
}

export const MonthlyReportModal: React.FC<MonthlyReportModalProps> = ({
  open,
  dreams,
  entities,
  realityLogs,
  celebratedMilestones,
  onClose,
  onToast
}) => {
  const months = useMemo(
    () => listAvailableReportMonths(dreams, realityLogs),
    [dreams, realityLogs]
  );
  const [selectedMonth, setSelectedMonth] = useState(() => months[0]);
  const [imageUrl, setImageUrl] = useState<string>('');

  useEffect(() => {
    if (open && months.length > 0 && !months.includes(selectedMonth)) {
      setSelectedMonth(months[0]);
    }
  }, [open, months, selectedMonth]);

  const report = useMemo(
    () =>
      buildMonthlyReportSummary(
        dreams,
        entities,
        realityLogs,
        celebratedMilestones,
        selectedMonth || months[0]
      ),
    [dreams, entities, realityLogs, celebratedMilestones, selectedMonth, months]
  );

  useEffect(() => {
    if (!open) return;
    const canvas = document.createElement('canvas');
    canvas.width = 720;
    canvas.height = 1080;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const grad = ctx.createLinearGradient(0, 0, 720, 1080);
    grad.addColorStop(0, '#091022');
    grad.addColorStop(0.55, '#151c3b');
    grad.addColorStop(1, '#070b14');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 720, 1080);

    const glow = ctx.createRadialGradient(540, 180, 20, 540, 180, 320);
    glow.addColorStop(0, 'rgba(56, 226, 199, 0.28)');
    glow.addColorStop(0.6, 'rgba(126, 148, 255, 0.14)');
    glow.addColorStop(1, 'transparent');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, 720, 1080);

    for (let i = 0; i < 70; i += 1) {
      const sx = ((i * 197 + 29) % 660) + 30;
      const sy = ((i * 263 + 41) % 1020) + 30;
      ctx.fillStyle = `rgba(235, 244, 255, ${0.18 + (i % 5) * 0.1})`;
      ctx.beginPath();
      ctx.arc(sx, sy, i % 4 === 0 ? 1.8 : 1, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.strokeStyle = 'rgba(160, 182, 255, 0.24)';
    ctx.lineWidth = 2;
    ctx.strokeRect(30, 30, 660, 1020);

    ctx.fillStyle = '#38e2c7';
    ctx.font = 'bold 18px sans-serif';
    ctx.fillText('DREAM ATLAS · 星夜天文台月度观测报告', 58, 84);

    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 42px sans-serif';
    ctx.fillText(report.monthLabel, 58, 144);

    // 4 核心指标卡
    const cards = [
      { label: '记录梦境', value: `${report.dreamCount} 场` },
      { label: '高清醒梦', value: `${report.lucidCount} 场` },
      { label: '最长连签', value: `${report.maxStreakInMonth} 天` },
      { label: '平均睡眠体感', value: `${report.avgSleep} / 5` }
    ];
    cards.forEach((c, idx) => {
      const col = idx % 2;
      const row = Math.floor(idx / 2);
      const x = 58 + col * 308;
      const y = 186 + row * 116;
      ctx.fillStyle = 'rgba(255, 255, 255, 0.06)';
      ctx.strokeStyle = 'rgba(126, 148, 255, 0.28)';
      ctx.lineWidth = 1.5;
      ctx.fillRect(x, y, 288, 96);
      ctx.strokeRect(x, y, 288, 96);

      ctx.fillStyle = 'rgba(195, 210, 240, 0.78)';
      ctx.font = '15px sans-serif';
      ctx.fillText(c.label, x + 20, y + 34);

      ctx.fillStyle = idx === 2 ? '#38e2c7' : idx === 3 ? '#f5b971' : '#eef2ff';
      ctx.font = 'bold 30px sans-serif';
      ctx.fillText(c.value, x + 20, y + 74);
    });

    // 高频梦境实体与主导感官
    ctx.fillStyle = '#b08eff';
    ctx.font = 'bold 18px sans-serif';
    ctx.fillText(`✦ 本月主导感官：${report.topSensoryLabel}  |  平均清醒度：${report.avgLucidity} / 5`, 58, 456);

    ctx.fillStyle = 'rgba(235, 242, 255, 0.85)';
    ctx.font = 'bold 18px sans-serif';
    ctx.fillText('高频世界观实体 TOP：', 58, 504);

    ctx.font = '18px sans-serif';
    ctx.fillStyle = '#38e2c7';
    const entLine =
      report.topEntities.length > 0
        ? report.topEntities.map(e => `${e.name} (${e.count}次)`).join('   ·   ')
        : '本月尚未沉淀双链实体';
    ctx.fillText(entLine, 58, 538);

    // 徽章成就
    ctx.fillStyle = '#f5b971';
    ctx.font = 'bold 18px sans-serif';
    ctx.fillText(
      `🏅 观测天数：${report.checkedDays} 天  ·  星章：${report.badgeTitles.join(' / ') || '蓄力点亮中'}`,
      58,
      592
    );

    // 本月代表性梦境卡片
    ctx.fillStyle = 'rgba(255, 255, 255, 0.05)';
    ctx.strokeStyle = 'rgba(56, 226, 199, 0.35)';
    ctx.fillRect(58, 638, 604, 290);
    ctx.strokeRect(58, 638, 604, 290);

    ctx.fillStyle = '#38e2c7';
    ctx.font = 'bold 16px sans-serif';
    ctx.fillText('本月最深邃梦境切片', 82, 680);

    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 26px sans-serif';
    ctx.fillText(report.highlightTitle.slice(0, 22), 82, 726);

    ctx.fillStyle = 'rgba(225, 234, 255, 0.88)';
    ctx.font = '20px sans-serif';
    const quote = report.highlightQuote;
    for (let lineIdx = 0; lineIdx < 3; lineIdx += 1) {
      const slice = quote.slice(lineIdx * 24, (lineIdx + 1) * 24);
      if (slice) ctx.fillText(slice, 82, 780 + lineIdx * 36);
    }

    ctx.fillStyle = 'rgba(165, 180, 208, 0.78)';
    ctx.font = '14px monospace';
    ctx.fillText('DREAM ATLAS OBSERVATORY · 100% LOCAL-FIRST ARCHIVE', 58, 1005);

    setImageUrl(canvas.toDataURL('image/png'));
  }, [open, report]);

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

  if (!open) return null;

  const copyReport = async () => {
    if (!imageUrl) return;
    try {
      const resp = await fetch(imageUrl);
      const blob = await resp.blob();
      if (navigator.clipboard && typeof ClipboardItem !== 'undefined') {
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
        onToast('天文台月报图片已复制到剪贴板');
      } else {
        onToast('当前环境不支持复制图片，请点击下载 PNG');
      }
    } catch {
      onToast('复制图片失败，请点击下载 PNG');
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" style={{ maxWidth: 480 }} onClick={e => e.stopPropagation()}>
        <div className="modal-header">
          <div className="modal-title">🌌 星夜天文台 · 月度观测长图</div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <select
              className="input"
              style={{ padding: '4px 8px', fontSize: 12 }}
              value={selectedMonth}
              onChange={e => setSelectedMonth(e.target.value)}
            >
              {months.map(m => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
            <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>
              ✕
            </button>
          </div>
        </div>

        <div className="modal-body" style={{ alignItems: 'center' }}>
          {imageUrl && (
            <img
              src={imageUrl}
              alt={`${report.monthLabel} 天文台月报`}
              className="streak-poster-preview"
              style={{ maxWidth: 360 }}
            />
          )}
        </div>

        <div className="modal-footer">
          <button type="button" className="btn btn-sm" onClick={() => void copyReport()}>
            📋 复制月报图片
          </button>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => {
              if (!imageUrl) return;
              const link = document.createElement('a');
              link.download = `dream-atlas-report-${report.month}.png`;
              link.href = imageUrl;
              link.click();
              onToast(`已下载 ${report.monthLabel} 天文台月报 PNG`);
            }}
          >
            ⬇ 下载 PNG 月报
          </button>
        </div>
      </div>
    </div>
  );
};
