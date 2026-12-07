import {
  DreamRecordDto,
  EntityDto,
  ResonanceMatchDto,
  SensoryKey,
  SimilarDreamMatch,
  SquarePostDto
} from '../types/domain';
import { getActiveSensoryKeys } from './importParser';

/**
 * 纯规则本地相似梦计算（无 AI 向量时仍 100% 可用，上限 96%）。
 */
export function computeSimilarDreams(
  target: DreamRecordDto,
  allDreams: DreamRecordDto[],
  entities: EntityDto[]
): SimilarDreamMatch[] {
  const targetSensory = getActiveSensoryKeys(target.sensoryIntensities);
  const entityMap = new Map(entities.map(e => [e.id, e]));

  return allDreams
    .filter(other => other.id !== target.id)
    .map(other => {
      const sharedIds = (target.confirmedEntityIds || []).filter(id =>
        (other.confirmedEntityIds || []).includes(id)
      );
      const otherSensory = getActiveSensoryKeys(other.sensoryIntensities);
      const sharedSens = targetSensory.filter(s => otherSensory.includes(s));

      const score = Math.min(
        96,
        sharedIds.length * 28 + sharedSens.length * 9 + (target.dreamType === other.dreamType ? 10 : 0)
      );
      const sharedNames = sharedIds
        .map(id => entityMap.get(id)?.name)
        .filter((name): name is string => Boolean(name));

      return { dream: other, score, sharedNames };
    })
    .filter(item => item.score >= 30)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3);
}

/**
 * 端侧「共梦雷达」本地特征比对（只读取广场公开摘要，本地计算共鸣分，绝不回传本地库）。
 */
export function computeResonances(
  localDreams: DreamRecordDto[],
  squarePosts: SquarePostDto[]
): ResonanceMatchDto[] {
  const localSensory = new Set<SensoryKey>();
  const corpusParts: string[] = [];

  for (const d of localDreams) {
    getActiveSensoryKeys(d.sensoryIntensities).forEach(k => localSensory.add(k));
    corpusParts.push(`${d.title} ${d.rawContent}`);
  }
  const localText = corpusParts.join(' ');

  return squarePosts
    .map(post => {
      const sharedSensory = (post.sensoryKeys || []).filter(k => localSensory.has(k));
      const sharedMotifs = (post.motifs || []).filter(m => m && localText.includes(m));
      const score = Math.min(97, 52 + sharedSensory.length * 10 + sharedMotifs.length * 9);
      return { post, score, sharedSensory, sharedMotifs };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, 2);
}
