import { SensoryKey, SensoryMap } from '../types/domain';

const VALID_SENSORY_KEYS = new Set<SensoryKey>([
  'tactile',
  'gustatory',
  'olfactory',
  'auditory',
  'weightless',
  'pain'
]);

/**
 * 批量文本粘贴拆分：以独立分隔行 `---` 切分多段梦境碎片，过滤空白段。
 */
export function splitBatchPaste(raw: string): string[] {
  if (!raw || !raw.trim()) return [];
  const normalized = raw.replace(/\r\n/g, '\n');
  return normalized
    .split(/\n-{3,}\n/)
    .map(seg => seg.trim())
    .filter(Boolean);
}

/**
 * 兼容旧版数组格式（["tactile", "auditory"]）与新版强度对象格式（{ tactile: 5 }），
 * 对齐 docs/04-detailed-design.md 第 2.5 节历史兼容规则。
 */
export function normalizeSensoryMap(input: unknown): SensoryMap {
  if (!input) return {};
  if (Array.isArray(input)) {
    const map: SensoryMap = {};
    for (const item of input) {
      if (typeof item === 'string' && VALID_SENSORY_KEYS.has(item as SensoryKey)) {
        map[item as SensoryKey] = 3;
      }
    }
    return map;
  }
  if (typeof input === 'object') {
    const map: SensoryMap = {};
    for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
      if (VALID_SENSORY_KEYS.has(k as SensoryKey) && typeof v === 'number' && v >= 1 && v <= 5) {
        map[k as SensoryKey] = Math.round(v) as 1 | 2 | 3 | 4 | 5;
      }
    }
    return map;
  }
  return {};
}

export function getActiveSensoryKeys(map: SensoryMap | undefined): SensoryKey[] {
  if (!map) return [];
  return (Object.keys(map) as SensoryKey[]).filter(k => (map[k] ?? 0) > 0);
}
