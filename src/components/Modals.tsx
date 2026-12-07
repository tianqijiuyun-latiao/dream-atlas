import React, { useEffect, useMemo, useRef, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import { open as openDialog, save as saveDialog } from '@tauri-apps/plugin-dialog';
import { getDreamAura } from '../core/aura';
import { desensitizeWithDiff } from '../core/desensitize';
import { findDuplicateDream, suggestUniqueDreamTitle } from '../core/dreamTitle';
import { getActiveSensoryKeys, splitBatchPaste } from '../core/importParser';
import { getLocalIsoDate } from '../core/streak';
import { encodePcm16kWavBase64, mergeFloat32Chunks } from '../core/wavEncoder';
import { bridge, isTauriRuntime } from '../services/bridge';
import { ProviderManager } from './ProviderManager';
import { RuntimeManager } from './RuntimeManager';
import {
  DREAM_TYPES,
  DateType,
  DesensitizeRuleDto,
  DreamRecordDto,
  DreamStatus,
  DreamType,
  EntityDto,
  RuntimeProgressEvent,
  SENSORY_LIST,
  SensoryMap,
  ThemeId,
  UpdateChannel,
  UpdateCheckResultDto,
  UpdateConfigDto,
  VaultStatusDto,
  getDreamDisplayTitle,
  getSensoryMeta
} from '../types/domain';

/* ==================== 1. 全屏暗光 60s 语音速记浮层 ==================== */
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

/* ==================== 2. 极速记梦弹窗 ==================== */
interface QuickDraftModalProps {
  open: boolean;
  presetDate?: string;
  forceFuzzy?: boolean;
  existingDreams?: DreamRecordDto[];
  onClose: () => void;
  onSave: (input: {
    title: string;
    content: string;
    dateType: DateType;
    dreamDate: string;
    fuzzyEra: string;
    dreamType: DreamType;
    lucidityScore: 1 | 2 | 3 | 4 | 5;
    sensory: SensoryMap;
    status: DreamStatus;
    openWorkbench: boolean;
  }) => void;
  onToast: (msg: string) => void;
}

export const QuickDraftModal: React.FC<QuickDraftModalProps> = ({
  open,
  presetDate,
  forceFuzzy = false,
  existingDreams = [],
  onClose,
  onSave,
  onToast
}) => {
  const todayIso = getLocalIsoDate();
  const [dateType, setDateType] = useState<DateType>('exact');
  const [dreamDate, setDreamDate] = useState(() => getLocalIsoDate());
  const [fuzzyEra, setFuzzyEra] = useState('');
  const [title, setTitle] = useState('');
  const [dreamType, setDreamType] = useState<DreamType>('vivid');
  const [lucidity, setLucidity] = useState<1 | 2 | 3 | 4 | 5>(3);
  const [sensory, setSensory] = useState<SensoryMap>({ tactile: 4 });
  const [content, setContent] = useState('');

  useEffect(() => {
    if (!open) return;
    const today = getLocalIsoDate();
    setDateType(forceFuzzy ? 'fuzzy' : 'exact');
    setDreamDate(presetDate && presetDate <= today ? presetDate : today);
    setFuzzyEra('');
    setTitle('');
    setDreamType('vivid');
    setLucidity(3);
    setSensory({ tactile: 4 });
    setContent('');
  }, [open, presetDate, forceFuzzy]);

  const duplicateDream = useMemo(
    () => findDuplicateDream(title, existingDreams),
    [title, existingDreams]
  );
  const suggestedTitle = useMemo(
    () => (duplicateDream ? suggestUniqueDreamTitle(title, existingDreams) : ''),
    [duplicateDream, title, existingDreams]
  );

  if (!open) return null;

  const submit = (status: DreamStatus, openWorkbench: boolean) => {
    if (dateType === 'exact' && dreamDate > todayIso) {
      onToast('该日期尚未到来，不能提前记录梦境');
      return;
    }
    if (duplicateDream) {
      onToast(`已存在同名梦境《${duplicateDream.title}》，请换个标题或点一键编号`);
      return;
    }
    if (!content.trim() && !title.trim() && !openWorkbench) {
      onToast('请至少写几句梦境内容或标题');
      return;
    }
    onSave({
      title: title.trim(),
      content: content.trim(),
      dateType,
      dreamDate,
      fuzzyEra: fuzzyEra.trim() || '时间不详',
      dreamType,
      lucidityScore: lucidity,
      sensory,
      status,
      openWorkbench
    });
  };

  return (
    <div
      className="modal-backdrop"
      onMouseDown={e => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal">
        <div className="modal-header">
          <div className="modal-title">✨ 极速记新梦（先捕获，晚点再整理）</div>
          <button className="btn btn-ghost btn-sm" onClick={onClose}>
            ✕
          </button>
        </div>
        <div className="modal-body">
          <div className="meta-line">
            <span className="meta-label">时间类型</span>
            <div className="segmented">
              <button className={dateType === 'exact' ? 'active' : ''} onClick={() => setDateType('exact')}>
                精确日期
              </button>
              <button className={dateType === 'fuzzy' ? 'active' : ''} onClick={() => setDateType('fuzzy')}>
                模糊老梦 / 童年记忆
              </button>
            </div>
            {dateType === 'exact' ? (
              <input type="date" className="input" max={todayIso} value={dreamDate} onChange={e => setDreamDate(e.target.value)} />
            ) : (
              <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                <select className="input" value="" onChange={e => e.target.value && setFuzzyEra(e.target.value)}>
                  <option value="">选择常用时期...</option>
                  <option value="童年时期 · 约2010年代初">童年时期</option>
                  <option value="中学时代 · 具体年份不详">中学时代</option>
                  <option value="几年前的某个夏天">几年前的夏天</option>
                  <option value="时间不详 · 反复出现">时间不详 · 反复出现</option>
                </select>
                <input
                  type="text"
                  className="input"
                  placeholder="或手填如：约2016年夏"
                  style={{ width: 170 }}
                  value={fuzzyEra}
                  onChange={e => setFuzzyEra(e.target.value)}
                />
              </div>
            )}
          </div>

          <div className="meta-line">
            <span className="meta-label">标题 (可选)</span>
            <input
              type="text"
              className="input"
              placeholder="不填则作为草稿自动截取首句展示..."
              style={{
                flex: 1,
                borderColor: duplicateDream ? 'var(--danger)' : undefined
              }}
              value={title}
              onChange={e => setTitle(e.target.value)}
            />
          </div>
          {duplicateDream && (
            <div className="wb-title-dup-banner" style={{ marginTop: -4, marginBottom: 4 }}>
              <span>
                ⚠ 已存在同名梦境《{duplicateDream.title}》（
                {duplicateDream.dreamDate || duplicateDream.fuzzyEra || '旧梦'}）
              </span>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setTitle(suggestedTitle)}
              >
                改为「{suggestedTitle}」
              </button>
            </div>
          )}

          <div className="meta-line">
            <span className="meta-label">性质与清醒</span>
            <select
              className="input"
              value={dreamType}
              onChange={e => setDreamType(e.target.value as DreamType)}
            >
              <option value="vivid">高拟真梦</option>
              <option value="lucid">清醒梦</option>
              <option value="recurring">连续梦</option>
              <option value="nightmare">噩梦</option>
              <option value="normal">普通梦</option>
            </select>
            <span style={{ fontSize: 12, color: 'var(--text-muted)', marginLeft: 6 }}>清醒度(自由意志):</span>
            <div style={{ display: 'inline-flex', gap: 5, cursor: 'pointer' }}>
              {([1, 2, 3, 4, 5] as const).map(lv => (
                <span
                  key={lv}
                  className={`l-dot ${lv <= lucidity ? 'on' : ''}`}
                  style={{ width: 12, height: 12 }}
                  onClick={() => setLucidity(lv)}
                />
              ))}
            </div>
          </div>

          <div className="meta-line">
            <span className="meta-label">感官体验</span>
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

          <textarea
            className="wb-textarea"
            style={{ minHeight: 150 }}
            placeholder="刚醒来想到哪写到哪…… 支持使用 [[地点]] 或 @人物 直接建立双链"
            value={content}
            onChange={e => setContent(e.target.value)}
          />
        </div>
        <div className="modal-footer">
          <button className="btn btn-ghost btn-sm" onClick={() => submit('draft', true)}>
            ↗ 切换到完整三栏工作台新建
          </button>
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="btn" onClick={() => submit('draft', false)}>
              存为待整理草稿
            </button>
            <button className="btn btn-primary" onClick={() => submit('organized', false)}>
              保存并整理
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

/* ==================== 3. 手机速记导入桥接弹窗 ==================== */
interface ImportModalProps {
  open: boolean;
  watchDir: string | null;
  watching: boolean;
  onClose: () => void;
  onBatchPaste: (rawText: string) => void;
  onImportDraft: (content: string, sourceLabel: string) => void;
  onImportNativeFiles: (paths: string[]) => void;
  onSetWatchDir: (dir: string | null) => void;
  onScanInboxNow: () => void;
  onToast: (msg: string) => void;
}

export const ImportModal: React.FC<ImportModalProps> = ({
  open,
  watchDir,
  watching,
  onClose,
  onBatchPaste,
  onImportDraft,
  onImportNativeFiles,
  onSetWatchDir,
  onScanInboxNow,
  onToast
}) => {
  const [tab, setTab] = useState<'paste' | 'file' | 'watch'>('paste');
  const [pasteText, setPasteText] = useState(
    '凌晨5点醒来记一笔：我又回到那个没有墙的学校走廊，地板是温热的，手里拿着一块咸味的冰块。\n---\n昨天半夜的碎片：@陌生白衣人 说“电梯只能往左开”，醒来心脏跳得特别快，有真实的失重感。'
  );
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  if (!open) return null;

  const segments = splitBatchPaste(pasteText);

  const pickNativeFiles = async () => {
    if (!isTauriRuntime()) {
      fileInputRef.current?.click();
      return;
    }
    const selected = await openDialog({
      multiple: true,
      title: '选择手机梦境笔记或语音文件',
      filters: [{ name: '梦境文件', extensions: ['txt', 'md', 'm4a', 'mp3', 'wav'] }]
    });
    if (!selected) return;
    const paths = Array.isArray(selected) ? selected : [selected];
    if (paths.length > 0) {
      onImportNativeFiles(paths);
    }
  };

  const pickWatchFolder = async () => {
    if (!isTauriRuntime()) {
      onToast('真实目录监听仅在桌面客户端可用');
      return;
    }
    const selected = await openDialog({
      directory: true,
      multiple: false,
      title: '选择手机同步收件箱目录（如 OneDrive / iCloud / 坚果云同步目录）'
    });
    if (typeof selected === 'string' && selected) {
      onSetWatchDir(selected);
    }
  };

  return (
    <div
      className="modal-backdrop"
      onMouseDown={e => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal wide">
        <div className="modal-header">
          <div className="modal-title">📥 导入手机晨间速记（Mobile-to-Desktop 桥接）</div>
          <button className="btn btn-ghost btn-sm" onClick={onClose}>
            ✕
          </button>
        </div>
        <div className="modal-body">
          <div className="segmented" style={{ alignSelf: 'flex-start' }}>
            <button className={tab === 'paste' ? 'active' : ''} onClick={() => setTab('paste')}>
              1. 批量文本粘贴 (微信/备忘录)
            </button>
            <button className={tab === 'file' ? 'active' : ''} onClick={() => setTab('file')}>
              2. 语音 / Markdown 文件导入
            </button>
            <button className={tab === 'watch' ? 'active' : ''} onClick={() => setTab('watch')}>
              3. 同步目录实时收件箱
            </button>
          </div>

          {tab === 'paste' && (
            <div>
              <p style={{ fontSize: 12.5, color: 'var(--text-secondary)', margin: '4px 0 8px' }}>
                把手机微信「文件传输助手」或系统备忘录里记的多段碎片粘贴进来，用 <code>---</code> 分隔，系统将自动批量生成
                <b>「待整理草稿」</b>（支持 SHA-256 幂等防重）：
              </p>
              <textarea
                className="wb-textarea"
                style={{ minHeight: 150 }}
                value={pasteText}
                onChange={e => setPasteText(e.target.value)}
              />
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 8 }}>
                <span style={{ fontSize: 12, color: 'var(--accent-teal)' }}>
                  已识别 {segments.length} 条独立梦境碎片
                </span>
                <button
                  className="btn btn-primary btn-sm"
                  onClick={() => {
                    if (segments.length === 0) {
                      onToast('未检测到有效文本');
                      return;
                    }
                    onBatchPaste(pasteText);
                  }}
                >
                  一键导入为待整理草稿
                </button>
              </div>
            </div>
          )}

          {tab === 'file' && (
            <div>
              <div className="dropzone" onClick={() => void pickNativeFiles()}>
                <div style={{ fontSize: 26, marginBottom: 6 }}>🎙️ / 📄</div>
                <div style={{ fontWeight: 600, marginBottom: 4 }}>
                  点击选择手机录音 (.m4a/.mp3/.wav) 或文本 (.txt/.md)
                </div>
                <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                  自动计算 SHA-256 写入 sync_inbox_logs 幂等防重，同一文件不会重复导入
                </div>
                <input
                  ref={fileInputRef}
                  type="file"
                  style={{ display: 'none' }}
                  multiple
                  accept=".txt,.md,.m4a,.mp3,.wav"
                  onChange={e => {
                    const files = e.target.files;
                    if (!files?.length) return;
                    Array.from(files).forEach(f => {
                      if (/\.(m4a|mp3|wav)$/i.test(f.name)) {
                        onImportDraft(
                          `[语音附件: ${f.name}] 刚睁眼录下的梦：房间天花板变成了透明鱼缸，能听到水声。`,
                          '手机语音导入'
                        );
                      } else {
                        const reader = new FileReader();
                        reader.onload = ev => {
                          onImportDraft(String(ev.target?.result ?? ''), `文件导入 (${f.name})`);
                        };
                        reader.readAsText(f);
                      }
                    });
                    onClose();
                  }}
                />
              </div>
              <div style={{ marginTop: 10, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>快速体验导入一条示例片段：</span>
                <button
                  className="btn btn-sm"
                  onClick={() => {
                    onImportDraft(
                      '[语音附件: 20261203_0645.m4a] 刚醒来录一段：在一条发着蓝光的地下河边捡到一块温热的石头，好像以前梦里见过。',
                      '手机语音导入'
                    );
                    onClose();
                  }}
                >
                  🎧 导入示例语音文本草稿
                </button>
              </div>
            </div>
          )}

          {tab === 'watch' && (
            <div className="sec-card">
              <div className="sec-card-title">
                <span>📁 本地同步收件箱实时监听（notify 原生守护）</span>
                <span
                  className="mini-tag"
                  style={{
                    background: watching ? 'var(--accent-teal-soft)' : 'rgba(140,160,210,0.12)',
                    color: watching ? 'var(--accent-teal)' : 'var(--text-muted)'
                  }}
                >
                  {watching ? '● 实时监听中' : '未开启'}
                </span>
              </div>
              <div style={{ fontFamily: 'var(--font-mono)', fontSize: 12, color: 'var(--text-secondary)', marginBottom: 8 }}>
                当前监听目录：{watchDir || '尚未绑定目录'}
              </div>
              <p style={{ fontSize: 12.5, color: 'var(--text-secondary)', margin: '0 0 12px' }}>
                配合手机 iCloud / OneDrive / 坚果云快捷指令，把语音转文字保存为 <code>.md</code> 或 <code>.txt</code> 到此目录，Rust 后台监听服务会自动按 SHA-256 去重并静默收入草稿箱。
              </p>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button className="btn btn-primary btn-sm" onClick={() => void pickWatchFolder()}>
                  📂 选择同步目录
                </button>
                {watchDir && (
                  <>
                    <button className="btn btn-teal btn-sm" onClick={onScanInboxNow}>
                      🔄 立即扫描新文件
                    </button>
                    <button className="btn btn-ghost btn-sm" onClick={() => onSetWatchDir(null)}>
                      停止监听
                    </button>
                  </>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

/* ==================== 4. Ctrl+K 全局搜索 (SQLite FTS5 + jieba-rs) ==================== */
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

  useEffect(() => {
    if (!open) return;
    let active = true;
    const timer = window.setTimeout(async () => {
      if (isTauriRuntime()) {
        const res = await bridge.searchDreams(query, {
          theme: 'starlight',
          aiMode: 'offline',
          heroCollapsed: false,
          celebrationEnabled: true,
          dreams,
          entities,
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
          dreams
            .filter(d => !q || `${d.title} ${d.rawContent} ${d.fuzzyEra}`.toLowerCase().includes(q))
            .slice(0, 6)
        );
        setMatchedEnts(
          entities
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
  }, [open, query, dreams, entities]);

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

/* ==================== 5. 隐私脱敏预览与发布 ==================== */
interface PublishModalProps {
  dream: DreamRecordDto | null;
  rules: DesensitizeRuleDto[];
  onClose: () => void;
  onConfirm: (dreamId: string) => void;
}

export const PublishModal: React.FC<PublishModalProps> = ({ dream, rules, onClose, onConfirm }) => {
  if (!dream) return null;
  const titleRes = desensitizeWithDiff(getDreamDisplayTitle(dream).text, rules);
  const bodyRes = desensitizeWithDiff(dream.rawContent, rules);

  return (
    <div
      className="modal-backdrop"
      onMouseDown={e => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal wide">
        <div className="modal-header">
          <div className="modal-title">🛡️ 隐私脱敏预览（确认后才允许离开本地）</div>
          <button className="btn btn-ghost btn-sm" onClick={onClose}>
            ✕
          </button>
        </div>
        <div className="modal-body">
          <div className="sec-card">
            <div className="sec-card-title">
              <span>📋 发布配置</span>
              <span className="mini-tag">匿名马甲：潜航员_07</span>
            </div>
            <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
              原始标题与正文不会直接上传；下方展示经「全局脱敏词典」过滤后的公开副本效果：
            </div>
          </div>
          <div className="sec-card">
            <div style={{ fontWeight: 600, marginBottom: 6 }}>
              {titleRes.segments.map((s, i) =>
                s.replaced ? (
                  <span key={i} className="diff-highlight" title={`原词: ${s.originalText}`}>
                    {s.text}
                  </span>
                ) : (
                  <React.Fragment key={i}>{s.text}</React.Fragment>
                )
              )}
            </div>
            <div style={{ fontSize: 13, lineHeight: 1.7, color: 'var(--text-secondary)', whiteSpace: 'pre-wrap' }}>
              {bodyRes.segments.map((s, i) =>
                s.replaced ? (
                  <span key={i} className="diff-highlight" title={`原词: ${s.originalText}`}>
                    {s.text}
                  </span>
                ) : (
                  <React.Fragment key={i}>{s.text}</React.Fragment>
                )
              )}
            </div>
          </div>
        </div>
        <div className="modal-footer">
          <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
            高亮绿色部分已按「全局脱敏词典」自动替换（共命中 {titleRes.matchCount + bodyRes.matchCount} 处）
          </span>
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="btn" onClick={onClose}>
              取消
            </button>
            <button className="btn btn-teal" onClick={() => onConfirm(dream.id)}>
              ✓ 确认脱敏并发布到梦友广场
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

/* ==================== 6. Canvas 氛围海报预览与 PNG 导出 ==================== */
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
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (!dream || !canvasRef.current) return;
    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const W = canvas.width;
    const H = canvas.height;
    const aura = getDreamAura(dream);

    const grad = ctx.createLinearGradient(0, 0, W, H);
    grad.addColorStop(0, aura.stops[0]);
    grad.addColorStop(0.55, aura.stops[1]);
    grad.addColorStop(1, '#070b14');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);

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
  }, [dream, rules, useDesensitize]);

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

/* ==================== 7. 设置、AI 模式、密钥链、安全锁与脱敏词典 ==================== */
interface SettingsModalProps {
  open: boolean;
  theme: ThemeId;
  celebrationEnabled: boolean;
  status: VaultStatusDto | null;
  rules: DesensitizeRuleDto[];
  updateConfig: UpdateConfigDto | null;
  updateCheck: UpdateCheckResultDto | null;
  updateChecking: boolean;
  onClose: () => void;
  onChangeTheme: (t: ThemeId) => void;
  onChangeCelebrationEnabled: (enabled: boolean) => void;
  onBackupSnapshot: () => void;
  onSetPinLock: (pin: string | null) => void;
  onSetWatchDir: (dir: string | null) => void;
  onScanInboxNow: () => void;
  onAddRule: (findText: string, replaceText: string) => void;
  onRemoveRule: (id: string) => void;
  onResetDemo: () => void;
  onSaveUpdateConfig: (channel: UpdateChannel, autoCheck: boolean) => void;
  onCheckUpdate: (channel?: UpdateChannel) => void;
  onOpenUpdateModal: () => void;
  onToast?: (msg: string) => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  theme,
  celebrationEnabled,
  status,
  rules,
  updateConfig,
  updateCheck,
  updateChecking,
  onClose,
  onChangeTheme,
  onChangeCelebrationEnabled,
  onBackupSnapshot,
  onSetPinLock,
  onSetWatchDir,
  onScanInboxNow,
  onAddRule,
  onRemoveRule,
  onResetDemo,
  onSaveUpdateConfig,
  onCheckUpdate,
  onOpenUpdateModal,
  onToast = () => {}
}) => {
  const [findText, setFindText] = useState('');
  const [replaceText, setReplaceText] = useState('');
  const [pinInput, setPinInput] = useState('');

  if (!open) return null;

  const pickWatchFolder = async () => {
    if (!isTauriRuntime()) return;
    const selected = await openDialog({
      directory: true,
      multiple: false,
      title: '选择同步收件箱目录'
    });
    if (typeof selected === 'string' && selected) {
      onSetWatchDir(selected);
    }
  };

  return (
    <div
      className="modal-backdrop"
      onMouseDown={e => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal wide">
        <div className="modal-header">
          <div className="modal-title">⚙ 系统设置、AI 引擎、本地存储安全与脱敏词典</div>
          <button className="btn btn-ghost btn-sm" onClick={onClose}>
            ✕
          </button>
        </div>
        <div className="modal-body">
          <div className="sec-card">
            <div className="sec-card-title">
              <span>🎨 界面主题皮肤</span>
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button className={`btn ${theme === 'starlight' ? 'btn-primary' : ''}`} onClick={() => onChangeTheme('starlight')}>
                🌌 星夜天文台 (默认)
              </button>
              <button className={`btn ${theme === 'dreamcore' ? 'btn-primary' : ''}`} onClick={() => onChangeTheme('dreamcore')}>
                🔮 梦核暮紫
              </button>
              <button className={`btn ${theme === 'morning' ? 'btn-primary' : ''}`} onClick={() => onChangeTheme('morning')}>
                ☀️ 晨雾纸张 (浅色)
              </button>
            </div>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 10, fontSize: 12.5, cursor: 'pointer', color: 'var(--text-secondary)' }}>
              <input
                type="checkbox"
                checked={celebrationEnabled}
                onChange={e => onChangeCelebrationEnabled(e.target.checked)}
              />
              <span>🎉 开启星轨连续观测里程碑庆祝动效（关闭后仍保留徽章与连签统计）</span>
            </label>
          </div>

          <ProviderManager />

          <RuntimeManager onToast={onToast} />

          <div className="sec-card">
            <div className="sec-card-title">
              <span>🔄 软件更新与发布通道</span>
              <span className="mini-tag entity">
                当前 {(updateConfig?.channel ?? 'dev') === 'dev' ? 'Dev 测试版' : 'Stable 稳定版'}
              </span>
            </div>

            <div className="update-channel-grid">
              <button
                type="button"
                className={`update-channel-card ${(updateConfig?.channel ?? 'dev') === 'dev' ? 'active' : ''}`}
                onClick={() => onSaveUpdateConfig('dev', updateConfig?.autoCheck ?? true)}
              >
                <div style={{ fontWeight: 700, fontSize: 13 }}>🧪 Dev 测试版（默认）</div>
                <div className="muted" style={{ fontSize: 11.5, marginTop: 4, lineHeight: 1.5 }}>
                  跟随 GitHub <code>dev</code> 分支每次合并自动构建的 Rolling Pre-release，第一时间体验新功能。
                </div>
              </button>

              <button
                type="button"
                className={`update-channel-card ${updateConfig?.channel === 'stable' ? 'active' : ''}`}
                onClick={() => onSaveUpdateConfig('stable', updateConfig?.autoCheck ?? true)}
              >
                <div style={{ fontWeight: 700, fontSize: 13 }}>🛡️ Stable 稳定版</div>
                <div className="muted" style={{ fontSize: 11.5, marginTop: 4, lineHeight: 1.5 }}>
                  仅接收 <code>release</code> 分支通过验证并镜像至 <code>main</code> 的正式版本（v1.0.0+）。
                </div>
              </button>
            </div>

            <label
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                fontSize: 12.5,
                marginTop: 10,
                cursor: 'pointer'
              }}
            >
              <input
                type="checkbox"
                checked={updateConfig?.autoCheck ?? true}
                onChange={e =>
                  onSaveUpdateConfig(updateConfig?.channel ?? 'dev', e.target.checked)
                }
              />
              <span>启动后自动静默检测所选通道更新，并在右上角标题栏提示</span>
            </label>

            <div
              className="muted"
              style={{
                fontSize: 11.5,
                marginTop: 10,
                padding: '8px 10px',
                borderRadius: 8,
                background: 'rgba(148, 163, 184, 0.08)',
                fontFamily: 'var(--font-mono)',
                lineHeight: 1.6,
                wordBreak: 'break-all'
              }}
            >
              <div>
                当前版本：{updateConfig?.currentVersion ?? '1.0.0'} · Build SHA:{' '}
                {updateConfig?.currentSha ?? 'local'}
              </div>
              <div>更新目录：{updateConfig?.currentExeDir ?? '当前运行目录'}（原地替换升级，不硬编码 C 盘）</div>
            </div>

            <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap', alignItems: 'center' }}>
              <button
                type="button"
                className="btn btn-sm"
                disabled={updateChecking}
                onClick={() => onCheckUpdate(updateConfig?.channel ?? 'dev')}
              >
                {updateChecking ? '正在检查远端版本…' : '🔄 立即检查更新'}
              </button>

              {updateCheck?.hasUpdate ? (
                <button
                  type="button"
                  className="btn btn-teal btn-sm"
                  onClick={onOpenUpdateModal}
                >
                  🚀 发现新版本 {updateCheck.latestVersion} · 查看并升级
                </button>
              ) : (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={onOpenUpdateModal}
                >
                  打开更新详情面板
                </button>
              )}
            </div>
          </div>

          <div className="sec-card">
            <div className="sec-card-title">
              <span>💾 本地 SQLite 存储、WAL 快照灾备 & 应用锁</span>
              {status?.sqliteVecEnabled && (
                <span className="mini-tag" style={{ color: 'var(--accent-teal)' }}>
                  sqlite-vec 已激活
                </span>
              )}
            </div>
            <div style={{ fontFamily: 'var(--font-mono)', fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 8 }}>
              数据库位置：{status?.dbPath || 'browser://localStorage'}
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
              <button className="btn btn-sm" onClick={onBackupSnapshot}>
                💾 立即生成 SQLite WAL 快照
              </button>
              {isTauriRuntime() && (
                <>
                  <button className="btn btn-sm" onClick={() => void pickWatchFolder()}>
                    📁 绑定同步收件箱目录
                  </button>
                  {status?.watchDir && (
                    <button className="btn btn-sm" onClick={onScanInboxNow}>
                      🔄 扫描同步目录
                    </button>
                  )}
                </>
              )}
            </div>
            {isTauriRuntime() && (
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 6 }}>
                <input
                  type="password"
                  className="input"
                  style={{ width: 220 }}
                  value={pinInput}
                  onChange={e => setPinInput(e.target.value)}
                  placeholder="设置至少 4 位应用锁 PIN..."
                />
                <button
                  className="btn btn-sm"
                  onClick={() => {
                    onSetPinLock(pinInput);
                    setPinInput('');
                  }}
                >
                  {status?.hasPinLock ? '更新 Argon2id 锁' : '开启应用锁'}
                </button>
                {status?.hasPinLock && (
                  <button className="btn btn-ghost btn-sm" onClick={() => onSetPinLock(null)}>
                    关闭应用锁
                  </button>
                )}
              </div>
            )}
          </div>

          <div className="sec-card">
            <div className="sec-card-title">
              <span>🛡️ 全局隐私脱敏词典（发布及导出海报时自动替换）</span>
            </div>
            {rules.map(r => (
              <div key={r.id} style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6, fontSize: 12.5 }}>
                <span className="mini-tag">{r.findText}</span>
                <span>→</span>
                <span className="mini-tag" style={{ color: 'var(--accent-teal)' }}>
                  {r.replaceText}
                </span>
                <button className="btn btn-ghost btn-sm" onClick={() => onRemoveRule(r.id)}>
                  删除
                </button>
              </div>
            ))}
            <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
              <input
                type="text"
                className="input"
                placeholder="敏感词/真名，如：陈某"
                style={{ flex: 1 }}
                value={findText}
                onChange={e => setFindText(e.target.value)}
              />
              <input
                type="text"
                className="input"
                placeholder="替换为，如：[同事C]"
                style={{ flex: 1 }}
                value={replaceText}
                onChange={e => setReplaceText(e.target.value)}
              />
              <button
                className="btn btn-sm"
                onClick={() => {
                  if (!findText.trim() || !replaceText.trim()) return;
                  onAddRule(findText.trim(), replaceText.trim());
                  setFindText('');
                  setReplaceText('');
                }}
              >
                添加规则
              </button>
            </div>
          </div>
        </div>
        <div className="modal-footer">
          <button className="btn btn-sm" style={{ color: 'var(--danger)' }} onClick={onResetDemo}>
            ↺ 重置演示数据
          </button>
          <button className="btn btn-primary btn-sm" onClick={onClose}>
            完成
          </button>
        </div>
      </div>
    </div>
  );
};

/* ==================== 8. 结构化导出预览与本地文件保存 ==================== */
interface ExportModalProps {
  mode: 'counselor' | 'markdown' | null;
  dreams: DreamRecordDto[];
  onClose: () => void;
  onToast: (msg: string) => void;
}

export const ExportModal: React.FC<ExportModalProps> = ({ mode, dreams, onClose, onToast }) => {
  const content = useMemo(() => {
    if (!mode) return '';
    if (mode === 'counselor') {
      return (
        `# 近期梦境与情绪节律复盘摘要\n\n- 统计样本：${dreams.length} 场梦\n\n## 重点梦境摘要\n` +
        dreams
          .slice(0, 8)
          .map(
            d =>
              `### [${d.dateType === 'exact' ? d.dreamDate : d.fuzzyEra}] ${getDreamDisplayTitle(d).text}\n- 清醒度：${d.lucidityScore}/5 | 现实状态：${d.realityAnchor || '未填'}\n- 摘要：${d.rawContent}\n`
          )
          .join('\n')
      );
    }
    return dreams
      .map(
        d =>
          `---\ntitle: "${getDreamDisplayTitle(d).text}"\ndate: "${d.dateType === 'exact' ? d.dreamDate : d.fuzzyEra}"\nlucidity: ${d.lucidityScore}\n---\n\n${d.rawContent}\n`
      )
      .join('\n');
  }, [mode, dreams]);

  if (!mode) return null;

  const saveNativeFile = async (exportFormat: 'counselor' | 'markdown' | 'json') => {
    const ext = exportFormat === 'json' ? 'json' : 'md';
    const filePath = await saveDialog({
      title: '导出 Dream Atlas 本地档案',
      defaultPath: `dream-atlas-${exportFormat}.${ext}`,
      filters: [{ name: ext.toUpperCase(), extensions: [ext] }]
    });
    if (!filePath) return;
    const res = await bridge.exportToFile(filePath, exportFormat);
    if (res.ok) {
      onToast(`已流式导出至 ${filePath} (${res.data ?? 0} 字节)`);
    } else {
      onToast(res.error?.message ?? '导出文件失败');
    }
  };

  return (
    <div
      className="modal-backdrop"
      onMouseDown={e => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal wide">
        <div className="modal-header">
          <div className="modal-title">
            {mode === 'counselor' ? '🩺 心理咨询复盘结构化摘要 (Markdown)' : '📦 本地梦库全量 Markdown 导出预览'}
          </div>
          <button className="btn btn-ghost btn-sm" onClick={onClose}>
            ✕
          </button>
        </div>
        <div className="modal-body">
          <pre
            style={{
              margin: 0,
              whiteSpace: 'pre-wrap',
              fontFamily: 'var(--font-mono)',
              fontSize: 12,
              background: 'var(--bg-input)',
              padding: 14,
              borderRadius: 8,
              border: '1px solid var(--border-subtle)',
              color: 'var(--text-secondary)'
            }}
          >
            {content}
          </pre>
        </div>
        <div className="modal-footer">
          <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>纯文本 Markdown / JSON 格式，零平台锁定</span>
          <div style={{ display: 'flex', gap: 8 }}>
            {isTauriRuntime() && (
              <>
                <button className="btn btn-sm" onClick={() => void saveNativeFile('json')}>
                  💾 导出全量 JSON
                </button>
                <button className="btn btn-teal btn-sm" onClick={() => void saveNativeFile(mode)}>
                  💾 保存 Markdown 文件
                </button>
              </>
            )}
            <button
              className="btn btn-primary btn-sm"
              onClick={() => {
                navigator.clipboard?.writeText(content);
                onToast('已复制到剪贴板');
              }}
            >
              📋 复制到剪贴板
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

/* ==================== 9. Argon2id 应用锁启动门控 ==================== */
interface VaultLockOverlayProps {
  open: boolean;
  onUnlock: (pin: string) => Promise<boolean>;
}

export const VaultLockOverlay: React.FC<VaultLockOverlayProps> = ({ open, onUnlock }) => {
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);

  if (!open) return null;

  const submit = async () => {
    if (!pin.trim() || busy) return;
    setBusy(true);
    const ok = await onUnlock(pin);
    setBusy(false);
    if (ok) setPin('');
  };

  return (
    <div className="lock-overlay">
      <div className="lock-card">
        <div className="brand-logo" style={{ width: 44, height: 44, fontSize: 17, margin: '0 auto 12px' }}>
          DA
        </div>
        <h3 style={{ margin: '0 0 6px' }}>🔒 私密梦境档案库已锁定</h3>
        <p style={{ margin: '0 0 16px', fontSize: 12.5, color: 'var(--text-secondary)' }}>
          请输入 Argon2id 应用锁 PIN 码以解锁本地 SQLite 档案
        </p>
        <input
          type="password"
          className="input"
          style={{ width: '100%', textAlign: 'center', fontSize: 16, letterSpacing: 4, marginBottom: 12 }}
          value={pin}
          autoFocus
          placeholder="••••"
          onChange={e => setPin(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Enter') void submit();
          }}
        />
        <button className="btn btn-primary" style={{ width: '100%' }} onClick={() => void submit()}>
          {busy ? '验证中...' : '解锁梦境档案库'}
        </button>
      </div>
    </div>
  );
};
