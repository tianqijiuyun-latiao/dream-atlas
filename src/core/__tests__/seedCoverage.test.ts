import { describe, expect, it } from 'vitest';
import { createInitialVaultState } from '../../services/seedData';
import { DreamType, EntityType, SensoryKey, TransitionType } from '../../types/domain';

function charFourGrams(text: string): Set<string> {
  const clean = text.replace(/\s+/g, '');
  const grams = new Set<string>();
  for (let i = 0; i <= clean.length - 4; i++) {
    grams.add(clean.slice(i, i + 4));
  }
  return grams;
}

describe('comprehensive non-homogenized seed dataset', () => {
  const vault = createInitialVaultState();

  it('contains 10 dreams, each strictly >= 1000 characters', () => {
    expect(vault.dreams).toHaveLength(10);
    for (const d of vault.dreams) {
      expect(d.rawContent.trim().length, `${d.id} (${d.title}) too short`).toBeGreaterThanOrEqual(
        1000
      );
    }
  });

  it('covers every dreamType, status, dateType, lucidity, sensory, transition, and entityType', () => {
    const dreamTypes = new Set(vault.dreams.map(d => d.dreamType));
    (['normal', 'vivid', 'lucid', 'nightmare', 'recurring'] as DreamType[]).forEach(t =>
      expect(dreamTypes.has(t), `missing dreamType: ${t}`).toBe(true)
    );

    const statuses = new Set(vault.dreams.map(d => d.status));
    expect(statuses.has('draft')).toBe(true);
    expect(statuses.has('organized')).toBe(true);
    expect(vault.dreams.some(d => d.status === 'draft' && d.title === '')).toBe(true);
    expect(vault.dreams.some(d => d.status === 'draft' && d.title.length > 0)).toBe(true);

    const dateTypes = new Set(vault.dreams.map(d => d.dateType));
    expect(dateTypes.has('exact')).toBe(true);
    expect(dateTypes.has('fuzzy')).toBe(true);

    const lucidities = new Set(vault.dreams.map(d => d.lucidityScore));
    [1, 2, 3, 4, 5].forEach(score =>
      expect(lucidities.has(score as 1 | 2 | 3 | 4 | 5), `missing lucidity ${score}`).toBe(true)
    );

    const sensories = new Set<SensoryKey>();
    for (const d of vault.dreams) {
      for (const k of Object.keys(d.sensoryIntensities) as SensoryKey[]) {
        sensories.add(k);
      }
    }
    (['tactile', 'gustatory', 'olfactory', 'auditory', 'weightless', 'pain'] as SensoryKey[]).forEach(
      sk => expect(sensories.has(sk), `missing sensory ${sk}`).toBe(true)
    );

    const transitions = new Set<TransitionType>();
    for (const d of vault.dreams) {
      for (const act of d.acts) {
        transitions.add(act.transitionType);
      }
    }
    (['自然过渡', '场景突跳', '感官骤变', '清醒觉醒'] as TransitionType[]).forEach(tr =>
      expect(transitions.has(tr), `missing transition ${tr}`).toBe(true)
    );

    const entityTypes = new Set(vault.entities.map(e => e.entityType));
    (['person', 'location', 'symbol'] as EntityType[]).forEach(et =>
      expect(entityTypes.has(et), `missing entityType ${et}`).toBe(true)
    );
    expect(vault.entities.some(e => e.isRealWorld)).toBe(true);
    expect(vault.entities.some(e => !e.isRealWorld)).toBe(true);

    expect(vault.series.length).toBeGreaterThanOrEqual(3);
    const relTypes = new Set((vault.dreamRelations ?? []).map(r => r.relationType));
    ['sequel', 'same_location', 'same_person', 'similar_vibe', 'shared_sensory'].forEach(rt =>
      expect(relTypes.has(rt), `missing relationType ${rt}`).toBe(true)
    );
    expect(vault.desensitizeRules.length).toBeGreaterThanOrEqual(3);
    expect(vault.dreams.some(d => d.isPublic)).toBe(true);
    expect(vault.dreams.some(d => !d.isPublic)).toBe(true);
    expect(vault.squarePosts.length).toBeGreaterThanOrEqual(4);
  });

  it('has near-zero pairwise text similarity across all 10 dreams (zero homogenization)', () => {
    const sets = vault.dreams.map(d => charFourGrams(d.rawContent));
    let maxJaccard = 0;
    for (let i = 0; i < sets.length; i++) {
      for (let j = i + 1; j < sets.length; j++) {
        let intersection = 0;
        for (const g of sets[i]) {
          if (sets[j].has(g)) intersection++;
        }
        const union = sets[i].size + sets[j].size - intersection;
        const jaccard = union > 0 ? intersection / union : 0;
        if (jaccard > maxJaccard) maxJaccard = jaccard;
      }
    }
    expect(maxJaccard).toBeLessThan(0.08);
  });
});
