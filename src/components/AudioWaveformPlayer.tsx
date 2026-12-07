import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { bridge, isTauriRuntime } from '../services/bridge';

export interface AudioWaveformPlayerProps {
  audioPath: string;
  title?: string;
}

const WAVEFORM_BAR_COUNT = 64;
const PLAYBACK_RATES = [0.75, 1, 1.25, 1.5] as const;
const MIN_BAR_AMPLITUDE = 0.08;

type LoadStatus = 'loading' | 'ready' | 'error';

/** Format seconds into zero-padded MM:SS for monotonic time display. */
function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) {
    return '00:00';
  }
  const totalSec = Math.floor(seconds);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

/** Decode base64 audio payload (with optional data URL prefix) to an ArrayBuffer. */
function base64ToArrayBuffer(base64: string): ArrayBuffer {
  const normalized = base64.includes(',') ? base64.slice(base64.indexOf(',') + 1) : base64;
  const binary = atob(normalized.trim());
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

/** Sample normalized peak amplitudes across fixed buckets for compact waveform rendering. */
function computeWaveformPeaks(audioBuffer: AudioBuffer, barCount = WAVEFORM_BAR_COUNT): number[] {
  const channelCount = audioBuffer.numberOfChannels;
  const totalSamples = audioBuffer.length;
  if (channelCount === 0 || totalSamples === 0) {
    return Array.from({ length: barCount }, () => MIN_BAR_AMPLITUDE);
  }

  const channels: Float32Array[] = [];
  for (let ch = 0; ch < channelCount; ch += 1) {
    channels.push(audioBuffer.getChannelData(ch));
  }

  const blockSize = Math.max(1, Math.floor(totalSamples / barCount));
  const rawPeaks = new Array<number>(barCount).fill(0);
  let maxPeak = 0;

  for (let bar = 0; bar < barCount; bar += 1) {
    const start = bar * blockSize;
    const end = bar === barCount - 1 ? totalSamples : Math.min(totalSamples, start + blockSize);
    const step = Math.max(1, Math.floor((end - start) / 128));
    let peak = 0;

    for (let i = start; i < end; i += step) {
      for (let ch = 0; ch < channels.length; ch += 1) {
        const abs = Math.abs(channels[ch][i] ?? 0);
        if (abs > peak) peak = abs;
      }
    }

    rawPeaks[bar] = peak;
    if (peak > maxPeak) maxPeak = peak;
  }

  if (maxPeak <= 0.0001) {
    return Array.from({ length: barCount }, () => MIN_BAR_AMPLITUDE);
  }

  return rawPeaks.map(p => Math.max(MIN_BAR_AMPLITUDE, Math.min(1, p / maxPeak)));
}

/** Decode WAV ArrayBuffer into an AudioBuffer via Web Audio API and close context promptly. */
async function decodeWavBuffer(arrayBuf: ArrayBuffer): Promise<AudioBuffer> {
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) {
    throw new Error('当前运行环境不支持 Web Audio 解码');
  }

  const ctx = new AudioCtx();
  try {
    return await ctx.decodeAudioData(arrayBuf.slice(0));
  } finally {
    void ctx.close().catch(() => {});
  }
}

