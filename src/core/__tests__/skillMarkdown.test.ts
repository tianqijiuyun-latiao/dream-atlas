import { describe, expect, it } from 'vitest';
import {
  DEFAULT_BUILTIN_SKILLS,
  parseSkillMarkdown,
  serializeSkillToMarkdown
} from '../skillMarkdown';

describe('skillMarkdown codec', () => {
  it('round-trips a Dream Atlas skill via SKILL.md faithfully', () => {
    const original = DEFAULT_BUILTIN_SKILLS.find(s => s.id === 'worldbuilder')!;
    const md = serializeSkillToMarkdown(original);
    const parsed = parseSkillMarkdown(md);

    expect(parsed.slug).toBe('worldbuilder');
    expect(parsed.name).toBe('世界观编剧');
    expect(parsed.icon).toBe('🎬');
    expect(parsed.includeSeries).toBe(true);
    expect(parsed.includeSleep).toBe(false);
    expect(parsed.allowActions).toBe(true);
    expect(parsed.allowEntities).toBe(false);
    expect(parsed.starters).toEqual(original.starters);
    expect(parsed.systemPrompt).toContain('Story Bible');
  });

  it('imports an external GitHub agentskills.io SKILL.md cleanly', () => {
    const external = `---
name: carl-jung-dream-analysis
description: Explore dreams through Jungian archetypes, shadow work, and compensation.
license: MIT
---

# Jungian Dream Guide

1. Identify persona and shadow motifs in the dream.
2. Ask one gentle reflective question without diagnosing.
`;
    const parsed = parseSkillMarkdown(external);
    expect(parsed.slug).toBe('carl-jung-dream-analysis');
    expect(parsed.name).toBe('Jungian Dream Guide');
    expect(parsed.icon).toBe('🧩');
    expect(parsed.description).toContain('Jungian archetypes');
    expect(parsed.systemPrompt).toContain('Identify persona and shadow motifs');
    expect(parsed.includeSeries).toBe(false);
    expect(parsed.allowActions).toBe(false);
  });

  it('falls back safely on plain Markdown without YAML frontmatter', () => {
    const plain = `# 赛博塔罗解析\n\n抽一张大阿卡纳意象映射梦境转折。`;
    const parsed = parseSkillMarkdown(plain);
    expect(parsed.name).toBe('赛博塔罗解析');
    expect(parsed.systemPrompt).toContain('抽一张大阿卡纳意象');
  });
});
