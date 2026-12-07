import { getLocalIsoDate, shiftIsoDate } from '../core/streak';
import demoSeed from '../data/demoSeedDreams.json';
import {
  AiChatMessage,
  DateType,
  DreamActDto,
  DreamRecordDto,
  DreamStatus,
  DreamType,
  EntityType,
  RealityLogDto,
  SensoryKey,
  SensoryMap,
  StoryBranchTree,
  TransitionType,
  VaultState
} from '../types/domain';

export const STORY_TREES: Record<string, StoryBranchTree> = {
  d1: {
    startNode: 'n0',
    nodes: {
      n0: {
        text: '你没有踏上那列空车，而是赤脚踩着冰凉的水渍走向站台尽头的 @黑衣列车员。海水漫过脚踝，咸腥味越来越浓，列车员抬头看了你一眼：“你居然记得上次来过这里？”',
        choices: [
          { label: '追问他：“这班车到底开往我潜意识里的哪里？”', next: 'n1a' },
          { label: '利用清醒度，伸手触碰玻璃站台外的深海气泡', next: 'n1b' },
          { label: '转身跑回 [[无尽楼梯]]，看看老屋地下室变成什么了', next: 'n1c' }
        ]
      },
      n1a: {
        text: '列车员从怀里掏出一张泛黄的硬纸车票，票面上写着“2024-11-12 -> 未命名站”。他说：“这不是去未来的车，是专门打捞你半夜忘记的旧记忆的。”',
        choices: [
          { label: '接过车票，登上最后一节车厢', next: 'n2a' },
          { label: '把车票折成纸船放进海水里', next: 'n2b' }
        ]
      },
      n1b: {
        text: '你的指尖穿过冰冷的玻璃壁，居然没有破碎，而是像伸进一层温热的果冻。站台外游过的不是鱼，而是一群发光的旧日画面碎片——你认出了童年院子里的金色雨滴。',
        choices: [
          { label: '抓起其中一块发光碎片带走', next: 'n2a' },
          { label: '纵身跳出玻璃壁，在深海里飞行', next: 'n2b' }
        ]
      },
      n1c: {
        text: '你跑回 [[无尽楼梯]]，发现台阶正在向上生长成一座透明螺旋塔。头顶那扇铁门缝里透出了清晨现实世界的微光。',
        choices: [
          { label: '推开铁门回到现实，把这一幕记下来', next: 'n2b' }
        ]
      },
      n2a: {
        text: '车门缓缓合上，列车启动时没有轰鸣，只有细碎的海浪声。你知道，下一次再回到 [[玻璃车站]] 时，故事会直接从这一站继续。',
        choices: []
      },
      n2b: {
        text: '整座海底站台化作柔和的蓝绿色星尘向上浮升，失重感温柔地托住你的后背。你在意识最清澈的一刻主动睁开眼，把这段余韵留在了今天。',
        choices: []
      }
    }
  },
  d3: {
    startNode: 'n0',
    nodes: {
      n0: {
        text: '你顺着 [[无尽商场]] 的上升气流稳稳停在 [[玻璃穹顶]] 下方半米处。俯瞰下方，交错的自动扶梯像一座巨大的机械琴弦。',
        choices: [
          { label: '试着用手推开顶部玻璃穹顶，飞出商场外看看', next: 'n1a' },
          { label: '降落到从未去过的负三层黑色店铺门口', next: 'n1b' }
        ]
      },
      n1a: {
        text: '穹顶像水幕一样被你掀开，外面是一片悬浮着发光岛屿的暮紫色天空。你的飞行速度瞬间快了一倍。',
        choices: []
      },
      n1b: {
        text: '负三层的橱窗里摆满了会呼吸的沙漏，店门口挂着牌子：“所有醒后忘记的梦都暂存在此”。',
        choices: []
      }
    }
  }
};

