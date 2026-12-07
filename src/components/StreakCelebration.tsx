import React, { useEffect, useRef, useState } from 'react';
import { StreakMilestone } from '../core/streak';
import { StreakBadgeIcon } from './StreakBadgeIcon';

interface StreakCelebrationProps {
  milestone: StreakMilestone | null;
  currentStreak: number;
  longestStreak?: number;
  totalDreams: number;
  onClose: () => void;
  onToast: (msg: string) => void;
}

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  color: string;
  alpha: number;
  decay: number;
}

export const StreakCelebration: React.FC<StreakCelebrationProps> = ({
  milestone,
  currentStreak,
  longestStreak = 0,
  totalDreams,
  onClose,
  onToast
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [posterUrl, setPosterUrl] = useState<string | null>(null);

  useEffect(() => {
    setPosterUrl(null);
  }, [milestone]);

  // 1.8 秒克制星尘极光绽放动画，播完自动停止释放资源
  useEffect(() => {
    if (!milestone) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const W = window.innerWidth;
    const H = window.innerHeight;
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    ctx.scale(dpr, dpr);

    const palette = ['#7e94ff', '#38e2c7', '#b08eff', '#f5b971', '#eef2ff'];
    const cx = W / 2;
    const cy = H / 2 - 36;
    const particles: Particle[] = Array.from({ length: 64 }, (_, i) => {
      const ang = (i / 64) * Math.PI * 2 + (Math.random() - 0.5) * 0.35;
      const speed = 2.2 + Math.random() * 5.2;
      return {
        x: cx,
        y: cy,
        vx: Math.cos(ang) * speed,
        vy: Math.sin(ang) * speed - 0.6,
        r: 1.5 + Math.random() * 2.6,
        color: palette[i % palette.length],
        alpha: 0.95,
        decay: 0.011 + Math.random() * 0.01
      };
    });

    let rafId = 0;
    const start = performance.now();

    const frame = (now: number) => {
      const elapsed = now - start;
      ctx.clearRect(0, 0, W, H);

      // 柔和极光扩散圈
      if (elapsed < 1200) {
        const progress = elapsed / 1200;
        const ringR = 30 + progress * 210;
        ctx.beginPath();
        ctx.arc(cx, cy, ringR, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(56, 226, 199, ${(1 - progress) * 0.42})`;
        ctx.lineWidth = 2.4;
        ctx.stroke();
      }

      let alive = false;
      for (const p of particles) {
        if (p.alpha <= 0.02) continue;
        alive = true;
        p.x += p.vx;
        p.y += p.vy;
        p.vx *= 0.975;
        p.vy = p.vy * 0.975 + 0.04;
        p.alpha -= p.decay;

        ctx.save();
        ctx.globalAlpha = Math.max(0, p.alpha);
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      if (alive && elapsed < 2000) {
        rafId = window.requestAnimationFrame(frame);
      } else {
        ctx.clearRect(0, 0, W, H);
      }
    };

    rafId = window.requestAnimationFrame(frame);
    return () => window.cancelAnimationFrame(rafId);
  }, [milestone]);

  if (!milestone) return null;

  const displayDays = Math.max(currentStreak, longestStreak, milestone.days);

  const generatePosterPreview = () => {
    const canvas = document.createElement('canvas');
    canvas.width = 720;
    canvas.height = 920;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const grad = ctx.createLinearGradient(0, 0, 720, 920);
    grad.addColorStop(0, '#091024');
    grad.addColorStop(0.55, '#191438');
    grad.addColorStop(1, '#070b14');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 720, 920);

    const glow = ctx.createRadialGradient(360, 320, 20, 360, 320, 280);
    glow.addColorStop(0, 'rgba(56, 226, 199, 0.32)');
    glow.addColorStop(0.5, 'rgba(176, 142, 255, 0.16)');
    glow.addColorStop(1, 'transparent');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, 720, 920);

    for (let i = 0; i < 65; i += 1) {
      const sx = ((i * 193 + 41) % 660) + 30;
      const sy = ((i * 277 + 33) % 850) + 35;
      ctx.fillStyle = `rgba(235, 244, 255, ${0.22 + (i % 5) * 0.12})`;
      ctx.beginPath();
      ctx.arc(sx, sy, i % 4 === 0 ? 1.8 : 1, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.strokeStyle = 'rgba(160, 182, 255, 0.24)';
    ctx.lineWidth = 2;
    ctx.strokeRect(32, 32, 656, 856);

    ctx.fillStyle = '#38e2c7';
    ctx.font = 'bold 18px sans-serif';
    ctx.fillText('DREAM ATLAS · 星轨观测纪念章', 60, 88);

    // 纪念星环图案
    ctx.save();
    ctx.translate(360, 310);
    ctx.strokeStyle = '#f5b971';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.ellipse(0, 0, 118, 42, -0.38, 0, Math.PI * 2);
    ctx.stroke();

    const sphereGrad = ctx.createLinearGradient(-50, -50, 50, 50);
    sphereGrad.addColorStop(0, '#7e94ff');
    sphereGrad.addColorStop(1, '#38e2c7');
    ctx.fillStyle = sphereGrad;
    ctx.beginPath();
    ctx.arc(0, 0, 58, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    ctx.textAlign = 'center';
    ctx.fillStyle = '#eef2ff';
    ctx.font = 'bold 46px sans-serif';
    ctx.fillText(`连续观测 ${displayDays} 天`, 360, 480);

    ctx.fillStyle = '#f5b971';
    ctx.font = 'bold 26px sans-serif';
    ctx.fillText(`「${milestone.title}」星章解锁`, 360, 535);

    ctx.fillStyle = 'rgba(220, 232, 255, 0.84)';
    ctx.font = '19px sans-serif';
    ctx.fillText(milestone.subtitle.slice(0, 26), 360, 610);
    if (milestone.subtitle.length > 26) {
      ctx.fillText(milestone.subtitle.slice(26), 360, 644);
    }

    ctx.fillStyle = 'rgba(165, 180, 208, 0.85)';
    ctx.font = '16px monospace';
    ctx.fillText(`ARCHIVE DREAMS: ${totalDreams}  |  LOCAL-FIRST OBSERVATORY`, 360, 825);

    setPosterUrl(canvas.toDataURL('image/png'));
    onToast(`已生成连续 ${milestone.days} 天星轨纪念海报预览`);
  };

  const downloadPoster = () => {
    if (!posterUrl) return;
    const link = document.createElement('a');
    link.download = `dream-atlas-streak-${milestone.days}d.png`;
    link.href = posterUrl;
    link.click();
    onToast(`已下载连续 ${milestone.days} 天星轨纪念海报 PNG`);
  };

  const copyPosterImage = async () => {
    if (!posterUrl) return;
    try {
      const resp = await fetch(posterUrl);
      const blob = await resp.blob();
      if (navigator.clipboard && typeof ClipboardItem !== 'undefined') {
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
        onToast('海报图片已复制到剪贴板');
      } else {
        onToast('当前环境不支持复制图片，请点击下载 PNG');
      }
    } catch {
      onToast('复制图片失败，请点击下载 PNG');
    }
  };

  return (
    <div className="streak-celebrate-wrap" onClick={onClose}>
      <canvas ref={canvasRef} className="streak-celebrate-canvas" />
      <div
        className={`streak-celebrate-card ${posterUrl ? 'poster-mode' : ''}`}
        onClick={e => e.stopPropagation()}
      >
        <button
          type="button"
          className="btn btn-ghost btn-sm streak-celebrate-close"
          onClick={onClose}
          aria-label="关闭星章弹框"
        >
          ✕
        </button>

        {posterUrl ? (
          <>
            <div className="streak-celebrate-kicker">
              🎨 星轨纪念海报预览 · {milestone.days}天「{milestone.title}」
            </div>
            <img
              src={posterUrl}
              alt={`连续 ${milestone.days} 天星轨纪念海报预览`}
              className="streak-poster-preview"
            />
            <div className="streak-celebrate-actions" style={{ flexWrap: 'wrap' }}>
              <button type="button" className="btn btn-sm" onClick={() => setPosterUrl(null)}>
                ← 返回星章
              </button>
              <button type="button" className="btn btn-sm" onClick={() => void copyPosterImage()}>
                📋 复制图片
              </button>
              <button type="button" className="btn btn-primary btn-sm" onClick={downloadPoster}>
                ⬇ 下载 PNG 海报
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="streak-celebrate-halo">
              <StreakBadgeIcon kind={milestone.iconKind} size={54} />
            </div>
            <div className="streak-celebrate-kicker">
              STARLIGHT MILESTONE · 连续 {displayDays} 天达成
            </div>
            <h3 className="streak-celebrate-title">解锁星章「{milestone.title}」</h3>
            <p className="streak-celebrate-sub">{milestone.subtitle}</p>
            <div className="streak-celebrate-actions">
              <button type="button" className="btn btn-sm" onClick={generatePosterPreview}>
                🎨 生成星轨纪念海报
              </button>
              <button type="button" className="btn btn-primary btn-sm" onClick={onClose}>
                ✨ 收下星章
              </button>
            </div>
          </>
        )}

        <div className="streak-celebrate-hint">点击空白处或按 Esc 关闭</div>
      </div>
    </div>
  );
};
