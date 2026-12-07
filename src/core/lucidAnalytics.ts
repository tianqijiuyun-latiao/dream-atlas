import {
  DreamRecordDto,
  EntityDto,
  SensoryKey,
  getSensoryMeta
} from '../types/domain';
import { getLocalIsoDate, shiftIsoDate } from './streak';

export type DreamSignCategory = 'location' | 'person' | 'symbol' | 'sensory' | 'emotion';

export interface DreamSignItem {
  id: string;
  label: string;
  category: DreamSignCategory;
  count: number;
  dreamIds: string[];
  avgLucidity: number;
  score: number;
  realityCheckTip: string;
}

export interface LucidityTrendPoint {
  label: string;
  totalCount: number;
  lucidCount: number;
  avgLucidity: number;
}

export interface LucidSummaryStats {
  totalDreams: number;
  lucidOrHighCount: number;
  lucidRatePercent: number;
  avgLucidity: number;
  signs: DreamSignItem[];
  trend: LucidityTrendPoint[];
}

interface SignAccumulator {
  id: string;
  label: string;
  category: DreamSignCategory;
  sensoryKey?: SensoryKey;
  dreamIds: string[];
  luciditySum: number;
  lucidHits: number;
}

const SENSORY_CHECK_TIPS: Record<SensoryKey, string> = {
  weightless: '出现失重、漂浮或坠落感时，试着轻轻跳起观察落地速度，并做一次「捏鼻闭气吸气」重力测试。',
  tactile: '当皮肤或指尖触感异常清晰或诡异时，用右手食指用力按压左手掌心，确认手指是否穿透掌心。',
  auditory: '听到突兀声响、回声或失真说话声时，立刻环顾四周定位声源，并按压掌心检查是否身处梦中。',
  olfactory: '闻到强烈或怀旧的特定气味时，停步做一次捏鼻吸气测试，观察周围光线与细节是否稳定。',
  gustatory: '尝到奇特或过度浓郁的味道时，用舌尖抵住上颚并连续两次观察眼前文字或物体边缘。',
  pain: '感到身体压迫、刺痛或紧绷时，先深呼吸稳定情绪，再轻按掌心或捏鼻吸气确认清醒状态。'
};

const CATEGORY_BASE_WEIGHT: Record<DreamSignCategory, number> = {
  location: 1.15,
  sensory: 1.15,
  symbol: 1.05,
  person: 1.0,
  emotion: 0.95
};

const ARCHITECTURAL_RE = /站|楼|门|廊|室|电梯|梯|桥|校|家|屋|建筑|空间|街|路|馆|店|医院|机场|地铁|车站|房间|隧道/;
const NATURE_WATER_RE = /海|湖|河|水|山|林|森林|岛|天|雨|雪|雾|沙滩/;
const SYMBOL_TECH_TIME_RE = /钟|表|镜|书|字|手机|屏幕|灯|开关|钥匙|门|电梯|文字/;
const HIGH_AROUSAL_EMOTION_RE = /焦虑|恐惧|紧张|害怕|慌|压抑|恐慌|追逐|不安|愤怒|绝望/;
const POSITIVE_AWE_EMOTION_RE = /兴奋|惊奇|自由|平静|开心|喜悦|愉悦|欣喜|敬畏|澄明/;

/**
 * Generates an actionable Chinese reality check cue tailored to the dream sign category and label.
 */
