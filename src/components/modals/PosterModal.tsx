import React, { useEffect, useRef, useState } from 'react';
import { getDreamAura } from '../../core/aura';
import { desensitizeWithDiff } from '../../core/desensitize';
import { getActiveSensoryKeys } from '../../core/importParser';
import { bridge } from '../../services/bridge';
import {
  DREAM_TYPES,
  DesensitizeRuleDto,
  DreamRecordDto,
  getDreamDisplayTitle,
  getSensoryMeta
} from '../../types/domain';

interface PosterModalProps {
  dream: DreamRecordDto | null;
  rules: DesensitizeRuleDto[];
  onClose: () => void;
  onToast: (msg: string) => void;
}

function wrapCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  lineHeight: number,
  maxLines: number
) {
  let line = '';
  let lineCount = 0;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '\n') {
      ctx.fillText(line, x, y + lineCount * lineHeight);
      line = '';
      lineCount += 1;
      if (lineCount >= maxLines) return;
      continue;
    }
    const test = line + ch;
    if (ctx.measureText(test).width > maxWidth) {
      ctx.fillText(line, x, y + lineCount * lineHeight);
      line = ch;
      lineCount += 1;
      if (lineCount >= maxLines) return;
    } else {
      line = test;
    }
  }
  if (line && lineCount < maxLines) {
    ctx.fillText(line, x, y + lineCount * lineHeight);
  }
}