export function createInitialVaultState(): VaultState {
  const now = '2026-12-03T08:00:00.000Z';
  const today = getLocalIsoDate();
  const sampleLogs: RealityLogDto[] = [
    { logDate: shiftIsoDate(today, -1), dreamRecallState: 'vague', sleepQuality: 3, stressLevel: null, physioTags: ['微醺/咖啡'], notes: '昨晚喝了茶，浅睡但记下了一点片段' },
    { logDate: shiftIsoDate(today, -2), dreamRecallState: 'dreamed', sleepQuality: 5, stressLevel: null, physioTags: ['放松'], notes: '连续梦续上了！' },
    { logDate: shiftIsoDate(today, -3), dreamRecallState: 'none', sleepQuality: 4, stressLevel: null, physioTags: ['午睡'], notes: '无梦安眠' },
    { logDate: shiftIsoDate(today, -4), dreamRecallState: 'dreamed', sleepQuality: 4, stressLevel: null, physioTags: [], notes: '清晨醒来触感很清晰' },
    { logDate: shiftIsoDate(today, -5), dreamRecallState: 'vague', sleepQuality: 3, stressLevel: null, physioTags: ['熬夜'], notes: '睡前看了会儿工作消息，片段有点散' },
    { logDate: shiftIsoDate(today, -6), dreamRecallState: 'none', sleepQuality: 5, stressLevel: null, physioTags: ['运动放松'], notes: '一觉到天亮，清晨精神很好' },
    { logDate: shiftIsoDate(today, -7), dreamRecallState: 'dreamed', sleepQuality: 4, stressLevel: null, physioTags: ['放松'], notes: '早睡，隐约记得旧车站的轮廓' }
  ];

  const dreams: DreamRecordDto[] = demoSeed.dreams.map(d => {
    const acts: DreamActDto[] = (d.acts ?? []).map(a => ({
      id: a.id,
      dreamId: d.id,
      actOrder: a.actOrder,
      title: a.title,
      transitionType: a.transitionType as TransitionType,
      content: a.content
    }));
    const aiChat: AiChatMessage[] = (d.aiChat ?? []).map(m => ({
      role: m.role as 'user' | 'ai',
      text: m.text,
      perspective: m.perspective as AiChatMessage['perspective'],
      ts: m.ts
    }));
    return {
      id: d.id,
      title: d.title,
      rawContent: d.rawContent,
      acts,
      dateType: d.dateType as DateType,
      dreamDate: d.dreamDate,
      fuzzyEra: d.fuzzyEra,
      eraOrder: d.eraOrder,
      eraLabel: d.eraLabel,
      dreamType: d.dreamType as DreamType,
      lucidityScore: d.lucidityScore as 1 | 2 | 3 | 4 | 5,
      sensoryIntensities: d.sensoryIntensities as SensoryMap,
      emotionTags: [...d.emotionTags],
      realityAnchor: d.realityAnchor,
      status: d.status as DreamStatus,
      sourceLabel: d.sourceLabel,
      audioPath: null,
      seriesId: d.seriesId,
      isPublic: d.isPublic,
      publicPostId: d.publicPostId,
      confirmedEntityIds: [...d.confirmedEntityIds],
      aiSuggestions: [],
      aiChat,
      novelChapters: [],
      createdAt: now,
      updatedAt: now
    };
  });

  return {
    theme: 'starlight',
    aiMode: 'offline',
    heroCollapsed: false,
    celebrationEnabled: true,
    realityLogs: sampleLogs,
    celebratedMilestones: [],
    desensitizeRules: demoSeed.desensitizeRules.map(r => ({ ...r })),
    series: demoSeed.series.map(s => ({ ...s })),
    dreamRelations: demoSeed.dreamRelations.map(r => ({
      ...r,
      similarityScore: 1,
      source: 'manual',
      status: 'confirmed',
      createdAt: now
    })),
    entities: demoSeed.entities.map(e => ({
      ...e,
      entityType: e.entityType as EntityType,
      aliases: [...e.aliases]
    })),
    dreams,
    squarePosts: demoSeed.squarePosts.map(p => ({
      ...p,
      sensoryKeys: p.sensoryKeys as SensoryKey[],
      lucidity: p.lucidity as 1 | 2 | 3 | 4 | 5
    }))
  };
}
