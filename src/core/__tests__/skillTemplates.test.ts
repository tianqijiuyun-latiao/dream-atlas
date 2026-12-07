import { describe, expect, it } from 'vitest';
import { CURATED_SKILL_TEMPLATES } from '../skillTemplates';
import { parseSkillMarkdown, serializeSkillToMarkdown } from '../skillMarkdown';

describe('CURATED_SKILL_TEMPLATES', () => {
  it('contains all 5 curated templates with unique ids, unique slugs, and required metadata', () => {
    expect(CURATED_SKILL_TEMPLATES).toHaveLength(5);

    const expectedIds = [
      'freudian-free-association',
      'dreamcore-liminal-writer',
      'lucid-sign-coach',
      'tarot-archetype-reader',
      'cinematic-storyboard-director'
    ];
    expect(CURATED_SKILL_TEMPLATES.map(t => t.id)).toEqual(expectedIds);

    const ids = new Set(CURATED_SKILL_TEMPLATES.map(t => t.id));
    const slugs = new Set(CURATED_SKILL_TEMPLATES.map(t => t.skill.slug));
    expect(ids.size).toBe(CURATED_SKILL_TEMPLATES.length);
    expect(slugs.size).toBe(CURATED_SKILL_TEMPLATES.length);

    for (const item of CURATED_SKILL_TEMPLATES) {
      expect(item.category.trim().length).toBeGreaterThan(0);
      expect(item.badge.trim().length).toBeGreaterThan(0);
      expect(item.skill.slug).toBe(item.id);
      expect(item.skill.name.trim().length).toBeGreaterThan(0);
      expect(item.skill.icon.trim().length).toBeGreaterThan(0);
      expect(item.skill.description.trim().length).toBeGreaterThan(0);
      expect(item.skill.systemPrompt.trim().length).toBeGreaterThan(0);
      expect(item.skill.starters.length).toBeGreaterThanOrEqual(2);
      for (const starter of item.skill.starters) {
        expect(starter.trim().length).toBeGreaterThan(0);
      }
    }

    const lucid = CURATED_SKILL_TEMPLATES.find(t => t.id === 'lucid-sign-coach')!;
    expect(lucid.category).toBe('清醒梦训练');
    expect(lucid.skill.icon).toBe('🌀');
    expect(lucid.skill.name).toBe('清醒梦兆教练');
    expect(lucid.skill.includeSleep).toBe(true);
    expect(lucid.skill.includeSeries).toBe(true);

    const director = CURATED_SKILL_TEMPLATES.find(t => t.id === 'cinematic-storyboard-director')!;
    expect(director.category).toBe('视觉分镜');
    expect(director.skill.icon).toBe('🎞️');
    expect(director.skill.name).toBe('电影分镜美术指导');
    expect(director.skill.includeSeries).toBe(true);
  });

  it('pre-computes standard SKILL.md markdownPreview and round-trips cleanly through parseSkillMarkdown', () => {
    for (const item of CURATED_SKILL_TEMPLATES) {
      const expectedMd = serializeSkillToMarkdown({
        slug: item.skill.slug ?? item.id,
        name: item.skill.name,
        icon: item.skill.icon,
        description: item.skill.description,
        systemPrompt: item.skill.systemPrompt,
        starters: item.skill.starters,
        includeSeries: item.skill.includeSeries,
        includeSleep: item.skill.includeSleep,
        allowActions: item.skill.allowActions,
        allowEntities: item.skill.allowEntities
      });

      expect(item.markdownPreview).toBe(expectedMd);
      expect(item.markdownPreview.startsWith('---\n')).toBe(true);

      const parsed = parseSkillMarkdown(item.markdownPreview);
      expect(parsed.slug).toBe(item.skill.slug);
      expect(parsed.name).toBe(item.skill.name);
      expect(parsed.icon).toBe(item.skill.icon);
      expect(parsed.description).toBe(item.skill.description);
      expect(parsed.systemPrompt).toBe(item.skill.systemPrompt.trim());
      expect(parsed.starters).toEqual(item.skill.starters);
      expect(parsed.includeSeries).toBe(item.skill.includeSeries);
      expect(parsed.includeSleep).toBe(item.skill.includeSleep);
      expect(parsed.allowActions).toBe(item.skill.allowActions);
      expect(parsed.allowEntities).toBe(item.skill.allowEntities);
    }
  });
});
