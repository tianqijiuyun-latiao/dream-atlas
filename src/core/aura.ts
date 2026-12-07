import { DreamRecordDto } from '../types/domain';

export interface MoodAura {
  label: string;
  accent: string;
  stops: [string, string, string];
  gradient: string;
}

/**
 * 动态 Mood Aura 情绪光晕映射（按 docs/05-ui-ux-design-spec.md 优先级执行）:
 * lucid -> nightmare -> fuzzy -> recurring -> default vivid/normal
 */
export function getDreamAura(
  dream: Pick<DreamRecordDto, 'dreamType' | 'dateType'>
): MoodAura {
  if (dream.dreamType === 'lucid') {
    return {
      label: '极光清醒场',
      accent: '#38e2c7',
      stops: ['#103b4a', '#1b4f72', '#2b8a82'],
      gradient: 'linear-gradient(135deg, #0f3847 0%, #1d587a 52%, #248a7e 100%)'
    };
  }
  if (dream.dreamType === 'nightmare') {
    return {
      label: '绯红暗雾场',
      accent: '#f472b6',
      stops: ['#2a1026', '#4a1738', '#6b2042'],
      gradient: 'linear-gradient(135deg, #270e23 0%, #4b1739 52%, #6d2144 100%)'
    };
  }
  if (dream.dateType === 'fuzzy') {
    return {
      label: '琥珀记忆场',
      accent: '#f5b971',
      stops: ['#352414', '#58381d', '#7d4e24'],
      gradient: 'linear-gradient(135deg, #312012 0%, #57361b 52%, #7d4e23 100%)'
    };
  }
  if (dream.dreamType === 'recurring') {
    return {
      label: '星轨连续场',
      accent: '#b08eff',
      stops: ['#1e1846', '#33256d', '#49338c'],
      gradient: 'linear-gradient(135deg, #1b1540 0%, #32246b 55%, #4a3590 100%)'
    };
  }
  return {
    label: '深海拟真场',
    accent: '#7e94ff',
    stops: ['#121d42', '#1d3269', '#254b8a'],
    gradient: 'linear-gradient(135deg, #121c40 0%, #1d336b 55%, #264e8c 100%)'
  };
}