export const PosterModal: React.FC<PosterModalProps> = ({ dream, rules, onClose, onToast }) => {
  const [useDesensitize, setUseDesensitize] = useState(true);
  const [coverDataUrl, setCoverDataUrl] = useState<string | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    let active = true;
    setCoverDataUrl(null);
    if (!dream) return () => { active = false; };
    void bridge.listDreamMedia(dream.id).then(async res => {
      if (!active || !res.ok || !res.data) return;
      const cover = res.data.find(m => m.kind === 'cover');
      if (!cover) return;
      const urlRes = await bridge.readMediaDataUrl(cover.relPath);
      if (active && urlRes.ok && urlRes.data) {
        setCoverDataUrl(urlRes.data);
      }
    });
    return () => { active = false; };
  }, [dream?.id]);

  useEffect(() => {
    if (!dream || !canvasRef.current) return;
    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const W = canvas.width;
    const H = canvas.height;
    const aura = getDreamAura(dream);

    const drawPoster = (coverImg?: HTMLImageElement) => {
      const grad = ctx.createLinearGradient(0, 0, W, H);
      grad.addColorStop(0, aura.stops[0]);
      grad.addColorStop(0.55, aura.stops[1]);
      grad.addColorStop(1, '#070b14');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, W, H);

      if (coverImg) {
        ctx.save();
        ctx.globalAlpha = 0.32;
        const imgAspect = coverImg.width / Math.max(1, coverImg.height);
        const bannerH = 260;
        const drawW = Math.max(W, bannerH * imgAspect);
        const drawH = drawW / imgAspect;
        ctx.drawImage(coverImg, (W - drawW) / 2, 0, drawW, drawH);
        const fade = ctx.createLinearGradient(0, 40, 0, bannerH + 60);
        fade.addColorStop(0, 'rgba(7,11,20,0.1)');
        fade.addColorStop(1, '#070b14');
        ctx.globalAlpha = 1;
        ctx.fillStyle = fade;
        ctx.fillRect(0, 40, W, bannerH + 20);
        ctx.restore();
      }

      const glow = ctx.createRadialGradient(W * 0.72, H * 0.24, 20, W * 0.72, H * 0.24, 280);
      glow.addColorStop(0, `${aura.accent}44`);
      glow.addColorStop(1, 'transparent');
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, W, H);

      ctx.fillStyle = 'rgba(255,255,255,0.45)';
      for (let i = 0; i < 42; i += 1) {
        const sx = ((i * 173 + 47) % (W - 60)) + 30;
        const sy = ((i * 251 + 29) % (H - 80)) + 40;
        ctx.beginPath();
        ctx.arc(sx, sy, i % 3 === 0 ? 1.8 : 1.0, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.strokeStyle = 'rgba(255,255,255,0.18)';
      ctx.lineWidth = 2;
      ctx.strokeRect(28, 28, W - 56, H - 56);

      ctx.fillStyle = aura.accent;
      ctx.font = 'bold 18px sans-serif';
      ctx.fillText(`DREAM ATLAS · ${aura.label}`, 56, 78);

      const dateLabel = dream.dateType === 'exact' ? dream.dreamDate ?? '' : dream.fuzzyEra || '模糊时间';
      ctx.fillStyle = 'rgba(235,242,255,0.75)';
      ctx.font = '16px monospace';
      ctx.fillText(`${dateLabel}  |  ${DREAM_TYPES[dream.dreamType].label}`, 56, 110);

      let titleStr = getDreamDisplayTitle(dream).text;
      let bodyStr = dream.rawContent;
      if (useDesensitize) {
        titleStr = desensitizeWithDiff(titleStr, rules).plain;
        bodyStr = desensitizeWithDiff(bodyStr, rules).plain;
      }

      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 34px sans-serif';
      wrapCanvasText(ctx, titleStr, 56, 178, W - 112, 46, 2);

      ctx.fillStyle = 'rgba(230,238,255,0.88)';
      ctx.font = '20px sans-serif';
      wrapCanvasText(ctx, bodyStr, 56, 300, W - 112, 34, 8);

      ctx.fillStyle = 'rgba(255,255,255,0.65)';
      ctx.font = 'bold 16px sans-serif';
      ctx.fillText(
        `自由意志清醒度: ${'●'.repeat(dream.lucidityScore)}${'○'.repeat(5 - dream.lucidityScore)} (${dream.lucidityScore}/5)`,
        56,
        H - 210
      );

      const sKeys = getActiveSensoryKeys(dream.sensoryIntensities).slice(0, 4);
      sKeys.forEach((sk, idx) => {
        const sm = getSensoryMeta(sk);
        const lv = dream.sensoryIntensities[sk] ?? 3;
        const y = H - 168 + idx * 28;
        ctx.fillStyle = 'rgba(235,242,255,0.85)';
        ctx.font = '15px sans-serif';
        ctx.fillText(sm.label, 56, y);
        ctx.fillStyle = 'rgba(255,255,255,0.14)';
        ctx.fillRect(140, y - 12, 220, 10);
        ctx.fillStyle = aura.accent;
        ctx.fillRect(140, y - 12, (lv / 5) * 220, 10);
      });

      ctx.fillStyle = 'rgba(255,255,255,0.45)';
      ctx.font = '14px sans-serif';
      ctx.fillText('Generated locally by Dream Atlas · Local-First Archive', 56, H - 52);
    };

    if (coverDataUrl) {
      const img = new Image();
      img.onload = () => drawPoster(img);
      img.onerror = () => drawPoster();
      img.src = coverDataUrl;
    } else {
      drawPoster();
    }
  }, [dream, rules, useDesensitize, coverDataUrl]);

  if (!dream) return null;

  const copyPosterImage = async () => {
    if (!canvasRef.current) return;
    try {
      const blob = await new Promise<Blob | null>(resolve =>
        canvasRef.current?.toBlob(resolve, 'image/png')
      );
      if (blob && navigator.clipboard && typeof ClipboardItem !== 'undefined') {
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
        onToast('氛围海报图片已复制到剪贴板');
      } else {
        onToast('当前环境不支持复制图片，请点击下载 PNG');
      }
    } catch {
      onToast('复制图片失败，请点击下载 PNG');
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={e => e.stopPropagation()}>
        <div className="modal-header">
          <div className="modal-title">🎨 梦境氛围海报 — {getDreamDisplayTitle(dream).text}</div>
          <button className="btn btn-ghost btn-sm" onClick={onClose}>
            ✕
          </button>
        </div>
        <div className="modal-body" style={{ alignItems: 'center' }}>
          <label style={{ fontSize: 12.5, display: 'flex', alignItems: 'center', gap: 6, alignSelf: 'flex-start', cursor: 'pointer' }}>
            <input type="checkbox" checked={useDesensitize} onChange={e => setUseDesensitize(e.target.checked)} />
            <span>自动套用「全局脱敏词典」（隐藏现实真名后再生成分享海报）</span>
          </label>
          <canvas
            ref={canvasRef}
            width={720}
            height={920}
            style={{
              width: '100%',
              maxWidth: 360,
              height: 'auto',
              borderRadius: 12,
              border: '1px solid var(--border-strong)',
              boxShadow: 'var(--shadow-lg)'
            }}
          />
        </div>
        <div className="modal-footer">
          <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>纯本地 Canvas 渲染，不消耗任何 AI 生图额度</span>
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="btn btn-sm" onClick={() => void copyPosterImage()}>
              📋 复制图片
            </button>
            <button
              className="btn btn-primary btn-sm"
              onClick={() => {
                if (!canvasRef.current) return;
                const link = document.createElement('a');
                link.download = `dream-poster-${dream.id}.png`;
                link.href = canvasRef.current.toDataURL('image/png');
                link.click();
                onToast('氛围海报 PNG 已下载！');
              }}
            >
              ⬇ 下载 PNG 海报
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