function buildRealityCheckTip(
  category: DreamSignCategory,
  label: string,
  sensoryKey?: SensoryKey
): string {
  if (category === 'sensory') {
    if (sensoryKey && SENSORY_CHECK_TIPS[sensoryKey]) {
      return SENSORY_CHECK_TIPS[sensoryKey];
    }
    return `当「${label}」感官信号异常放大时，立刻做一次捏鼻吸气和掌心按压测试，确认自己是否正在做梦。`;
  }

  if (category === 'location') {
    if (ARCHITECTURAL_RE.test(label)) {
      return `每当踏入「${label}」等相似空间或门口时，观察门牌文字移开视线再看一次是否变化。`;
    }
    if (NATURE_WATER_RE.test(label)) {
      return `身处「${label}」等开阔或水景环境时，观察水面反光与地平线是否扭曲，并低头数一次双手手指。`;
    }
    return `每当来到「${label}」或相似地点入口时，观察周围文字并移开视线回看一次，配合捏鼻吸气检验。`;
  }

  if (category === 'person') {
    return `每次见到「${label}」或想起对方时，回想「我是怎么来到这里的」，并低头确认双手手指数量。`;
  }

  if (category === 'symbol') {
    if (SYMBOL_TECH_TIME_RE.test(label)) {
      return `看到「${label}」时，连续读取两次数字或文字并试着拨动开关，检查是否出现异常变化。`;
    }
    return `每当遇到「${label}」这一意象时，用右手食指按压左手掌心并环顾环境，确认是否符合现实逻辑。`;
  }

  if (HIGH_AROUSAL_EMOTION_RE.test(label)) {
    return `察觉「${label}」情绪骤然升高时，先暂停行动深呼吸，捏住鼻子尝试吸气，避免被情绪卷入梦境。`;
  }
  if (POSITIVE_AWE_EMOTION_RE.test(label)) {
    return `涌现「${label}」感受时，立刻观察周围细节与身体重力感，借助现实检验顺势进入清醒梦。`;
  }
  return `每当「${label}」情绪明显浮现时，养成习惯立即做一次「数手指 + 捏鼻吸气」现实检验。`;
}

function resolveDreamDateIso(dream: DreamRecordDto): string {
  const raw = (dream.dreamDate || dream.createdAt.slice(0, 10)).trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : '';
}

function isLucidOrHigh(dream: DreamRecordDto): boolean {
  return dream.dreamType === 'lucid' || dream.lucidityScore >= 4;
}

function getWeekStartIso(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, d || 1));
  const day = dt.getUTCDay();
  const mondayOffset = day === 0 ? -6 : 1 - day;
  return shiftIsoDate(isoDate, mondayOffset);
}

function recordSignHit(
  map: Map<string, SignAccumulator>,
  id: string,
  label: string,
  category: DreamSignCategory,
  dream: DreamRecordDto,
  sensoryKey?: SensoryKey
): void {
  const existing = map.get(id);
  const lucidHit = isLucidOrHigh(dream) ? 1 : 0;
  if (existing) {
    existing.dreamIds.push(dream.id);
    existing.luciditySum += dream.lucidityScore;
    existing.lucidHits += lucidHit;
    return;
  }
  map.set(id, {
    id,
    label,
    category,
    sensoryKey,
    dreamIds: [dream.id],
    luciditySum: dream.lucidityScore,
    lucidHits: lucidHit
  });
}

function finalizeSign(acc: SignAccumulator): DreamSignItem {
  const count = acc.dreamIds.length;
  const avgLucidity = Number((acc.luciditySum / count).toFixed(1));
  const recurringMultiplier = count >= 2 ? 1.5 : 0.65;
  const categoryWeight = CATEGORY_BASE_WEIGHT[acc.category];
  const rawScore = (count * 12 + avgLucidity * 2 + acc.lucidHits * 2.5) * recurringMultiplier * categoryWeight;

  return {
    id: acc.id,
    label: acc.label,
    category: acc.category,
    count,
    dreamIds: acc.dreamIds,
    avgLucidity,
    score: Number(rawScore.toFixed(1)),
    realityCheckTip: buildRealityCheckTip(acc.category, acc.label, acc.sensoryKey)
  };
}

/**
 * Analyzes dream records and confirmed entities within an optional day window to extract
 * recurring dream signs, tailored reality-check cues, and weekly lucidity trends.
 */