export const AudioWaveformPlayer: React.FC<AudioWaveformPlayerProps> = ({ audioPath, title }) => {
  const [status, setStatus] = useState<LoadStatus>('loading');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [peaks, setPeaks] = useState<number[]>([]);
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [rateIndex, setRateIndex] = useState(1);
  const [reloadTick, setReloadTick] = useState(0);
  const [isSeeking, setIsSeeking] = useState(false);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const waveformRef = useRef<HTMLDivElement | null>(null);

  const playbackRate = PLAYBACK_RATES[rateIndex];
  const progress = useMemo(() => {
    if (duration <= 0) return 0;
    return Math.max(0, Math.min(1, currentTime / duration));
  }, [currentTime, duration]);

  useEffect(() => {
    let cancelled = false;
    let createdUrl: string | null = null;

    setIsPlaying(false);
    setCurrentTime(0);
    setDuration(0);
    setPeaks([]);
    setErrorMessage(null);
    setBlobUrl(null);

    if (!audioPath || !audioPath.startsWith('audio/')) {
      setStatus('error');
      setErrorMessage('无效的音频路径，需以 audio/ 开头');
      return;
    }

    setStatus('loading');

    const loadAudio = async () => {
      try {
        const res = await bridge.readAudioWavBase64(audioPath);
        if (cancelled) return;

        if (!res.ok || !res.data) {
          setStatus('error');
          setErrorMessage(
            !isTauriRuntime()
              ? '浏览器预览模式下暂无本地录音缓存，请在桌面端查看或重新录制'
              : res.error?.message || '音频文件暂不可用，可能已被移动或删除'
          );
          return;
        }

        const arrayBuf = base64ToArrayBuffer(res.data);
        const wavBlob = new Blob([arrayBuf], { type: 'audio/wav' });
        createdUrl = URL.createObjectURL(wavBlob);

        const decoded = await decodeWavBuffer(arrayBuf);
        if (cancelled) {
          URL.revokeObjectURL(createdUrl);
          createdUrl = null;
          return;
        }

        setPeaks(computeWaveformPeaks(decoded, WAVEFORM_BAR_COUNT));
        setDuration(Number.isFinite(decoded.duration) ? decoded.duration : 0);
        setBlobUrl(createdUrl);
        setStatus('ready');
      } catch (err) {
        if (createdUrl) {
          URL.revokeObjectURL(createdUrl);
          createdUrl = null;
        }
        if (cancelled) return;
        setStatus('error');
        setErrorMessage(err instanceof Error ? err.message : '音频解码失败，请重试');
      }
    };

    void loadAudio();

    return () => {
      cancelled = true;
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current.removeAttribute('src');
        audioRef.current.load();
      }
      if (createdUrl) {
        URL.revokeObjectURL(createdUrl);
      }
    };
  }, [audioPath, reloadTick]);

  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.playbackRate = playbackRate;
    }
  }, [playbackRate, blobUrl]);

  const togglePlay = useCallback(() => {
    const audio = audioRef.current;
    if (!audio || status !== 'ready' || !blobUrl) return;

    if (audio.paused) {
      if (duration > 0 && audio.currentTime >= duration) {
        audio.currentTime = 0;
        setCurrentTime(0);
      }
      void audio.play().catch(() => {
        setIsPlaying(false);
      });
      return;
    }

    audio.pause();
  }, [blobUrl, duration, status]);

  const cycleRate = useCallback(() => {
    setRateIndex(prev => (prev + 1) % PLAYBACK_RATES.length);
  }, []);

  const seekByClientX = useCallback(
    (clientX: number) => {
      const container = waveformRef.current;
      const audio = audioRef.current;
      if (!container || !audio || status !== 'ready') return;

      const rect = container.getBoundingClientRect();
      if (rect.width <= 0) return;

      const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      const effectiveDuration = duration > 0 ? duration : audio.duration || 0;
      if (effectiveDuration <= 0) return;

      const nextTime = ratio * effectiveDuration;
      audio.currentTime = nextTime;
      setCurrentTime(nextTime);
    },
    [duration, status]
  );

  const handlePointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (status !== 'ready') return;
      e.currentTarget.setPointerCapture(e.pointerId);
      setIsSeeking(true);
      seekByClientX(e.clientX);
    },
    [seekByClientX, status]
  );

  const handlePointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!isSeeking) return;
      seekByClientX(e.clientX);
    },
    [isSeeking, seekByClientX]
  );

  const handlePointerUp = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    setIsSeeking(false);
  }, []);

  const handleKeySeek = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      const audio = audioRef.current;
      if (!audio || status !== 'ready') return;
      const effectiveDuration = duration > 0 ? duration : audio.duration || 0;
      if (effectiveDuration <= 0) return;

      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        e.preventDefault();
        const delta = e.key === 'ArrowRight' ? 5 : -5;
        const nextTime = Math.max(0, Math.min(effectiveDuration, audio.currentTime + delta));
        audio.currentTime = nextTime;
        setCurrentTime(nextTime);
      } else if (e.key === ' ') {
        e.preventDefault();
        togglePlay();
      }
    },
    [duration, status, togglePlay]
  );

  return (
    <div
      className="sec-card"
      style={{
        background: 'var(--bg-panel)',
        borderColor: 'var(--border-subtle)',
        display: 'flex',
        flexDirection: 'column',
        gap: 10
      }}
    >
      <audio
        ref={audioRef}
        src={blobUrl ?? undefined}
        preload="metadata"
        style={{ display: 'none' }}
        onLoadedMetadata={e => {
          const metaDuration = e.currentTarget.duration;
          if (Number.isFinite(metaDuration) && metaDuration > 0) {
            setDuration(metaDuration);
          }
          e.currentTarget.playbackRate = playbackRate;
        }}
        onTimeUpdate={e => {
          setCurrentTime(e.currentTarget.currentTime);
        }}
        onPlay={() => setIsPlaying(true)}
        onPause={() => setIsPlaying(false)}
        onEnded={() => {
          setIsPlaying(false);
          setCurrentTime(duration);
        }}
        onError={() => {
          setIsPlaying(false);
          setStatus('error');
          setErrorMessage('音频播放失败，请重试');
        }}
      />

      <div className="sec-card-title" style={{ marginBottom: 0 }}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
          <span
            aria-hidden="true"
            style={{
              width: 7,
              height: 7,
              borderRadius: '50%',
              flexShrink: 0,
              background:
                status === 'error'
                  ? 'var(--danger)'
                  : isPlaying
                    ? 'var(--accent-teal)'
                    : 'var(--accent-primary)'
            }}
          />
          <span
            style={{
              color: 'var(--text-primary)',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap'
            }}
          >
            {title || '梦境语音录音'}
          </span>
        </span>

        <span
          className="mini-tag"
          style={{
            fontFamily: 'var(--font-mono)',
            fontSize: 10.5,
            flexShrink: 0
          }}
        >
          WAV
        </span>
      </div>

      {status === 'loading' && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            padding: '8px 2px'
          }}
        >
          <div
            style={{
              flex: 1,
              height: 32,
              display: 'flex',
              alignItems: 'center',
              gap: 2
            }}
            aria-label="正在加载音频波形"
          >
            {Array.from({ length: 32 }).map((_, idx) => (
              <span
                key={idx}
                style={{
                  flex: 1,
                  height: `${24 + ((idx * 17) % 55)}%`,
                  borderRadius: 99,
                  background: 'var(--border-subtle)',
                  opacity: 0.7
                }}
              />
            ))}
          </div>
          <span className="muted" style={{ fontSize: 12, flexShrink: 0 }}>
            解析波形中…
          </span>
        </div>
      )}

      {status === 'error' && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
            padding: '8px 10px',
            borderRadius: 'var(--radius-sm)',
            background: 'var(--bg-surface-solid)',
            border: '1px solid var(--border-subtle)'
          }}
        >
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 12, color: 'var(--danger)', fontWeight: 500 }}>
              {errorMessage || '音频暂不可用'}
            </div>
            {!isTauriRuntime() && (
              <div className="muted" style={{ fontSize: 11, marginTop: 2 }}>
                当前处于浏览器预览模式（{audioPath || '未指定路径'}）
              </div>
            )}
          </div>
          <button
            type="button"
            className="btn btn-sm btn-teal"
            onClick={() => setReloadTick(t => t + 1)}
            style={{ flexShrink: 0 }}
          >
            重试
          </button>
        </div>
      )}

      {status === 'ready' && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 10
          }}
        >
          <button
            type="button"
            className={`btn btn-sm ${isPlaying ? 'btn-teal' : 'btn-primary'}`}
            onClick={togglePlay}
            aria-label={isPlaying ? '暂停' : '播放'}
            title={isPlaying ? '暂停' : '播放'}
            style={{
              width: 32,
              height: 32,
              padding: 0,
              borderRadius: '50%',
              flexShrink: 0
            }}
          >
            {isPlaying ? (
              <svg width="12" height="12" viewBox="0 0 12 12" fill="currentColor" aria-hidden="true">
                <rect x="2" y="1.5" width="3" height="9" rx="0.8" />
                <rect x="7" y="1.5" width="3" height="9" rx="0.8" />
              </svg>
            ) : (
              <svg
                width="12"
                height="12"
                viewBox="0 0 12 12"
                fill="currentColor"
                aria-hidden="true"
                style={{ marginLeft: 1 }}
              >
                <path d="M2.5 1.8a.6.6 0 0 1 .9-.52l7 4.2a.6.6 0 0 1 0 1.04l-7 4.2a.6.6 0 0 1-.9-.52V1.8z" />
              </svg>
            )}
          </button>

          <div
            ref={waveformRef}
            role="slider"
            tabIndex={0}
            aria-label="音频进度条"
            aria-valuemin={0}
            aria-valuemax={Math.round(duration)}
            aria-valuenow={Math.round(currentTime)}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            onKeyDown={handleKeySeek}
            style={{
              flex: 1,
              height: 36,
              display: 'flex',
              alignItems: 'center',
              gap: 2,
              cursor: 'pointer',
              userSelect: 'none',
              touchAction: 'none',
              padding: '2px 0'
            }}
          >
            {peaks.map((peak, idx) => {
              const barStart = idx / peaks.length;
              const barEnd = (idx + 1) / peaks.length;
              const isPlayed = progress >= barEnd;
              const isActive = !isPlayed && progress > barStart;
              const barFillPct = isActive
                ? Math.round(((progress - barStart) / (barEnd - barStart)) * 100)
                : 0;

              return (
                <span
                  key={idx}
                  style={{
                    flex: 1,
                    height: `${Math.round(peak * 100)}%`,
                    minHeight: 3,
                    borderRadius: 99,
                    background: isPlayed
                      ? 'var(--accent-teal)'
                      : isActive
                        ? `linear-gradient(90deg, var(--accent-teal) ${barFillPct}%, var(--border-strong) ${barFillPct}%)`
                        : 'var(--border-strong)',
                    transition: isSeeking ? 'none' : 'background 0.12s ease'
                  }}
                />
              );
            })}
          </div>

          <span
            style={{
              fontFamily: 'var(--font-mono)',
              fontSize: 11.5,
              color: 'var(--text-secondary)',
              whiteSpace: 'nowrap',
              flexShrink: 0
            }}
          >
            {formatTime(currentTime)} / {formatTime(duration)}
          </span>

          <button
            type="button"
            className="btn btn-sm btn-ghost"
            onClick={cycleRate}
            title="切换倍速"
            aria-label={`播放倍速 ${playbackRate}x`}
            style={{
              fontFamily: 'var(--font-mono)',
              fontSize: 11.5,
              padding: '3px 7px',
              borderColor: 'var(--border-subtle)',
              flexShrink: 0
            }}
          >
            {playbackRate}x
          </button>
        </div>
      )}
    </div>
  );
};

export default AudioWaveformPlayer;
