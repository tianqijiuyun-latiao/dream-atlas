import React, { useEffect, useRef, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import { encodePcm16kWavBase64, mergeFloat32Chunks } from '../../core/wavEncoder';
import { bridge, isTauriRuntime } from '../../services/bridge';
import { RuntimeProgressEvent, SENSORY_LIST, SensoryMap } from '../../types/domain';

interface ZenCaptureOverlayProps {
  open: boolean;
  onClose: () => void;
  onSave: (
    content: string,
    sensory: SensoryMap,
    openWorkbench: boolean,
    audioPath?: string | null
  ) => void;
  onToast: (msg: string) => void;
}

interface SpeechRecLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  start: () => void;
  stop: () => void;
}

export const ZenCaptureOverlay: React.FC<ZenCaptureOverlayProps> = ({
  open,
  onClose,
  onSave,
  onToast
}) => {
  const [seconds, setSeconds] = useState(60);
  const [text, setText] = useState('');
  const [sensory, setSensory] = useState<SensoryMap>({ tactile: 4 });
  const [recording, setRecording] = useState(false);
  const [savedAudioPath, setSavedAudioPath] = useState<string | null>(null);
  const [needsWhisperSetup, setNeedsWhisperSetup] = useState(false);
  const [installingWhisper, setInstallingWhisper] = useState(false);
  const [whisperInstallProgress, setWhisperInstallProgress] = useState<RuntimeProgressEvent | null>(null);
  const [voiceStatus, setVoiceStatus] = useState('支持本地原声录音保存、离线 Whisper 转写或直接盲打');
  const recRef = useRef<SpeechRecLike | null>(null);
  const streamTimerRef = useRef<number | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const pcmChunksRef = useRef<Float32Array[]>([]);

  const cleanupAudioNodes = () => {
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach(t => t.stop());
      mediaStreamRef.current = null;
    }
  };

  useEffect(() => {
    if (!open) return;
    setSeconds(60);
    setText('');
    setSensory({ tactile: 4 });
    setRecording(false);
    setSavedAudioPath(null);
    setNeedsWhisperSetup(false);
    setInstallingWhisper(false);
    setWhisperInstallProgress(null);
    pcmChunksRef.current = [];
    setVoiceStatus('支持本地原声录音保存、离线 Whisper 转写或直接盲打');

    const iv = window.setInterval(() => {
      setSeconds(prev => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => {
      window.clearInterval(iv);
      if (recRef.current) {
        try {
          recRef.current.stop();
        } catch {
          // ignore
        }
        recRef.current = null;
      }
      cleanupAudioNodes();
      if (streamTimerRef.current) window.clearInterval(streamTimerRef.current);
    };
  }, [open]);

  if (!open) return null;

  const simulateVoice = () => {
    const sample =
      '刚醒来趁热说一段……我刚刚在一个全是镜面水池的旧电影院里，水面是温热的，还能闻到爆米花混着海风的味道，旁边那个穿风衣的人叫我别回头。';
    setRecording(true);
    setVoiceStatus('🎧 模拟实时语音转写流中...');
    const prefix = text ? `${text}\n` : '';
    let i = 0;
    if (streamTimerRef.current) window.clearInterval(streamTimerRef.current);
    streamTimerRef.current = window.setInterval(() => {
      i += 3;
      setText(prefix + sample.slice(0, i));
      if (i >= sample.length) {
        if (streamTimerRef.current) window.clearInterval(streamTimerRef.current);
        setRecording(false);
        setVoiceStatus('✓ 语音片段已转写，可直接保存为草稿');
      }
    }, 55);
  };

  const stopAndPersistRecording = async () => {
    if (recRef.current) {
      try {
        recRef.current.stop();
      } catch {
        // ignore
      }
      recRef.current = null;
    }

    const rate = audioCtxRef.current?.sampleRate ?? 48000;
    cleanupAudioNodes();
    setRecording(false);

    const chunks = pcmChunksRef.current;
    pcmChunksRef.current = [];
    if (chunks.length === 0) {
      setVoiceStatus('已停止口述');
      return;
    }

    setVoiceStatus('💾 正在编码保存 16kHz 本地 WAV 录音…');
    const merged = mergeFloat32Chunks(chunks);
    const b64 = encodePcm16kWavBase64(merged, rate);
    const saveRes = await bridge.saveAudioWav(b64);
    if (!saveRes.ok || !saveRes.data) {
      setVoiceStatus(saveRes.error?.message ?? '保存 WAV 录音失败');
      return;
    }

    const relPath = saveRes.data;
    setSavedAudioPath(relPath);
    setVoiceStatus('🎙️ 原声已存本地，正在尝试 Whisper 离线/云端转写…');

    const trRes = await bridge.transcribeAudio(relPath);
    if (trRes.ok && trRes.data?.text) {
      setNeedsWhisperSetup(false);
      setText(prev => (prev.trim() ? `${prev.trim()}\n${trRes.data!.text}` : trRes.data!.text));
      setVoiceStatus(`✓ ${trRes.data.message}`);
    } else {
      if (isTauriRuntime() && trRes.data?.engine === 'none') {
        setNeedsWhisperSetup(true);
      }
      setVoiceStatus(`✓ 原声已保存 (${relPath}) · ${trRes.data?.message ?? '可直接补充文字或稍后在工作台转写'}`);
    }
  };

  const handleInstallWhisperAndTranscribe = async () => {
    if (!isTauriRuntime() || installingWhisper) return;
    const tid = `zen_whisper_${Date.now()}`;
    setInstallingWhisper(true);
    setWhisperInstallProgress({
      taskId: tid,
      component: 'whisper',
      stage: 'downloading',
      message: '准备下载离线语音引擎…',
      downloadedBytes: 0,
      totalBytes: null,
      percent: 0
    });
    let unlisten: (() => void) | undefined;
    try {
      unlisten = await listen<RuntimeProgressEvent>('runtime://progress', ev => {
        if (ev.payload.taskId === tid) {
          setWhisperInstallProgress(ev.payload);
        }
      });
      const res = await bridge.installWhisperRuntime(tid, 'base');
      if (!res.ok) {
        onToast(res.error?.message ?? '安装离线语音引擎失败');
        return;
      }
      setNeedsWhisperSetup(false);
      onToast('离线语音引擎安装成功，正在自动转写刚才的录音…');
      if (savedAudioPath) {
        const trRes = await bridge.transcribeAudio(savedAudioPath);
        if (trRes.ok && trRes.data?.text) {
          setText(prev => (prev.trim() ? `${prev.trim()}\n${trRes.data!.text}` : trRes.data!.text));
          setVoiceStatus(`✓ ${trRes.data.message}`);
        }
      }
    } finally {
      unlisten?.();
      setInstallingWhisper(false);
      setWhisperInstallProgress(null);
    }
  };

  const toggleVoice = async () => {
    if (recording) {
      await stopAndPersistRecording();
      return;
    }

    // 1. 启动原生麦克风 PCM 录音捕获
    let hasMicStream = false;
    if (navigator.mediaDevices?.getUserMedia) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        const ctx = new AudioCtx();
        const source = ctx.createMediaStreamSource(stream);
        const proc = ctx.createScriptProcessor(4096, 1, 1);
        pcmChunksRef.current = [];
        proc.onaudioprocess = ev => {
          const input = ev.inputBuffer.getChannelData(0);
          pcmChunksRef.current.push(new Float32Array(input));
        };
        source.connect(proc);
        proc.connect(ctx.destination);
        mediaStreamRef.current = stream;
        audioCtxRef.current = ctx;
        hasMicStream = true;
      } catch {
        hasMicStream = false;
      }
    }

    // 2. 若系统/浏览器支持 Web Speech API，同步做实时文字预览
    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecLike;
      webkitSpeechRecognition?: new () => SpeechRecLike;
    };
    const SR = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (SR) {
      try {
        const rec = new SR();
        rec.lang = 'zh-CN';
        rec.continuous = true;
        rec.interimResults = true;
        const base = text;
        rec.onresult = ev => {
          let transcript = '';
          for (let i = 0; i < ev.results.length; i += 1) {
            transcript += ev.results[i][0].transcript;
          }
          setText((base ? `${base}\n` : '') + transcript);
        };
        rec.onerror = () => {
          // 保持麦克风 WAV 录音继续工作
        };
        recRef.current = rec;
        rec.start();
      } catch {
        // ignore
      }
    }

    if (hasMicStream || SR) {
      setRecording(true);
      setVoiceStatus(
        hasMicStream
          ? '🎙️ 正在录制清晨原声 WAV（点击停止后自动保存并尝试转写）...'
          : '🎙️ 正在聆听你的清晨梦境碎片...'
      );
      return;
    }

    onToast('未检测到可用麦克风权限，已启动模拟语音演示流');
    simulateVoice();
  };

  return (
    <div className="zen-overlay">
      <div className="zen-orb" />
      <div style={{ fontSize: 13, color: 'var(--accent-teal)', letterSpacing: 1, marginBottom: 6 }}>
        黄金记忆保留窗口 · {seconds}s
      </div>
      <h2 style={{ margin: '0 0 18px', fontWeight: 600, fontSize: 20 }}>
        别急着整理逻辑，趁记忆温热把碎片倒出来
      </h2>
      <div className="zen-box">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <button className="btn btn-zen btn-sm" onClick={() => void toggleVoice()}>
              {recording ? '⏹ 停止并保存音频' : '🎙️ 开始语音口述'}
            </button>
            <button className="btn btn-sm" onClick={simulateVoice}>
              🎧 模拟语音口述流
            </button>
            <div className={`voice-bars ${recording ? 'active' : ''}`}>
              <span className="v-bar" />
              <span className="v-bar" />
              <span className="v-bar" />
              <span className="v-bar" />
            </div>
          </div>
          <span style={{ fontSize: 12, color: '#9aa7bd' }}>{voiceStatus}</span>
        </div>

        {needsWhisperSetup && savedAudioPath && isTauriRuntime() && (
          <div className="rt-progress-box" style={{ marginTop: 0 }}>
            <div className="rt-progress-head">
              <span>
                {installingWhisper
                  ? whisperInstallProgress?.message || '正在安装离线语音引擎…'
                  : '原声已安全保存！检测到尚未安装离线语音引擎（仅约 68MB，装好后自动转出文字）'}
              </span>
              {installingWhisper ? (
                <span>{whisperInstallProgress?.percent ?? 0}%</span>
              ) : (
                <button
                  type="button"
                  className="btn btn-sm btn-teal"
                  onClick={() => void handleInstallWhisperAndTranscribe()}
                >
                  ⬇️ 一键安装并立即转写
                </button>
              )}
            </div>
            {installingWhisper && (
              <div className="rt-progress-track">
                <div
                  className="rt-progress-fill"
                  style={{ width: `${whisperInstallProgress?.percent ?? 0}%` }}
                />
              </div>
            )}
          </div>
        )}

        <textarea
          className="wb-textarea"
          style={{ minHeight: 200, background: 'rgba(15,22,38,0.85)', color: '#eef2ff', fontSize: 15 }}
          value={text}
          onChange={e => setText(e.target.value)}
          placeholder="刚刚梦见了什么画面、触感、气味或说话声……"
        />

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <span style={{ fontSize: 12, color: '#9aa7bd' }}>快速勾选感官：</span>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {SENSORY_LIST.map(s => {
              const active = (sensory[s.key] ?? 0) > 0;
              return (
                <span
                  key={s.key}
                  className={`chip ${active ? 'active' : ''}`}
                  onClick={() =>
                    setSensory(prev => {
                      const next = { ...prev };
                      if (next[s.key]) delete next[s.key];
                      else next[s.key] = 4;
                      return next;
                    })
                  }
                >
                  {s.icon} {s.label}
                </span>
              );
            })}
          </div>
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 6 }}>
          <button className="btn btn-ghost" onClick={onClose}>
            取消退出 (ESC)
          </button>
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              className="btn"
              onClick={() => {
                if (!text.trim() && !savedAudioPath) {
                  onToast('请先录音、说几句或写下片段');
                  return;
                }
                onSave(
                  text.trim() || '清晨语音梦境录音（可在工作台回放并转写）',
                  sensory,
                  false,
                  savedAudioPath
                );
              }}
            >
              存为待整理草稿
            </button>
            <button
              className="btn btn-primary"
              onClick={() => {
                if (!text.trim() && !savedAudioPath) {
                  onToast('请先录音、说几句或写下片段');
                  return;
                }
                onSave(
                  text.trim() || '清晨语音梦境录音（可在工作台回放并转写）',
                  sensory,
                  true,
                  savedAudioPath
                );
              }}
            >
              保存并进入工作台 →
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