export function analyzeLucidTraining(
  dreams: DreamRecordDto[],
  entities: EntityDto[],
  windowDays: number | null,
  todayIso: string = getLocalIsoDate()
): LucidSummaryStats {
  const cutoffIso =
    windowDays !== null ? shiftIsoDate(todayIso, -Math.max(0, windowDays - 1)) : null;

  const filteredDreams =
    cutoffIso === null
      ? dreams
      : dreams.filter(d => {
          const dateIso = resolveDreamDateIso(d);
          return Boolean(dateIso) && dateIso >= cutoffIso;
        });

  const totalDreams = filteredDreams.length;
  if (totalDreams === 0) {
    return {
      totalDreams: 0,
      lucidOrHighCount: 0,
      lucidRatePercent: 0,
      avgLucidity: 0,
      signs: [],
      trend: []
    };
  }

  let lucidOrHighCount = 0;
  let totalLucidity = 0;
  const entityMap = new Map(entities.map(e => [e.id, e]));
  const signMap = new Map<string, SignAccumulator>();
  const weekBuckets = new Map<
    string,
    { totalCount: number; lucidCount: number; luciditySum: number }
  >();

  for (const dream of filteredDreams) {
    const high = isLucidOrHigh(dream);
    if (high) lucidOrHighCount += 1;
    totalLucidity += dream.lucidityScore;

    const dateIso = resolveDreamDateIso(dream);
    if (dateIso) {
      const weekKey = getWeekStartIso(dateIso);
      const week = weekBuckets.get(weekKey) ?? {
        totalCount: 0,
        lucidCount: 0,
        luciditySum: 0
      };
      week.totalCount += 1;
      if (high) week.lucidCount += 1;
      week.luciditySum += dream.lucidityScore;
      weekBuckets.set(weekKey, week);
    }

    const seenEntities = new Set<string>();
    for (const entityId of dream.confirmedEntityIds) {
      if (seenEntities.has(entityId)) continue;
      seenEntities.add(entityId);
      const entity = entityMap.get(entityId);
      if (!entity) continue;
      recordSignHit(
        signMap,
        `entity:${entity.id}`,
        entity.name,
        entity.entityType,
        dream
      );
    }

    for (const [rawKey, intensity] of Object.entries(dream.sensoryIntensities)) {
      if (typeof intensity !== 'number' || intensity < 4) continue;
      const sensoryKey = rawKey as SensoryKey;
      const meta = getSensoryMeta(sensoryKey);
      recordSignHit(
        signMap,
        `sensory:${sensoryKey}`,
        meta.label,
        'sensory',
        dream,
        sensoryKey
      );
    }

    const seenEmotions = new Set<string>();
    for (const rawTag of dream.emotionTags) {
      const tag = rawTag.trim();
      if (!tag || seenEmotions.has(tag)) continue;
      seenEmotions.add(tag);
      recordSignHit(signMap, `emotion:${tag}`, tag, 'emotion', dream);
    }
  }

  const allSigns = Array.from(signMap.values())
    .map(finalizeSign)
    .sort((a, b) => b.score - a.score || b.count - a.count || a.label.localeCompare(b.label));

  const recurringSigns = allSigns.filter(s => s.count >= 2);
  const signs =
    recurringSigns.length > 0 && totalDreams >= 4
      ? recurringSigns.slice(0, 12)
      : allSigns.slice(0, 10);

  const trend: LucidityTrendPoint[] = Array.from(weekBuckets.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([weekStartIso, bucket]) => ({
      label: `${weekStartIso.slice(5, 7)}/${weekStartIso.slice(8, 10)}`,
      totalCount: bucket.totalCount,
      lucidCount: bucket.lucidCount,
      avgLucidity: Number((bucket.luciditySum / bucket.totalCount).toFixed(1))
    }));

  return {
    totalDreams,
    lucidOrHighCount,
    lucidRatePercent: Math.round((lucidOrHighCount / totalDreams) * 100),
    avgLucidity: Number((totalLucidity / totalDreams).toFixed(1)),
    signs,
    trend
  };
}
