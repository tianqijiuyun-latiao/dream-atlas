import { DreamRecordDto } from '../types/domain';

export function normalizeDreamTitle(title: string): string {
  return title.trim().toLowerCase();
}

export function findDuplicateDream(
  title: string,
  allDreams: DreamRecordDto[],
  excludeId?: string
): DreamRecordDto | null {
  const norm = normalizeDreamTitle(title);
  if (!norm) return null;
  return (
    allDreams.find(d => d.id !== excludeId && normalizeDreamTitle(d.title) === norm) ?? null
  );
}

export function suggestUniqueDreamTitle(
  title: string,
  allDreams: DreamRecordDto[],
  excludeId?: string
): string {
  const trimmed = title.trim();
  if (!trimmed) return '';
  const base = trimmed.replace(/\s*\(\d+\)$/, '').trim() || trimmed;
  let n = 2;
  while (n < 999) {
    const candidate = `${base} (${n})`;
    if (!findDuplicateDream(candidate, allDreams, excludeId)) {
      return candidate;
    }
    n += 1;
  }
  return `${base} (${Date.now() % 1000})`;
}
