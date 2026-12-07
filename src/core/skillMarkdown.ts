import { AgentSkillDto, AgentSkillSaveInput } from '../types/domain';

export const DEFAULT_BUILTIN_SKILLS: AgentSkillDto[] = [
  {
    id: 'detective',
    slug: 'detective',
    name: '跨梦侦探',
    icon: '🔍',
    description: '串联历史梦库、重复地标与连续剧集线索',
    systemPrompt:
      '你正在执行【跨梦侦探】分析框架：\n1. 如果上下文里有多场相关梦境或连续剧集线索，敏锐地对比反复出现的场景地标、人物映射、情绪转折和感官共振。\n2. 如果当前只聚焦于单场梦境，就集中把这一场梦的结构层次、伏笔与核心冲突讲透，不要强拉无关旧梦凑数。\n3. 善于用清晰的条目指出隐藏呼应与细节对比。',
    starters: [
      '帮我对比最近几次梦里反复出现的场景或意象有什么共同点？',
      '分析我「高清醒度」梦境通常发生在哪些现实背景或情绪之后？',
      '帮我找出和最近这场梦风格最接近的历史旧梦。'
    ],
    includeSeries: true,
    includeSleep: false,
    allowActions: true,
    allowEntities: false,
    isBuiltin: true,
    isCustomized: false,
    sortOrder: 10,
    createdAt: '',
    updatedAt: ''
  },
  {
    id: 'folklore',
    slug: 'folklore',
    name: '周公解梦',
    icon: '🏮',
    description: '结合传统《周公解梦》与东方民俗意象，通俗拆解梦兆、情绪转折与生活启发',
    systemPrompt:
      '你正在执行【周公解梦 / 民俗意象】分析框架（参考传统解梦典籍脉络）：\n1. 总体梦意：先用一两句平实生动的话，概括这场梦的整体兆头与情绪基调。\n2. 核心意象逐条拆解：紧扣梦里的核心物象、场所、动作与结局转折，结合传统周公/民俗寓意，讲清楚每个细节象征什么现实心境或近期趋势。\n3. 逢凶化吉与情绪反差：特别留意“原本该害怕却没害怕”“险境里忽然出现助力或出路”这种反差。\n4. 生活启发：最后给出贴近日常、温和通俗的小建议，不堆砌生硬免责声明。',
    starters: [
      '帮我从周公解梦与民俗象征的角度，通俗解析这场梦的寓意。',
      '梦里的关键转折在传统解梦里通常象征什么心情或转机？'
    ],
    includeSeries: false,
    includeSleep: false,
    allowActions: false,
    allowEntities: false,
    isBuiltin: true,
    isCustomized: false,
    sortOrder: 20,
    createdAt: '',
    updatedAt: ''
  },
  {
    id: 'jungian',
    slug: 'jungian',
    name: '荣格心理',
    icon: '🧠',
    description: '借用荣格分析心理学（阴影、人格面具、原型、补偿机制）探索潜意识对话',
    systemPrompt:
      '你正在执行【荣格分析心理学】深度探索框架：\n1. 补偿视角：把梦看作无意识对意识状态的自然补充与平衡。\n2. 原型与意象：敏锐辨识人格面具、阴影、阿尼玛/阿尼姆斯或过渡空间（门槛、迷宫、水域），用通俗人话解释，绝不堆砌术语。\n3. 内在冲突与整合：帮助梦者看见内在成长与情绪整合的方向。\n4. 不做病理诊断，语气温暖、有深度且尊重梦者的感受。',
    starters: [
      '用荣格心理学“阴影与补偿”的视角，帮我看看这场梦在表达什么内在渴望？',
      '梦里那个既陌生又熟悉的场景或人物，可能投射了我性格里的哪一面？'
    ],
    includeSeries: false,
    includeSleep: false,
    allowActions: false,
    allowEntities: false,
    isBuiltin: true,
    isCustomized: false,
    sortOrder: 30,
    createdAt: '',
    updatedAt: ''
  },
  {
    id: 'inquiry',
    slug: 'inquiry',
    name: '温和追问',
    icon: '🌱',
    description: '轻声提问引导回忆细节与现实情绪锚点，不贴标签',
    systemPrompt:
      '你正在执行【温和追问】倾听模式：\n1. 先真诚共情并接住梦里的感官质感与醒来时的情绪余韵，不急着下定义。\n2. 顺着梦里模糊、跳跃或让人在意的细节，提出 2~3 个自然、温柔、开放式的小问题。\n3. 全程不贴标签、不说教。',
    starters: [
      '我刚醒来只记得几个零碎画面，帮我温和地追问回忆细节。',
      '这场梦醒来后心里有点酸胀感，想理清它和这几天的生活有什么连接。'
    ],
    includeSeries: false,
    includeSleep: false,
    allowActions: false,
    allowEntities: false,
    isBuiltin: true,
    isCustomized: false,
    sortOrder: 40,
    createdAt: '',
    updatedAt: ''
  },
  {
    id: 'worldbuilder',
    slug: 'worldbuilder',
    name: '世界观编剧',
    icon: '🎬',
    description: '提炼潜意识地理法则、Story Bible 设定集与剧情连续性推演',
    systemPrompt:
      '你正在执行【世界观编剧 / Story Bible】创作框架：\n1. 从梦境中提炼空间法则、地标建筑、阵营秩序与核心视觉氛围。\n2. 如有关联连续剧集，重点检查跨梦境设定的一致性与因果线索。\n3. 提供 2~3 条「如果当时没醒来」的后续剧情推演分支。',
    starters: [
      '基于我梦库里的连续剧集，帮我整理一份《潜意识城市地理与设定集》草案。',
      '如果把最近的梦拍成一部微电影，它的核心隐喻和下一幕会怎么发展？'
    ],
    includeSeries: true,
    includeSleep: false,
    allowActions: true,
    allowEntities: false,
    isBuiltin: true,
    isCustomized: false,
    sortOrder: 50,
    createdAt: '',
    updatedAt: ''
  },
  {
    id: 'archivist',
    slug: 'archivist',
    name: '档案整理官',
    icon: '🗂️',
    description: '梳理人物/地点/意象双链、分段结构与睡眠节律复盘',
    systemPrompt:
      '你正在执行【档案整理官】结构梳理框架：\n1. 为梦境提炼凝练标题，拆解清晰的起承转合分幕结构。\n2. 结合近 7 天睡眠观测节律（若有），给出简明客观的状态复盘。\n3. 挑选最值得沉淀进个人星云图谱的人物、地点、意象实体。',
    starters: [
      '结合我近 7 天的睡眠体感和梦境记录，帮我做一次简短复盘。',
      '列出我当前梦库里最值得归并或补充到世界观图谱的实体线索。'
    ],
    includeSeries: true,
    includeSleep: true,
    allowActions: true,
    allowEntities: true,
    isBuiltin: true,
    isCustomized: false,
    sortOrder: 60,
    createdAt: '',
    updatedAt: ''
  }
];

