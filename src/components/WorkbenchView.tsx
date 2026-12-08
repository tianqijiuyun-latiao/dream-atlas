import React, { useEffect, useMemo, useRef, useState } from 'react';
import { getDreamAura } from '../core/aura';
import { normalizeDreamTitle } from '../core/dreamTitle';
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
import { AmbientSoundPopover } from './workbench/AmbientSoundPopover';
import { StoryboardModal } from './workbench/StoryboardModal';
import { WorkbenchAiChatTab } from './workbench/WorkbenchAiChatTab';
import { StorySession, WorkbenchDerivativeTab } from './workbench/WorkbenchDerivativeTab';
import { WorkbenchEntitiesTab } from './workbench/WorkbenchEntitiesTab';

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

  // 梦境视觉生图 & 分镜画板状态
  const [mediaList, setMediaList] = useState<DreamMediaDto[]>([]);
  const [mediaUrls, setMediaUrls] = useState<Record<string, string>>({});
  const [coverPromptDraft, setCoverPromptDraft] = useState('');
  const [imageModelDraft, setImageModelDraft] = useState('');
  const [mediaBusy, setMediaBusy] = useState<string | null>(null);

  const aura = getDreamAura(dream);
  const titleObj = getDreamDisplayTitle(dream);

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

  const allDreamsRef = useRef(allDreams);
  allDreamsRef.current = allDreams;

  const otherTitleMap = useMemo(() => {
    const map = new Map<string, DreamRecordDto>();
    for (const d of allDreamsRef.current) {
      if (d.id === dream.id) continue;
      const norm = normalizeDreamTitle(d.title);
      if (norm && !map.has(norm)) {
        map.set(norm, d);
      }
    }
    return map;
  }, [dream.id, allDreams.length]);

  const duplicateTitleDream = useMemo(() => {
    const norm = normalizeDreamTitle(titleDraft);
    return norm ? otherTitleMap.get(norm) ?? null : null;
  }, [titleDraft, otherTitleMap]);

  const suggestedUniqueTitle = useMemo(() => {
    if (!duplicateTitleDream) return '';
    const trimmed = titleDraft.trim();
    if (!trimmed) return '';
    const base = trimmed.replace(/\s*\(\d+\)$/, '').trim() || trimmed;
    let n = 2;
    while (n < 999) {
      const candidate = `${base} (${n})`;
      if (!otherTitleMap.has(normalizeDreamTitle(candidate))) {
        return candidate;
      }
      n += 1;
    }
    return `${base} (${Date.now() % 1000})`;
  }, [duplicateTitleDream, titleDraft, otherTitleMap]);

  useEffect(() => {
    setRelTargetId(prev =>
      prev && prev !== dream.id && allDreamsRef.current.some(d => d.id === prev) ? prev : ''
    );
  }, [dream.id, allDreams.length]);

  const confirmedEntitiesKey = dream.confirmedEntityIds.join(',');
  useEffect(() => {
    if (!isTauriRuntime()) {
      setHybridSimilar([]);
      return;
    }
    let active = true;
    const timer = window.setTimeout(() => {
      void bridge.findSimilarDreamsHybrid(dream.id).then(res => {
        if (active && res.ok && res.data) {
          setHybridSimilar(res.data);
        }
      });
    }, 250);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [dream.id, confirmedEntitiesKey]);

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
          <AmbientSoundPopover />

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
                  const norm = normalizeDreamTitle(val);
                  if (!norm || !otherTitleMap.has(norm)) {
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
              <WorkbenchEntitiesTab
                dream={dream}
                allDreams={allDreams}
                entities={entities}
                series={series}
                dreamRelations={dreamRelations}
                hybridSimilar={hybridSimilar}
                aiBusy={aiBusy}
                manualEntType={manualEntType}
                manualEntName={manualEntName}
                newSeriesName={newSeriesName}
                relTargetId={relTargetId}
                relType={relType}
                onChangeManualEntType={setManualEntType}
                onChangeManualEntName={setManualEntName}
                onChangeNewSeriesName={setNewSeriesName}
                onChangeRelTargetId={setRelTargetId}
                onChangeRelType={setRelType}
                onUpdateDream={onUpdateDream}
                onAddManualEntity={onAddManualEntity}
                onUnlinkEntity={onUnlinkEntity}
                onRunAiExtract={onRunAiExtract}
                onAcceptAiCandidate={onAcceptAiCandidate}
                onRejectAiCandidate={onRejectAiCandidate}
                onCreateSeriesForDream={onCreateSeriesForDream}
                onOpenEntityInAtlas={onOpenEntityInAtlas}
                onOpenDream={onOpenDream}
                onOpenStoryBible={onOpenStoryBible}
                onAddDreamRelation={onAddDreamRelation}
                onDeleteDreamRelation={onDeleteDreamRelation}
              />
            )}

            {inspectorTab === 'ai' && (
              <WorkbenchAiChatTab
                dream={dream}
                titleText={titleObj.text}
                aiMode={aiMode}
                aiBusy={aiBusy}
                aiPerspective={aiPerspective}
                chatInput={chatInput}
                onChangePerspective={setAiPerspective}
                onChangeChatInput={setChatInput}
                onSendAiChat={onSendAiChat}
                onOpenSettings={onOpenSettings}
              />
            )}

            {inspectorTab === 'derive' && (
              <WorkbenchDerivativeTab
                dream={dream}
                aiMode={aiMode}
                storySession={storySession}
                storyBusy={storyBusy}
                activeChoices={activeChoices}
                customStoryAction={customStoryAction}
                onChangeCustomStoryAction={setCustomStoryAction}
                onStartTheatre={() => void startTheatre()}
                onAdvanceChoice={idx => void advanceChoice(idx)}
                onAdvanceCustomStory={() => void advanceCustomStory()}
                onSaveNovelChapter={saveNovelChapter}
                coverMedia={coverMedia}
                coverDataUrl={coverMedia ? mediaUrls[coverMedia.id] : undefined}
                coverPromptDraft={coverPromptDraft}
                imageModelDraft={imageModelDraft}
                mediaBusy={mediaBusy}
                storyboardBusy={storyboardBusy}
                onChangePrompt={setCoverPromptDraft}
                onChangeModel={setImageModelDraft}
                onGenerateCover={() => void handleGenerateMedia('cover', coverPromptDraft)}
                onDeleteMedia={id => void handleDeleteMedia(id)}
                onOpenPoster={onOpenPoster}
                onOpenStoryboard={() => void handleOpenStoryboard()}
              />
            )}
          </div>
        </aside>
      </div>

      <StoryboardModal
        dream={dream}
        storyboard={storyboard}
        mediaList={mediaList}
        mediaUrls={mediaUrls}
        mediaBusy={mediaBusy}
        onClose={() => setStoryboard(null)}
        onRenderPanel={(panelNo, visualPrompt) =>
          void handleGenerateMedia('storyboard', visualPrompt, panelNo)
        }
        onRenderAllPanels={() => void handleRenderAllPanels()}
        onSaveAsChapter={(chapterTitle, body) => {
          onUpdateDream({
            ...dream,
            novelChapters: [
              ...dream.novelChapters,
              {
                id: `ch_sb_${Date.now()}`,
                title: chapterTitle,
                body,
                createdAt: new Date().toISOString()
              }
            ]
          });
          onToast('已将分镜脚本沉淀为小说/衍生章节');
          setStoryboard(null);
        }}
        onToast={onToast}
      />
    </>
  );
};
