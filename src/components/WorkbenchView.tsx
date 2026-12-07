import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AMBIENT_PRESETS,
  AmbientPresetId,
  AmbientSoundEngine,
  createAmbientEngine
} from '../core/ambientAudio';
import { getDreamAura } from '../core/aura';
import { findDuplicateDream, suggestUniqueDreamTitle } from '../core/dreamTitle';
import { computeSimilarDreams } from '../core/similarity';
import { bridge, isTauriRuntime } from '../services/bridge';
import { STORY_TREES } from '../services/seedData';
import {
  AiMode,
  AiPerspective,
  DREAM_TYPES,
  DreamActDto,
  DreamMediaDto,
  DreamRecordDto,
  DreamRelationDto,
  DreamSeriesDto,
  DreamType,
  EntityDto,
  EntityType,
  SENSORY_LIST,
  SensoryKey,
  SimilarDreamDto,
  StoryboardResultDto,
  TRANSITION_LABELS,
  TransitionType,
  getDreamDisplayTitle
} from '../types/domain';
import { AudioWaveformPlayer } from './AudioWaveformPlayer';
import { DreamEditor } from './DreamEditor';
import { RichText } from './RichText';
import { SensoryRadar } from './SensoryRadar';

interface WorkbenchViewProps {
  dream: DreamRecordDto;
  allDreams: DreamRecordDto[];
  entities: EntityDto[];
  series: DreamSeriesDto[];
  dreamRelations?: DreamRelationDto[];
  aiMode: AiMode;
  aiBusy?: boolean;
  onBack: () => void;
  onUpdateDream: (updated: DreamRecordDto, syncEntities?: boolean) => void;
  onDeleteDream: (dreamId: string) => void;
  onAddManualEntity: (dreamId: string, entityType: EntityType, name: string) => void;
  onUnlinkEntity: (dreamId: string, entityId: string) => void;
  onAddDreamRelation?: (
    sourceDreamId: string,
    targetDreamId: string,
    relationType: string
  ) => Promise<void>;
  onDeleteDreamRelation?: (relationId: string) => Promise<void>;
  onRunAiExtract: (dreamId: string) => void;
  onAcceptAiCandidate: (dreamId: string, idx: number) => void;
  onRejectAiCandidate: (dreamId: string, idx: number) => void;
  onSendAiChat: (dreamId: string, perspective: AiPerspective, text: string) => void;
  onCreateSeriesForDream: (dreamId: string, seriesName: string) => void;
  onOpenEntityInAtlas: (entityId: string) => void;
  onOpenDream: (dreamId: string) => void;
  onOpenPublish: (dreamId: string) => void;
  onOpenPoster: (dreamId: string) => void;
  onOpenStoryBible?: (seriesId: string) => void;
  onOpenSettings: () => void;
  onToast: (msg: string) => void;
}

interface StorySession {
  dreamId: string;
  currentNode: string | null;
  beats: string[];
  aiChoices: string[] | null;
  ended: boolean;
}

const RELATION_LABELS: Record<string, string> = {
  sequel: '🎬 续集 / 连续剧情',
  same_location: '📍 同一核心地标',
  same_person: '👤 同一人物/NPC',
  similar_vibe: '🌙 镜像 / 相似氛围',
  shared_sensory: '🎧 同源感官共振'
};