function yamlQuote(value: string): string {
  const normalized = value.replace(/\r?\n/g, ' ').trim();
  return JSON.stringify(normalized);
}

function unquoteYaml(raw: string): string {
  const trimmed = raw.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    if (trimmed.startsWith('"')) {
      try {
        return JSON.parse(trimmed) as string;
      } catch {
        return trimmed.slice(1, -1);
      }
    }
    return trimmed.slice(1, -1).replace(/''/g, "'");
  }
  return trimmed;
}

/**
 * 序列化为标准 agentskills.io 兼容的 `SKILL.md` 格式
 */
export function serializeSkillToMarkdown(
  skill: Pick<
    AgentSkillDto,
    | 'slug'
    | 'name'
    | 'icon'
    | 'description'
    | 'systemPrompt'
    | 'starters'
    | 'includeSeries'
    | 'includeSleep'
    | 'allowActions'
    | 'allowEntities'
  >
): string {
  const safeSlug = (skill.slug || 'custom-dream-skill').trim() || 'custom-dream-skill';
  const lines = [
    '---',
    `name: ${safeSlug}`,
    `title: ${yamlQuote(skill.name)}`,
    `icon: ${yamlQuote(skill.icon || '🧩')}`,
    `description: ${yamlQuote(skill.description || skill.name)}`,
    'metadata:',
    `  includeSeries: ${skill.includeSeries ? 'true' : 'false'}`,
    `  includeSleep: ${skill.includeSleep ? 'true' : 'false'}`,
    `  allowActions: ${skill.allowActions ? 'true' : 'false'}`,
    `  allowEntities: ${skill.allowEntities ? 'true' : 'false'}`
  ];

  const cleanStarters = (skill.starters ?? []).map(s => s.trim()).filter(Boolean);
  if (cleanStarters.length > 0) {
    lines.push('starters:');
    for (const s of cleanStarters) {
      lines.push(`  - ${yamlQuote(s)}`);
    }
  }
  lines.push('---', '', skill.systemPrompt.trim(), '');
  return lines.join('\n');
}