export const WorkbenchView: React.FC<WorkbenchViewProps> = ({
  dream,
  allDreams,
  entities,
  series,
  dreamRelations = [],
  aiMode,
  aiBusy = false,
  onBack,
  onUpdateDream,
  onDeleteDream,
  onAddManualEntity,
  onUnlinkEntity,
  onAddDreamRelation,
  onDeleteDreamRelation,
  onRunAiExtract,
  onAcceptAiCandidate,
  onRejectAiCandidate,
  onSendAiChat,
  onCreateSeriesForDream,
  onOpenEntityInAtlas,
  onOpenDream,
  onOpenPublish,
  onOpenPoster,
  onOpenStoryBible,
  onOpenSettings,
  onToast
}) => {
  const [wbMode, setWbMode] = useState<'prose' | 'acts'>('prose');
  const [inspectorOpen, setInspectorOpen] = useState(true);
  const [inspectorTab, setInspectorTab] = useState<'graph' | 'ai' | 'derive'>('graph');
  const [aiPerspective, setAiPerspective] = useState<AiPerspective>('psychology');
  const [chatInput, setChatInput] = useState('');
  const [manualEntType, setManualEntType] = useState<EntityType>('location');
  const [manualEntName, setManualEntName] = useState('');
  const [newSeriesName, setNewSeriesName] = useState('');
  const [relTargetId, setRelTargetId] = useState('');
  const [relType, setRelType] = useState('sequel');
  const [storySession, setStorySession] = useState<StorySession | null>(null);
  const [storyBusy, setStoryBusy] = useState(false);
  const [customStoryAction, setCustomStoryAction] = useState('');
  const [storyboard, setStoryboard] = useState<StoryboardResultDto | null>(null);
  const [storyboardBusy, setStoryboardBusy] = useState(false);
  const [hybridSimilar, setHybridSimilar] = useState<SimilarDreamDto[]>([]);
  const [transcribing, setTranscribing] = useState(false);
  const [titleDraft, setTitleDraft] = useState(dream.title);

  // 离线写梦氛围白噪音状态
  const ambientEngineRef = useRef<AmbientSoundEngine | null>(null);
  const [ambientOpen, setAmbientOpen] = useState(false);
  const [ambientState, setAmbientState] = useState<{
    activePreset: AmbientPresetId | null;
    volume: number;
    isPlaying: boolean;
  }>({ activePreset: null, volume: 0.45, isPlaying: false });

  // 梦境视觉生图 & 分镜画板状态
  const [mediaList, setMediaList] = useState<DreamMediaDto[]>([]);
  const [mediaUrls, setMediaUrls] = useState<Record<string, string>>({});
  const [coverPromptDraft, setCoverPromptDraft] = useState('');
  const [imageModelDraft, setImageModelDraft] = useState('');
  const [mediaBusy, setMediaBusy] = useState<string | null>(null);

  const aura = getDreamAura(dream);
  const titleObj = getDreamDisplayTitle(dream);

  useEffect(() => {
    return () => {
      ambientEngineRef.current?.stop();
    };
  }, []);

  const ensureAmbientEngine = () => {
    if (!ambientEngineRef.current) {
      ambientEngineRef.current = createAmbientEngine();
    }
    return ambientEngineRef.current;
  };

  const handleToggleAmbientPreset = (presetId: AmbientPresetId) => {
    const engine = ensureAmbientEngine();
    if (ambientState.isPlaying && ambientState.activePreset === presetId) {
      engine.stop();
    } else {
      engine.play(presetId, ambientState.volume);
    }
    setAmbientState({ ...engine.getState() });
  };

  const handleAmbientVolume = (vol: number) => {
    const engine = ensureAmbientEngine();
    engine.setVolume(vol);
    setAmbientState({ ...engine.getState(), volume: vol });
  };

  useEffect(() => {
    setTitleDraft(dream.title);
    const snippet = dream.rawContent.replace(/\s+/g, ' ').trim().slice(0, 140);
    setCoverPromptDraft(
      `Atmospheric surreal dreamscape illustration, cinematic lighting: ${dream.title || 'Dream scene'} — ${snippet}`
    );
  }, [dream.id, dream.title]);

  const loadDreamMediaAssets = async () => {
    const res = await bridge.listDreamMedia(dream.id);
    if (!res.ok || !res.data) return;
    setMediaList(res.data);
    const urlPairs = await Promise.all(
      res.data.map(async m => {
        const uRes = await bridge.readMediaDataUrl(m.relPath);
        return [m.id, uRes.ok && uRes.data ? uRes.data : ''] as const;
      })
    );
    const nextMap: Record<string, string> = {};
    for (const [id, dataUrl] of urlPairs) {
      if (dataUrl) nextMap[id] = dataUrl;
    }
    setMediaUrls(nextMap);
  };

  useEffect(() => {
    setMediaList([]);
    setMediaUrls({});
    void loadDreamMediaAssets();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dream.id]);

  const handleGenerateMedia = async (
    kind: 'cover' | 'storyboard',
    prompt: string,
    panelNo?: number | null
  ) => {
    const busyKey = kind === 'cover' ? 'cover' : `panel-${panelNo ?? 0}`;
    setMediaBusy(busyKey);
    const res = await bridge.generateDreamMedia({
      dreamId: dream.id,
      kind,
      panelNo: panelNo ?? null,
      prompt,
      imageModel: imageModelDraft.trim() || undefined
    });
    setMediaBusy(null);
    if (res.ok && res.data) {
      await loadDreamMediaAssets();
      onToast(kind === 'cover' ? '已生成并保存梦境视觉封面' : `已渲染第 ${panelNo} 镜分镜插画`);
    } else {
      onToast(res.error?.message ?? '视觉生图失败');
    }
  };

  const handleRenderAllPanels = async () => {
    if (!storyboard || mediaBusy) return;
    setMediaBusy('all');
    for (const p of storyboard.panels) {
      const res = await bridge.generateDreamMedia({
        dreamId: dream.id,
        kind: 'storyboard',
        panelNo: p.panelNo,
        prompt: p.visualPrompt,
        imageModel: imageModelDraft.trim() || undefined
      });
      if (!res.ok) {
        onToast(res.error?.message ?? `第 ${p.panelNo} 镜渲染中断`);
        break;
      }
    }
    await loadDreamMediaAssets();
    setMediaBusy(null);
    onToast('分镜画板批量渲染完成');
  };

  const handleDeleteMedia = async (mediaId: string) => {
    const res = await bridge.deleteDreamMedia(mediaId);
    if (res.ok) {
      await loadDreamMediaAssets();
      onToast('已删除本地视觉插画');
    }
  };

  const coverMedia = mediaList.find(m => m.kind === 'cover') ?? null;

  const duplicateTitleDream = useMemo(
    () => findDuplicateDream(titleDraft, allDreams, dream.id),
    [titleDraft, allDreams, dream.id]
  );
  const suggestedUniqueTitle = useMemo(
    () =>
      duplicateTitleDream ? suggestUniqueDreamTitle(titleDraft, allDreams, dream.id) : '',
    [duplicateTitleDream, titleDraft, allDreams, dream.id]
  );

  useEffect(() => {
    setRelTargetId(prev =>
      prev && prev !== dream.id && allDreams.some(d => d.id === prev) ? prev : ''
    );
  }, [dream.id, allDreams]);

  useEffect(() => {
    let active = true;
    if (isTauriRuntime()) {
      void bridge.findSimilarDreamsHybrid(dream.id).then(res => {
        if (active && res.ok && res.data) {
          setHybridSimilar(res.data);
        }
      });
    } else {
      setHybridSimilar([]);
    }
    return () => {
      active = false;
    };
  }, [dream.id, dream.rawContent]);

  const entityMap = useMemo(() => new Map(entities.map(e => [e.id, e])), [entities]);
  const dreamMap = useMemo(() => new Map(allDreams.map(d => [d.id, d])), [allDreams]);
  const linkedEntities = useMemo(
    () =>
      dream.confirmedEntityIds
        .map(id => entityMap.get(id))
        .filter((e): e is EntityDto => Boolean(e)),
    [dream.confirmedEntityIds, entityMap]
  );

  const localSimilar = useMemo(
    () => computeSimilarDreams(dream, allDreams, entities),
    [dream, allDreams, entities]
  );

  const mergedSimilar = useMemo(() => {
    if (hybridSimilar.length > 0) {
      return hybridSimilar
        .map(item => {
          const d = dreamMap.get(item.dreamId);
          if (!d) return null;
          return {
            dream: d,
            score: item.score,
            matchKind: item.matchKind,
            sharedNames: item.sharedNames
          };
        })
        .filter((x): x is NonNullable<typeof x> => Boolean(x));
    }
    return localSimilar.map(item => ({
      ...item,
      matchKind: 'entity'
    }));
  }, [hybridSimilar, localSimilar, dreamMap]);

  const myDreamRelations = useMemo(
    () =>
      dreamRelations.filter(
        r => r.sourceDreamId === dream.id || r.targetDreamId === dream.id
      ),
    [dreamRelations, dream.id]
  );

  const handleClickInlineEntity = (name: string) => {
    const found = entities.find(e => e.normalizedName === name.trim().toLowerCase());
    if (found) {
      onOpenEntityInAtlas(found.id);
    } else {
      onToast(`实体「${name}」正在写入图谱，请稍后查看`);
    }
  };

  const ensuredActs: DreamActDto[] = useMemo(() => {
    if (dream.acts.length > 0) return dream.acts;
    const parts = dream.rawContent.split(/\n{2,}/).filter(Boolean);
    return (parts.length > 0 ? parts : [dream.rawContent || '']).map((txt, idx) => ({
      id: `act_${dream.id}_${idx}`,
      dreamId: dream.id,
      actOrder: idx,
      title: `第 ${idx + 1} 幕`,
      transitionType: idx === 0 ? '自然过渡' : '场景突跳',
      content: txt
    }));
  }, [dream.acts, dream.rawContent, dream.id]);

  const commitActs = (nextActs: DreamActDto[]) => {
    const rawContent = nextActs.map(a => a.content).filter(Boolean).join('\n\n');
    onUpdateDream({ ...dream, acts: nextActs, rawContent }, true);
  };

  const toggleSensory = (key: SensoryKey) => {
    const next = { ...dream.sensoryIntensities };
    if ((next[key] ?? 0) > 0) delete next[key];
    else next[key] = 4;
    onUpdateDream({ ...dream, sensoryIntensities: next });
  };

  const setSensoryLevel = (key: SensoryKey, lv: 1 | 2 | 3 | 4 | 5) => {
    onUpdateDream({
      ...dream,
      sensoryIntensities: { ...dream.sensoryIntensities, [key]: lv }
    });
  };

  const defaultChoices = [
    {
      label: '试着利用清醒度，伸手触碰眼前最异样的物体',
      text: '你深吸一口气，伸手碰向梦境深处最真实的那个细节。周围的光影随着指尖微微扭曲，一段旧日记忆正缓缓浮出水面。',
      end: false
    },
    {
      label: '环顾四周，寻找梦里熟悉的常驻角色对话',
      text: '在走廊或街角尽头，一个熟悉的轮廓转过身来，他似乎已经等了你好几个梦境周期。',
      end: false
    },
    {
      label: '主动迎向悬念，不逃避并收束这一幕',
      text: '你稳住呼吸，把自由意志保持到最后一秒，整场梦在最清澈的余韵中优雅落幕。',
      end: true
    }
  ];

  const startTheatre = async () => {
    if (aiMode !== 'offline' && isTauriRuntime()) {
      setStoryBusy(true);
      try {
        const res = await bridge.generateStoryBranch({
          dreamId: dream.id,
          historyBeats: [],
          chosenAction: null
        });
        if (res.ok && res.data) {
          setStorySession({
            dreamId: dream.id,
            currentNode: null,
            beats: [res.data.beat],
            aiChoices: res.data.choices,
            ended: res.data.isEnding || res.data.choices.length === 0
          });
          return;
        }
        if (res.error?.message) {
          onToast(`AI 推演降级到本地模板：${res.error.message}`);
        }
      } finally {
        setStoryBusy(false);
      }
    }

    const tree = STORY_TREES[dream.id];
    if (tree) {
      setStorySession({
        dreamId: dream.id,
        currentNode: tree.startNode,
        beats: [tree.nodes[tree.startNode].text],
        aiChoices: null,
        ended: false
      });
    } else {
      setStorySession({
        dreamId: dream.id,
        currentNode: null,
        beats: [
          `紧接着「${titleObj.text}」的最后一秒，你并没有醒来。四周的声音和触感反而变得更加清晰……`
        ],
        aiChoices: null,
        ended: false
      });
    }
  };

  const activeChoices = useMemo(() => {
    if (!storySession || storySession.dreamId !== dream.id) return [];
    if (storySession.ended) return [];
    if (storySession.aiChoices) {
      return storySession.aiChoices.map((label, idx) => ({ label, next: String(idx) }));
    }
    const tree = STORY_TREES[dream.id];
    if (tree && storySession.currentNode && tree.nodes[storySession.currentNode]) {
      return tree.nodes[storySession.currentNode].choices;
    }
    return defaultChoices.map((c, idx) => ({ label: c.label, next: String(idx) }));
  }, [storySession, dream.id]);

  const advanceChoice = async (idx: number) => {
    if (!storySession || storyBusy) return;

    if (storySession.aiChoices && aiMode !== 'offline' && isTauriRuntime()) {
      const chosenLabel = storySession.aiChoices[idx];
      if (!chosenLabel) return;
      const beatsWithAction = [...storySession.beats, `▶ 你决定：${chosenLabel}`];
      setStorySession({ ...storySession, beats: beatsWithAction });
      setStoryBusy(true);
      try {
        const res = await bridge.generateStoryBranch({
          dreamId: dream.id,
          historyBeats: beatsWithAction,
          chosenAction: chosenLabel
        });
        if (res.ok && res.data) {
          setStorySession({
            dreamId: dream.id,
            currentNode: null,
            beats: [...beatsWithAction, res.data.beat],
            aiChoices: res.data.choices,
            ended: res.data.isEnding || res.data.choices.length === 0 || beatsWithAction.length >= 7
          });
          return;
        }
      } finally {
        setStoryBusy(false);
      }
    }

    const tree = STORY_TREES[dream.id];
    if (tree && storySession.currentNode && tree.nodes[storySession.currentNode]) {
      const ch = tree.nodes[storySession.currentNode].choices[idx];
      if (!ch) return;
      const nextNode = tree.nodes[ch.next];
      const nextBeats = [...storySession.beats, `▶ 你决定：${ch.label}`];
      if (nextNode) nextBeats.push(nextNode.text);
      setStorySession({
        ...storySession,
        currentNode: ch.next,
        beats: nextBeats,
        aiChoices: null,
        ended: !nextNode?.choices?.length
      });
    } else {
      const pick = defaultChoices[idx];
      if (!pick) return;
      const nextBeats = [...storySession.beats, `▶ 你决定：${pick.label}`, pick.text];
      setStorySession({
        ...storySession,
        beats: nextBeats,
        aiChoices: null,
        ended: pick.end || nextBeats.length >= 6
      });
    }
  };

  const advanceCustomStory = async () => {
    const txt = customStoryAction.trim();
    if (!txt || !storySession || storyBusy) return;
    setCustomStoryAction('');
    const beatsWithAction = [...storySession.beats, `▶ 自由意志行动：${txt}`];

    if (aiMode !== 'offline' && isTauriRuntime()) {
      setStorySession({ ...storySession, beats: beatsWithAction });
      setStoryBusy(true);
      try {
        const res = await bridge.generateStoryBranch({
          dreamId: dream.id,
          historyBeats: beatsWithAction,
          chosenAction: txt
        });
        if (res.ok && res.data) {
          setStorySession({
            dreamId: dream.id,
            currentNode: null,
            beats: [...beatsWithAction, res.data.beat],
            aiChoices: res.data.choices,
            ended: res.data.isEnding || res.data.choices.length === 0
          });
          return;
        }
      } finally {
        setStoryBusy(false);
      }
    }

    setStorySession({
      ...storySession,
      beats: [
        ...beatsWithAction,
        `梦境世界顺应了你的意图。随着你做出「${txt}」，远处的空间结构悄悄重组，留下了新的潜意识伏笔。`
      ],
      aiChoices: null,
      ended: true
    });
  };

  const handleOpenStoryboard = async () => {
    setStoryboardBusy(true);
    try {
      const res = await bridge.generateStoryboard(dream.id);
      if (res.ok && res.data) {
        setStoryboard(res.data);
      } else {
        onToast(res.error?.message ?? '生成分镜脚本失败');
      }
    } finally {
      setStoryboardBusy(false);
    }
  };

  const handleRetranscribeAudio = async () => {
    if (!dream.audioPath || transcribing) return;
    setTranscribing(true);
    try {
      const res = await bridge.transcribeAudio(dream.audioPath);
      if (!res.ok || !res.data) {
        onToast(res.error?.message ?? '音频转写失败');
        return;
      }
      if (res.data.text) {
        const nextRaw = dream.rawContent.trim()
          ? `${dream.rawContent.trim()}\n\n[语音转写补充] ${res.data.text}`
          : res.data.text;
        onUpdateDream({ ...dream, rawContent: nextRaw }, true);
        onToast(res.data.message);
      } else {
        onToast(res.data.message);
      }
    } finally {
      setTranscribing(false);
    }
  };

  const saveNovelChapter = () => {
    if (!storySession) return;
    const newChapter = {
      id: `ch_${Date.now()}`,
      title: `${titleObj.text} · 续篇`,
      body: `${dream.rawContent}\n\n——【如果没醒来 · 分支续写】——\n\n${storySession.beats.join('\n\n')}`,
      createdAt: new Date().toISOString()
    };
    onUpdateDream({
      ...dream,
      novelChapters: [...dream.novelChapters, newChapter]
    });
    onToast('已沉淀为专属小说章节并保存到本地 SQLite！');
  };

  return (
    <>
      <div className="topbar">
        <div className="topbar-left">
          <button className="btn btn-sm" onClick={onBack}>
            ← 返回梦库
          </button>
          <span className="topbar-title">{titleObj.text}</span>
          <span className="mini-tag" style={{ color: 'var(--accent-teal)' }}>
            ✓ 本地自动防抖落盘
          </span>
        </div>
        <div className="topbar-right" style={{ position: 'relative' }}>
          <button
            type="button"
            className={`btn btn-sm ${ambientState.isPlaying ? 'btn-teal' : ''}`}
            onClick={() => setAmbientOpen(v => !v)}
            title="离线 Web Audio 写梦氛围白噪音"
          >
            {ambientState.isPlaying
              ? `🎧 ${AMBIENT_PRESETS.find(p => p.id === ambientState.activePreset)?.name ?? '播放中'}`
              : '🎧 氛围音'}
          </button>

          {ambientOpen && (
            <div className="ambient-popover" onClick={e => e.stopPropagation()}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                <strong style={{ fontSize: 12.5 }}>🎧 离线沉浸写梦氛围音</strong>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => setAmbientOpen(false)}
                >
                  ✕
                </button>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6, marginBottom: 10 }}>
                {AMBIENT_PRESETS.map(p => {
                  const active = ambientState.isPlaying && ambientState.activePreset === p.id;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      className={`btn btn-sm ${active ? 'btn-teal' : ''}`}
                      onClick={() => handleToggleAmbientPreset(p.id)}
                      style={{ justifyContent: 'flex-start' }}
                    >
                      <span>{p.icon}</span>
                      <span>{p.name}</span>
                    </button>
                  );
                })}
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 11.5 }}>
                <span className="muted">音量</span>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={Math.round(ambientState.volume * 100)}
                  onChange={e => handleAmbientVolume(Number(e.target.value) / 100)}
                  style={{ flex: 1 }}
                />
                {ambientState.isPlaying && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => {
                      ensureAmbientEngine().stop();
                      setAmbientState(s => ({ ...s, isPlaying: false, activePreset: null }));
                    }}
                  >
                    静音
                  </button>
                )}
              </div>
            </div>
          )}

          <button className="btn btn-sm" onClick={() => onOpenPoster(dream.id)}>
            🎨 氛围海报
          </button>
          <button
            className={`btn btn-sm ${dream.status === 'draft' ? 'btn-amber' : ''}`}
            onClick={() => {
              const nextStatus = dream.status === 'draft' ? 'organized' : 'draft';
              onUpdateDream({ ...dream, status: nextStatus });
              onToast(nextStatus === 'organized' ? '已标记为「已整理」' : '已切换回草稿态');
            }}
          >
            {dream.status === 'draft' ? '📝 草稿 (点此标已整理)' : '✓ 已整理'}
          </button>
          <button className="btn btn-teal btn-sm" onClick={() => onOpenPublish(dream.id)}>
            🌐 脱敏发布
          </button>
          <button
            className="btn btn-ghost btn-sm"
            style={{ color: 'var(--danger)' }}
            title="删除此梦境"
            onClick={() => onDeleteDream(dream.id)}
          >
            🗑
          </button>
          <button className="btn btn-sm" onClick={() => setInspectorOpen(v => !v)}>
            {inspectorOpen ? '收起右栏 ▸' : '◂ 展开检视栏'}
          </button>
        </div>
      </div>

      <div className="workbench-wrap">
        <div className="wb-editor-pane">
          <div className="wb-aura-strip" style={{ background: aura.gradient }}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 11, color: 'rgba(255,255,255,0.72)', marginBottom: 2 }}>
                {aura.label} · 情绪氛围自动着色
              </div>
              <input
                type="text"
                className="wb-title-input"
                value={titleDraft}
                placeholder="输入梦境标题（可留空作为草稿）..."
                onChange={e => {
                  const val = e.target.value;
                  setTitleDraft(val);
                  if (!findDuplicateDream(val, allDreams, dream.id)) {
                    onUpdateDream({ ...dream, title: val });
                  }
                }}
              />
            </div>
            <div
              className="segmented"
              style={{ background: 'rgba(0,0,0,0.28)', borderColor: 'rgba(255,255,255,0.18)' }}
            >
              <button className={wbMode === 'prose' ? 'active' : ''} onClick={() => setWbMode('prose')}>
                连续正文
              </button>
              <button className={wbMode === 'acts' ? 'active' : ''} onClick={() => setWbMode('acts')}>
                🎬 场景分幕
              </button>
            </div>
          </div>

          {duplicateTitleDream && (
            <div className="wb-title-dup-banner">
              <span>
                ⚠ 已存在同名梦境《{duplicateTitleDream.title}》（
                {duplicateTitleDream.dreamDate || duplicateTitleDream.fuzzyEra || '旧梦'}
                ），当前重复标题暂未落盘，修改或编号后将自动保存
              </span>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  setTitleDraft(suggestedUniqueTitle);
                  onUpdateDream({ ...dream, title: suggestedUniqueTitle });
                  onToast(`已自动改名为「${suggestedUniqueTitle}」`);
                }}
              >
                自动改为「{suggestedUniqueTitle}」
              </button>
            </div>
          )}

          <div className="wb-meta-grid">
            <div className="meta-line">
              <span className="meta-label">做梦时间</span>
              <div className="segmented">
                <button
                  className={dream.dateType === 'exact' ? 'active' : ''}
                  onClick={() =>
                    onUpdateDream({
                      ...dream,
                      dateType: 'exact',
                      dreamDate: dream.dreamDate || '2026-12-03'
                    })
                  }
                >
                  精确日期
                </button>
                <button
                  className={dream.dateType === 'fuzzy' ? 'active' : ''}
                  onClick={() => onUpdateDream({ ...dream, dateType: 'fuzzy', dreamDate: null })}
                >
                  模糊年代
                </button>
              </div>
              {dream.dateType === 'exact' ? (
                <input
                  type="date"
                  className="input"
                  value={dream.dreamDate ?? '2026-12-03'}
                  onChange={e => onUpdateDream({ ...dream, dreamDate: e.target.value })}
                />
              ) : (
                <input
                  type="text"
                  className="input"
                  style={{ width: 210 }}
                  value={dream.fuzzyEra}
                  placeholder="如：约 2012 年夏 · 童年"
                  onChange={e => onUpdateDream({ ...dream, fuzzyEra: e.target.value })}
                />
              )}

              <span className="meta-label" style={{ width: 'auto', marginLeft: 8 }}>
                性质
              </span>
              <select
                className="input"
                value={dream.dreamType}
                onChange={e => onUpdateDream({ ...dream, dreamType: e.target.value as DreamType })}
              >
                {Object.entries(DREAM_TYPES).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v.label}
                  </option>
                ))}
              </select>

              <span className="meta-label" style={{ width: 'auto', marginLeft: 6 }}>
                清醒度
              </span>
              <span className="lucidity-dots">
                {([1, 2, 3, 4, 5] as const).map(lv => (
                  <span
                    key={lv}
                    className={`l-dot ${lv <= dream.lucidityScore ? 'on' : ''}`}
                    style={{ width: 11, height: 11, cursor: 'pointer' }}
                    onClick={() => onUpdateDream({ ...dream, lucidityScore: lv })}
                  />
                ))}
                <span style={{ marginLeft: 3 }}>{dream.lucidityScore}/5</span>
              </span>
            </div>

            <div className="meta-line">
              <span className="meta-label">感官拟真</span>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {SENSORY_LIST.map(s => {
                  const lv = dream.sensoryIntensities[s.key] ?? 0;
                  const active = lv > 0;
                  return (
                    <span
                      key={s.key}
                      className={`sensory-pill-edit ${active ? 'active' : ''}`}
                      onClick={() => toggleSensory(s.key)}
                    >
                      {s.icon} {s.label}
                      {active && (
                        <span className="sens-lvl" title="点击调节拟真强度 1-5">
                          {([1, 2, 3, 4, 5] as const).map(i => (
                            <span
                              key={i}
                              className={`sens-bar ${i <= lv ? 'on' : ''}`}
                              onClick={e => {
                                e.stopPropagation();
                                setSensoryLevel(s.key, i);
                              }}
                            />
                          ))}
                        </span>
                      )}
                    </span>
                  );
                })}
              </div>
            </div>

            <div className="meta-line">
              <span className="meta-label">情绪标签</span>
              <input
                type="text"
                className="input"
                style={{ width: 200 }}
                value={dream.emotionTags.join('、')}
                placeholder="顿号分隔，如：怀旧、窒息"
                onChange={e =>
                  onUpdateDream({
                    ...dream,
                    emotionTags: e.target.value
                      .split(/[、,，\s]+/)
                      .map(s => s.trim())
                      .filter(Boolean)
                  })
                }
              />
              <span className="meta-label" style={{ width: 'auto', marginLeft: 8 }}>
                现实锚点
              </span>
              <input
                type="text"
                className="input"
                style={{ flex: 1, minWidth: 160 }}
                value={dream.realityAnchor}
                placeholder="昨夜睡眠 / 压力 / 身体状态..."
                onChange={e => onUpdateDream({ ...dream, realityAnchor: e.target.value })}
              />
            </div>
          </div>

          {dream.audioPath && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <AudioWaveformPlayer audioPath={dream.audioPath} title={titleObj.text} />
              <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={transcribing}
                  onClick={() => void handleRetranscribeAudio()}
                >
                  {transcribing ? '转写中…' : '📝 离线/AI 转写文本'}
                </button>
              </div>
            </div>
          )}

          {wbMode === 'prose' ? (
            <div className="editor-shell">
              <DreamEditor
                key={`prose_${dream.id}`}
                value={dream.rawContent}
                entities={entities}
                allDreams={allDreams}
                minHeight={260}
                enableFocusMode={true}
                onChange={val => onUpdateDream({ ...dream, rawContent: val }, true)}
                onLinkSelected={name => onToast(`已双链关联「${name}」`)}
                onClickEntityName={handleClickInlineEntity}
                onToast={onToast}
              />
            </div>
          ) : (
            <div>
              {ensuredActs.map((act, idx) => (
                <React.Fragment key={act.id}>
                  {idx > 0 && (
                    <div className="act-transition">
                      <span>⬇ 场景转场：</span>
                      <select
                        className="input"
                        style={{ padding: '2px 8px', fontSize: 11.5 }}
                        value={act.transitionType}
                        onChange={e => {
                          const next = ensuredActs.map((a, i) =>
                            i === idx ? { ...a, transitionType: e.target.value as TransitionType } : a
                          );
                          commitActs(next);
                        }}
                      >
                        {TRANSITION_LABELS.map(tr => (
                          <option key={tr} value={tr}>
                            {tr}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                  <div className="act-card">
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 8 }}>
                      <input
                        type="text"
                        className="input"
                        style={{ flex: 1, fontWeight: 600 }}
                        value={act.title}
                        onChange={e => {
                          const next = ensuredActs.map((a, i) =>
                            i === idx ? { ...a, title: e.target.value } : a
                          );
                          commitActs(next);
                        }}
                      />
                      <button
                        className="btn btn-ghost btn-sm"
                        title="删除此幕"
                        onClick={() => {
                          if (ensuredActs.length <= 1) {
                            onToast('至少保留一幕场景');
                            return;
                          }
                          commitActs(ensuredActs.filter((_, i) => i !== idx));
                        }}
                      >
                        🗑
                      </button>
                    </div>
                    <DreamEditor
                      key={`act_${act.id}`}
                      value={act.content}
                      entities={entities}
                      allDreams={allDreams}
                      minHeight={105}
                      enableFocusMode={false}
                      placeholder="输入本幕梦境细节…… 支持 [[实体]]、@人物、：自动带“”"
                      onChange={val => {
                        const next = ensuredActs.map((a, i) =>
                          i === idx ? { ...a, content: val } : a
                        );
                        commitActs(next);
                      }}
                      onLinkSelected={name => onToast(`已双链关联「${name}」`)}
                      onClickEntityName={handleClickInlineEntity}
                      onToast={onToast}
                    />
                  </div>
                </React.Fragment>
              ))}
              <button
                className="btn btn-sm"
                onClick={() =>
                  commitActs([
                    ...ensuredActs,
                    {
                      id: `act_${Date.now()}`,
                      dreamId: dream.id,
                      actOrder: ensuredActs.length,
                      title: `第 ${ensuredActs.length + 1} 幕 · 新场景`,
                      transitionType: '场景突跳',
                      content: ''
                    }
                  ])
                }
              >
                + 增加下一幕场景跳切
              </button>
            </div>
          )}
        </div>

        <aside className={`wb-inspector ${inspectorOpen ? '' : 'collapsed'}`}>
          <div className="inspector-tabs">
            <button
              className={`inspector-tab ${inspectorTab === 'graph' ? 'active' : ''}`}
              onClick={() => setInspectorTab('graph')}
            >
              关联图谱
            </button>
            <button
              className={`inspector-tab ${inspectorTab === 'ai' ? 'active' : ''}`}
              onClick={() => setInspectorTab('ai')}
            >
              AI 解梦
            </button>
            <button
              className={`inspector-tab ${inspectorTab === 'derive' ? 'active' : ''}`}
              onClick={() => setInspectorTab('derive')}
            >
              剧场/衍生
            </button>
          </div>

          <div className="inspector-body">
            {inspectorTab === 'graph' && (
              <>
                <div className="sec-card">
                  <div className="sec-card-title">
                    <span>📡 本梦感官拟真雷达</span>
                  </div>
                  <SensoryRadar sensory={dream.sensoryIntensities} size={180} />
                </div>

                <div className="sec-card">
                  <div className="sec-card-title">
                    <span>📌 本梦关联实体 ({linkedEntities.length})</span>
                    <button
                      className="btn btn-sm"
                      disabled={aiBusy}
                      onClick={() => onRunAiExtract(dream.id)}
                    >
                      {aiBusy ? '⏳ 提取中...' : '✨ AI 提取'}
                    </button>
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
                    {linkedEntities.length > 0 ? (
                      linkedEntities.map(e => (
                        <span
                          key={e.id}
                          className="chip active"
                          onClick={() => onOpenEntityInAtlas(e.id)}
                          title="在图谱中查看"
                        >
                          {e.entityType === 'person' ? '@' : e.entityType === 'location' ? '📍' : '#'} {e.name}
                          <span
                            style={{ marginLeft: 4, opacity: 0.7 }}
                            onClick={ev => {
                              ev.stopPropagation();
                              onUnlinkEntity(dream.id, e.id);
                            }}
                          >
                            ✕
                          </span>
                        </span>
                      ))
                    ) : (
                      <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                        在正文输入 [[ 或 @ 即可联想，或手动添加
                      </span>
                    )}
                  </div>
                  <div style={{ display: 'flex', gap: 5 }}>
                    <select
                      className="input"
                      style={{ width: 74, padding: 4 }}
                      value={manualEntType}
                      onChange={e => setManualEntType(e.target.value as EntityType)}
                    >
                      <option value="location">地点</option>
                      <option value="person">人物</option>
                      <option value="symbol">意象</option>
                    </select>
                    <input
                      type="text"
                      className="input"
                      placeholder="手动添加实体..."
                      style={{ flex: 1, minWidth: 0, padding: '4px 8px' }}
                      value={manualEntName}
                      onChange={e => setManualEntName(e.target.value)}
                    />
                    <button
                      className="btn btn-sm"
                      onClick={() => {
                        if (!manualEntName.trim()) return;
                        onAddManualEntity(dream.id, manualEntType, manualEntName.trim());
                        setManualEntName('');
                      }}
                    >
                      +
                    </button>
                  </div>

                  {dream.aiSuggestions.length > 0 && (
                    <>
                      <div style={{ marginTop: 10, fontSize: 11.5, color: 'var(--accent-primary)' }}>
                        AI 候选实体（待人工确认）：
                      </div>
                      {dream.aiSuggestions.map((sg, idx) => (
                        <div key={`${sg.name}-${idx}`} className="ai-suggest-item">
                          <span>
                            {sg.type === 'person' ? '@' : '#'} <b>{sg.name}</b>{' '}
                            <span style={{ color: 'var(--text-muted)' }}>({sg.typeLabel})</span>
                          </span>
                          <span style={{ display: 'flex', gap: 4 }}>
                            <button
                              className="btn btn-teal btn-sm"
                              style={{ padding: '2px 6px' }}
                              onClick={() => onAcceptAiCandidate(dream.id, idx)}
                            >
                              ✓
                            </button>
                            <button
                              className="btn btn-ghost btn-sm"
                              style={{ padding: '2px 6px' }}
                              onClick={() => onRejectAiCandidate(dream.id, idx)}
                            >
                              ✕
                            </button>
                          </span>
                        </div>
                      ))}
                    </>
                  )}
                </div>

                <div className="sec-card">
                  <div className="sec-card-title">
                    <span>🎬 所属连续梦剧集</span>
                    <span
                      className="mini-tag"
                      style={
                        dream.seriesId
                          ? { background: 'var(--accent-violet-soft)', color: 'var(--accent-violet)' }
                          : undefined
                      }
                    >
                      {dream.seriesId ? '已归入剧集' : '独立单梦'}
                    </span>
                  </div>
                  <div className="insp-card-stack">
                    <div className="insp-field">
                      <div className="insp-field-label">
                        <span>选择归属剧集</span>
                      </div>
                      <select
                        className="insp-select"
                        value={dream.seriesId ?? ''}
                        onChange={e => onUpdateDream({ ...dream, seriesId: e.target.value || null })}
                      >
                        <option value="">暂未归入（独立单梦）</option>
                        {series.map(s => (
                          <option key={s.id} value={s.id}>
                            《{s.name}》
                          </option>
                        ))}
                      </select>
                      {dream.seriesId && onOpenStoryBible && (
                        <button
                          type="button"
                          className="btn btn-sm"
                          style={{ marginTop: 6, width: '100%', justifyContent: 'center' }}
                          onClick={() => onOpenStoryBible(dream.seriesId!)}
                        >
                          📖 打开设定圣经 · 导出 EPUB 电子书
                        </button>
                      )}
                    </div>
                    <div className="insp-field">
                      <div className="insp-field-label">
                        <span>快速新建并归入</span>
                      </div>
                      <div className="insp-action-row">
                        <input
                          type="text"
                          className="input insp-input"
                          placeholder="输入新连续剧集名称..."
                          value={newSeriesName}
                          onChange={e => setNewSeriesName(e.target.value)}
                          onKeyDown={e => {
                            if (e.key === 'Enter' && newSeriesName.trim() && !e.nativeEvent.isComposing) {
                              e.preventDefault();
                              onCreateSeriesForDream(dream.id, newSeriesName.trim());
                              setNewSeriesName('');
                            }
                          }}
                        />
                        <button
                          type="button"
                          className="btn insp-btn"
                          disabled={!newSeriesName.trim()}
                          onClick={() => {
                            if (!newSeriesName.trim()) return;
                            onCreateSeriesForDream(dream.id, newSeriesName.trim());
                            setNewSeriesName('');
                          }}
                        >
                          + 创建
                        </button>
                      </div>
                    </div>
                  </div>
                </div>

                <div className="sec-card">
                  <div className="sec-card-title">
                    <span>🔗 跨梦关联</span>
                    <span
                      className="mini-tag"
                      style={
                        myDreamRelations.length > 0
                          ? { background: 'var(--accent-teal-soft)', color: 'var(--accent-teal)' }
                          : undefined
                      }
                    >
                      {myDreamRelations.length > 0 ? `${myDreamRelations.length} 条关联` : '独立梦境'}
                    </span>
                  </div>

                  <div className="insp-card-stack">
                    {onAddDreamRelation && allDreams.length > 1 && (
                      <div className="insp-subpanel">
                        <div className="insp-field">
                          <div className="insp-field-label">
                            <span>目标梦境</span>
                            <span>可不选</span>
                          </div>
                          <select
                            className="insp-select"
                            value={relTargetId}
                            onChange={e => setRelTargetId(e.target.value)}
                          >
                            <option value="">暂不关联（全新独立梦境）</option>
                            {allDreams
                              .filter(d => d.id !== dream.id)
                              .map(d => (
                                <option key={d.id} value={d.id}>
                                  {getDreamDisplayTitle(d).text} ·{' '}
                                  {d.dateType === 'exact'
                                    ? d.dreamDate || '日期未填'
                                    : d.fuzzyEra || '旧梦'}
                                </option>
                              ))}
                          </select>
                        </div>
                        <div className="insp-field">
                          <div className="insp-field-label">
                            <span>关联类型</span>
                          </div>
                          <div className="insp-action-row">
                            <select
                              className="insp-select"
                              value={relType}
                              onChange={e => setRelType(e.target.value)}
                            >
                              {Object.entries(RELATION_LABELS).map(([k, lbl]) => (
                                <option key={k} value={k}>
                                  {lbl}
                                </option>
                              ))}
                            </select>
                            <button
                              type="button"
                              className="btn btn-primary insp-btn"
                              disabled={!relTargetId}
                              onClick={async () => {
                                if (!relTargetId) return;
                                await onAddDreamRelation(dream.id, relTargetId, relType);
                                setRelTargetId('');
                              }}
                            >
                              + 关联
                            </button>
                          </div>
                        </div>
                      </div>
                    )}

                    {myDreamRelations.length > 0 && (
                      <div className="rel-chip-list">
                        {myDreamRelations.map(rel => {
                          const otherId =
                            rel.sourceDreamId === dream.id ? rel.targetDreamId : rel.sourceDreamId;
                          const other = dreamMap.get(otherId);
                          if (!other) return null;
                          return (
                            <div key={rel.id} className="rel-chip-item">
                              <span
                                className="rel-chip-text"
                                title={`${RELATION_LABELS[rel.relationType] ?? rel.relationType} → ${getDreamDisplayTitle(other).text}`}
                                onClick={() => onOpenDream(other.id)}
                              >
                                {RELATION_LABELS[rel.relationType] ?? rel.relationType} →{' '}
                                <b>{getDreamDisplayTitle(other).text}</b>
                              </span>
                              {onDeleteDreamRelation && (
                                <button
                                  type="button"
                                  className="btn btn-ghost btn-sm"
                                  style={{ padding: '0 4px', flexShrink: 0 }}
                                  onClick={() => void onDeleteDreamRelation(rel.id)}
                                >
                                  ✕
                                </button>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}

                    <div className="insp-divider" />
                    <div className="insp-subhead">
                      <span>✨ 相似共鸣推荐</span>
                      <span>{mergedSimilar.length} 条</span>
                    </div>
                  </div>

                  {mergedSimilar.length > 0 ? (
                    mergedSimilar.map(item => (
                      <div
                        key={item.dream.id}
                        style={{
                          padding: '8px 0',
                          borderBottom: '1px solid var(--border-subtle)',
                          fontSize: 12
                        }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 6 }}>
                          <b
                            style={{ cursor: 'pointer', color: 'var(--accent-primary)' }}
                            onClick={() => onOpenDream(item.dream.id)}
                          >
                            {getDreamDisplayTitle(item.dream).text}
                          </b>
                          <span style={{ color: 'var(--accent-teal)', whiteSpace: 'nowrap' }}>
                            {item.matchKind === 'hybrid'
                              ? '🧠✦ 混合 '
                              : item.matchKind === 'semantic'
                                ? '🧠 语义 '
                                : ''}
                            {item.score}%
                          </span>
                        </div>
                        <div
                          style={{
                            color: 'var(--text-muted)',
                            marginTop: 3,
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center'
                          }}
                        >
                          <span>
                            {item.sharedNames.length > 0
                              ? `共同要素: ${item.sharedNames.join('、')}`
                              : item.matchKind === 'semantic'
                                ? '本地语义向量余弦共振'
                                : '感官/主题接近'}
                          </span>
                          {item.dream.seriesId && !dream.seriesId && (
                            <button
                              className="btn btn-sm"
                              style={{ padding: '2px 6px' }}
                              onClick={() => onUpdateDream({ ...dream, seriesId: item.dream.seriesId })}
                            >
                              归入同系列
                            </button>
                          )}
                        </div>
                      </div>
                    ))
                  ) : (
                    <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                      存在共同实体或本地语义向量索引时，这里会自动显现历史相似梦境。
                    </span>
                  )}
                </div>
              </>
            )}

            {inspectorTab === 'ai' && (
              <>
                {aiMode === 'offline' ? (
                  <div className="sec-card" style={{ textAlign: 'center', padding: '24px 14px' }}>
                    <div style={{ fontSize: 26, marginBottom: 8 }}>🟢</div>
                    <div style={{ fontWeight: 600, marginBottom: 6 }}>当前处于「本地离线模式」</div>
                    <p style={{ fontSize: 12, color: 'var(--text-secondary)', margin: '0 0 12px' }}>
                      AI 增强层已拔除，所有记录、分幕、双链与图谱均纯本地运行。如需追问式解梦，可随时开启云端或本地 Ollama 模型。
                    </p>
                    <button className="btn btn-primary btn-sm" onClick={onOpenSettings}>
                      去开启 AI 插件
                    </button>
                  </div>
                ) : (
                  <>
                    <div className="sec-card">
                      <div className="sec-card-title">
                        <span>🧠 追问视角</span>
                        <button className="btn btn-sm btn-ghost" onClick={onOpenSettings}>
                          切换供应商 ⚙
                        </button>
                      </div>
                      <div className="segmented" style={{ width: '100%' }}>
                        <button
                          style={{ flex: 1 }}
                          className={aiPerspective === 'psychology' ? 'active' : ''}
                          onClick={() => setAiPerspective('psychology')}
                        >
                          潜意识追问
                        </button>
                        <button
                          style={{ flex: 1 }}
                          className={aiPerspective === 'continuity' ? 'active' : ''}
                          onClick={() => setAiPerspective('continuity')}
                        >
                          连续剧分析
                        </button>
                        <button
                          style={{ flex: 1 }}
                          className={aiPerspective === 'folklore' ? 'active' : ''}
                          onClick={() => setAiPerspective('folklore')}
                        >
                          意象参考
                        </button>
                      </div>
                    </div>
                    <div style={{ flex: 1 }}>
                      {(dream.aiChat.length > 0
                        ? dream.aiChat
                        : [
                            {
                              role: 'ai' as const,
                              text: `已载入「${titleObj.text}」。我是你的潜意识探索伴侣，不会生硬查词条算命。你可以先选一个视角，或告诉我哪个画面让你最在意？`,
                              ts: ''
                            }
                          ]
                      ).map((c, i) => (
                        <div key={i} className={`chat-msg ${c.role}`}>
                          <RichText text={c.text} />
                        </div>
                      ))}
                    </div>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <input
                        type="text"
                        className="input"
                        placeholder="回答 AI 的追问，或继续聊细节..."
                        style={{ flex: 1, minWidth: 0 }}
                        value={chatInput}
                        disabled={aiBusy}
                        onChange={e => setChatInput(e.target.value)}
                        onKeyDown={e => {
                          if (e.key === 'Enter' && chatInput.trim() && !aiBusy) {
                            onSendAiChat(dream.id, aiPerspective, chatInput.trim());
                            setChatInput('');
                          }
                        }}
                      />
                      <button
                        className="btn btn-primary btn-sm"
                        disabled={aiBusy}
                        onClick={() => {
                          if (!chatInput.trim() || aiBusy) return;
                          onSendAiChat(dream.id, aiPerspective, chatInput.trim());
                          setChatInput('');
                        }}
                      >
                        {aiBusy ? '思考中...' : '发送'}
                      </button>
                    </div>
                  </>
                )}
              </>
            )}

            {inspectorTab === 'derive' && (
              <>
                {!storySession || storySession.dreamId !== dream.id ? (
                  <div className="sec-card">
                    <div className="sec-card-title">
                      <span>🎭 「如果当时没醒来」交互式剧场</span>
                    </div>
                    <p style={{ fontSize: 12, color: 'var(--text-secondary)', margin: '0 0 10px' }}>
                      基于当前梦境（清醒度 {dream.lucidityScore}/5）与连续剧集世界观，{aiMode !== 'offline' ? '调用已启用大模型实时推演你的自由意志分支。' : '使用本地剧情模板离线推演分支。'}
                    </p>
                    <button
                      className="btn btn-primary btn-sm"
                      style={{ width: '100%' }}
                      disabled={storyBusy}
                      onClick={() => void startTheatre()}
                    >
                      {storyBusy ? '✦ AI 构思下一幕中…' : '▶ 开启本梦交互分支推演'}
                    </button>
                  </div>
                ) : (
                  <div className="sec-card">
                    <div className="sec-card-title">
                      <span>🎭 推演进行中</span>
                      <button
                        className="btn btn-ghost btn-sm"
                        disabled={storyBusy}
                        onClick={() => void startTheatre()}
                      >
                        ↺ 重来
                      </button>
                    </div>
                    {storySession.beats.map((b, i) => (
                      <div key={i} className="story-beat">
                        <RichText text={b} />
                      </div>
                    ))}
                    {storyBusy && (
                      <div className="story-beat muted">✦ AI 编剧正在续写下一幕与自由意志分支…</div>
                    )}
                    {!storyBusy && activeChoices.length > 0 ? (
                      <>
                        <div style={{ fontSize: 11.5, color: 'var(--text-muted)', margin: '8px 0 6px' }}>
                          选择你的下一步自由意志行动：
                        </div>
                        {activeChoices.map((ch, idx) => (
                          <button
                            key={idx}
                            className="choice-btn"
                            onClick={() => void advanceChoice(idx)}
                          >
                            ▸ {ch.label}
                          </button>
                        ))}
                        <div style={{ display: 'flex', gap: 5, marginTop: 6 }}>
                          <input
                            type="text"
                            className="input"
                            placeholder="或者自己输入行动..."
                            style={{ flex: 1, padding: '5px 8px', fontSize: 12 }}
                            value={customStoryAction}
                            onChange={e => setCustomStoryAction(e.target.value)}
                          />
                          <button className="btn btn-sm" onClick={() => void advanceCustomStory()}>
                            执行
                          </button>
                        </div>
                      </>
                    ) : !storyBusy ? (
                      <>
                        <div style={{ fontSize: 12, color: 'var(--accent-teal)', margin: '8px 0' }}>
                          ✨ 本段推演已到达收束点，可以沉淀为小说章节！
                        </div>
                        <button className="btn btn-teal btn-sm" style={{ width: '100%' }} onClick={saveNovelChapter}>
                          📖 沉淀为小说章节
                        </button>
                      </>
                    ) : null}
                  </div>
                )}

                {dream.novelChapters.length > 0 && (
                  <div className="sec-card">
                    <div className="sec-card-title">
                      <span>📚 已沉淀的小说章节 ({dream.novelChapters.length})</span>
                    </div>
                    {dream.novelChapters.map((ch, idx) => (
                      <div
                        key={ch.id}
                        style={{
                          padding: 8,
                          background: 'var(--bg-input)',
                          borderRadius: 6,
                          marginBottom: 6,
                          fontSize: 12
                        }}
                      >
                        <div style={{ fontWeight: 600, marginBottom: 4 }}>
                          第 {idx + 1} 章 · {ch.title}
                        </div>
                        <div style={{ color: 'var(--text-secondary)', whiteSpace: 'pre-wrap' }}>
                          {ch.body}
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                <div className="sec-card">
                  <div className="sec-card-title">
                    <span>🎨 梦境视觉生图 & 衍生工坊</span>
                  </div>

                  {coverMedia && mediaUrls[coverMedia.id] && (
                    <div className="dream-cover-preview">
                      <img src={mediaUrls[coverMedia.id]} alt="梦境视觉封面" />
                      <div className="dream-cover-meta">
                        <span className="muted" style={{ fontSize: 11 }}>
                          {coverMedia.providerName} · {coverMedia.modelName}
                        </span>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          style={{ color: 'var(--danger)' }}
                          onClick={() => void handleDeleteMedia(coverMedia.id)}
                        >
                          删除封面
                        </button>
                      </div>
                    </div>
                  )}

                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 10 }}>
                    <textarea
                      className="input"
                      rows={3}
                      style={{ fontSize: 12, resize: 'vertical' }}
                      placeholder="描述希望生成的梦境视觉封面提示词…"
                      value={coverPromptDraft}
                      onChange={e => setCoverPromptDraft(e.target.value)}
                    />
                    <input
                      type="text"
                      className="input"
                      style={{ fontSize: 11.5 }}
                      placeholder="生图模型（留空自动匹配：gpt-image-1 / FLUX.1-schnell / gemini）"
                      value={imageModelDraft}
                      onChange={e => setImageModelDraft(e.target.value)}
                    />
                    <button
                      type="button"
                      className="btn btn-teal btn-sm"
                      disabled={mediaBusy !== null}
                      onClick={() => void handleGenerateMedia('cover', coverPromptDraft)}
                    >
                      {mediaBusy === 'cover'
                        ? '✨ 正在调用 AI 绘制梦境封面…'
                        : coverMedia
                          ? '🔄 重新生成梦境视觉封面'
                          : '✨ 一键生成梦境视觉封面'}
                    </button>
                  </div>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <button className="btn btn-sm" onClick={() => onOpenPoster(dream.id)}>
                      🖼️ 生成情绪氛围海报 (PNG，自动融入封面图)
                    </button>
                    <button
                      className="btn btn-sm"
                      disabled={storyboardBusy}
                      onClick={() => void handleOpenStoryboard()}
                    >
                      {storyboardBusy ? '🎞️ 拆解分镜脚本中…' : '🎞️ 生成并查看漫画分镜画板'}
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>
        </aside>
      </div>

      {storyboard && (
        <div className="modal-backdrop" onClick={() => setStoryboard(null)}>
          <div className="modal wide" onClick={e => e.stopPropagation()}>
            <div className="modal-header">
              <div>
                <div className="modal-title">🎞️ 漫画分镜画板 — 《{storyboard.title}》</div>
                <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
                  来源：{storyboard.source === 'offline_template' ? '本地离线感官分镜模板' : storyboard.source} · 共 {storyboard.panels.length} 镜
                </div>
              </div>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <button
                  type="button"
                  className="btn btn-teal btn-sm"
                  disabled={mediaBusy !== null}
                  onClick={() => void handleRenderAllPanels()}
                >
                  {mediaBusy === 'all' ? '批量绘制分镜中…' : '✨ 一键渲染全部分镜图'}
                </button>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setStoryboard(null)}>
                  ✕
                </button>
              </div>
            </div>
            <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {storyboard.panels.map(p => {
                const panelAsset = mediaList.find(
                  m => m.kind === 'storyboard' && m.panelNo === p.panelNo
                );
                const panelBusy = mediaBusy === `panel-${p.panelNo}`;
                return (
                  <div key={p.panelNo} className="sec-card">
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6, gap: 8 }}>
                      <strong>第 {p.panelNo} 镜 · {p.shot}</strong>
                      <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                        <span className="mini-tag" style={{ color: 'var(--accent-amber)' }}>{p.mood}</span>
                        <button
                          type="button"
                          className="btn btn-sm"
                          disabled={mediaBusy !== null}
                          onClick={() =>
                            void handleGenerateMedia('storyboard', p.visualPrompt, p.panelNo)
                          }
                        >
                          {panelBusy ? '绘制中…' : panelAsset ? '🔄 重绘本镜' : '🖼️ 渲染本镜'}
                        </button>
                      </div>
                    </div>
                    {panelAsset && mediaUrls[panelAsset.id] && (
                      <div className="dream-cover-preview" style={{ marginBottom: 8 }}>
                        <img src={mediaUrls[panelAsset.id]} alt={`第 ${p.panelNo} 镜`} />
                      </div>
                    )}
                    <div style={{ fontSize: 12.5, color: 'var(--text-primary)', marginBottom: 4 }}>
                      🎬 <b>画面</b>：{p.visualPrompt}
                    </div>
                    <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
                      💬 <b>旁白/台词</b>：{p.narration}
                    </div>
                  </div>
                );
              })}
            </div>
            <div className="modal-footer">
              <button
                type="button"
                className="btn"
                onClick={() => {
                  navigator.clipboard?.writeText(storyboard.markdown);
                  onToast('分镜脚本 Markdown 已复制到剪贴板');
                }}
              >
                📋 复制 Markdown
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => {
                  onUpdateDream({
                    ...dream,
                    novelChapters: [
                      ...dream.novelChapters,
                      {
                        id: `ch_sb_${Date.now()}`,
                        title: `${storyboard.title} · 分镜脚本`,
                        body: storyboard.markdown,
                        createdAt: new Date().toISOString()
                      }
                    ]
                  });
                  onToast('已将分镜脚本沉淀为小说/衍生章节');
                  setStoryboard(null);
                }}
              >
                📖 存入衍生章节
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