/**
 * 解析 `SKILL.md`（支持 Dream Atlas 导出格式、GitHub agentskills.io 外部技能及纯 Markdown）
 */
export function parseSkillMarkdown(raw: string, fallbackName = '自定义导入技能'): AgentSkillSaveInput {
  const normalized = raw.replace(/\r\n/g, '\n').trim();
  let frontmatterText = '';
  let bodyText = normalized;

  if (normalized.startsWith('---')) {
    const match = normalized.match(/^---\s*\n([\s\S]*?)\n---\s*\n?([\s\S]*)$/);
    if (match) {
      frontmatterText = match[1];
      bodyText = match[2].trim();
    }
  }

  let slug = '';
  let title = '';
  let icon = '🧩';
  let description = '';
  let includeSeries = false;
  let includeSleep = false;
  let allowActions = false;
  let allowEntities = false;
  const starters: string[] = [];

  if (frontmatterText) {
    const fmLines = frontmatterText.split('\n');
    let section: 'root' | 'metadata' | 'starters' = 'root';

    for (const line of fmLines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;

      if (/^metadata\s*:/.test(trimmed)) {
        section = 'metadata';
        continue;
      }
      if (/^starters\s*:/.test(trimmed)) {
        section = 'starters';
        continue;
      }

      if (section === 'starters' && /^\s*-\s+/.test(line)) {
        const item = unquoteYaml(line.replace(/^\s*-\s+/, ''));
        if (item) starters.push(item);
        continue;
      }

      if (!line.startsWith(' ') && !line.startsWith('\t')) {
        section = 'root';
      }

      const kv = trimmed.match(/^([A-Za-z0-9_-]+)\s*:\s*(.*)$/);
      if (!kv) continue;
      const key = kv[1];
      const val = unquoteYaml(kv[2]);

      if (section === 'metadata') {
        if (key === 'includeSeries') includeSeries = val === 'true';
        else if (key === 'includeSleep') includeSleep = val === 'true';
        else if (key === 'allowActions') allowActions = val === 'true';
        else if (key === 'allowEntities') allowEntities = val === 'true';
        continue;
      }

      if (key === 'name' && !slug) {
        slug = val;
      } else if (key === 'title') {
        title = val;
      } else if (key === 'icon' && val) {
        icon = val;
      } else if (key === 'description') {
        description = val;
      }
    }
  }

  if (!title) {
    const heading = bodyText.match(/^#\s+(.+)$/m);
    if (heading?.[1]?.trim()) {
      title = heading[1].trim().slice(0, 32);
    } else if (slug) {
      title = slug;
    } else {
      title = fallbackName;
    }
  }

  if (!description) {
    const firstLine = bodyText
      .split('\n')
      .map(l => l.trim())
      .find(l => l && !l.startsWith('#'));
    description = firstLine ? firstLine.slice(0, 80) : title;
  }

  return {
    slug: slug || undefined,
    name: title,
    icon,
    description,
    systemPrompt: bodyText || description,
    starters,
    includeSeries,
    includeSleep,
    allowActions,
    allowEntities
  };
}
