use crate::models::{DesensitizeRuleDto, DiffSegmentDto};
use regex::Regex;

#[derive(Debug, Clone)]
pub struct DesensitizeResult {
    pub plain: String,
    pub segments: Vec<DiffSegmentDto>,
    pub match_count: usize,
}

#[derive(Debug, Clone)]
struct MatchSpan<'a> {
    start: usize,
    end: usize,
    rule: &'a DesensitizeRuleDto,
}

/// 单趟非重叠脱敏替换（严格按 priority ASC -> findText 长度 DESC 排序）。
/// 采用区间扫描，彻底杜绝替换结果被后续规则二次误替换的问题。
pub fn desensitize_with_diff(text: &str, rules: &[DesensitizeRuleDto]) -> DesensitizeResult {
    if text.is_empty() {
        return DesensitizeResult {
            plain: String::new(),
            segments: Vec::new(),
            match_count: 0,
        };
    }

    let mut active: Vec<&DesensitizeRuleDto> = rules
        .iter()
        .filter(|r| r.enabled && !r.find_text.is_empty())
        .collect();

    if active.is_empty() {
        return DesensitizeResult {
            plain: text.to_string(),
            segments: vec![DiffSegmentDto {
                text: text.to_string(),
                replaced: false,
                rule_id: None,
                original_text: None,
            }],
            match_count: 0,
        };
    }

    active.sort_by(|a, b| {
        a.priority
            .cmp(&b.priority)
            .then_with(|| b.find_text.chars().count().cmp(&a.find_text.chars().count()))
    });

    let mut candidates: Vec<MatchSpan<'_>> = Vec::new();
    for rule in active {
        let pattern = if rule.is_regex {
            rule.find_text.clone()
        } else {
            regex::escape(&rule.find_text)
        };
        let Ok(re) = Regex::new(&pattern) else {
            continue;
        };
        for m in re.find_iter(text) {
            if m.start() == m.end() {
                continue;
            }
            candidates.push(MatchSpan {
                start: m.start(),
                end: m.end(),
                rule,
            });
        }
    }

    candidates.sort_by(|a, b| {
        a.start
            .cmp(&b.start)
            .then_with(|| a.rule.priority.cmp(&b.rule.priority))
            .then_with(|| (b.end - b.start).cmp(&(a.end - a.start)))
    });

    let mut accepted: Vec<MatchSpan<'_>> = Vec::new();
    let mut cursor = 0usize;
    for span in candidates {
        if span.start >= cursor {
            cursor = span.end;
            accepted.push(span);
        }
    }

    if accepted.is_empty() {
        return DesensitizeResult {
            plain: text.to_string(),
            segments: vec![DiffSegmentDto {
                text: text.to_string(),
                replaced: false,
                rule_id: None,
                original_text: None,
            }],
            match_count: 0,
        };
    }

    let mut segments = Vec::new();
    let mut pos = 0usize;
    for span in &accepted {
        if span.start > pos {
            segments.push(DiffSegmentDto {
                text: text[pos..span.start].to_string(),
                replaced: false,
                rule_id: None,
                original_text: None,
            });
        }
        segments.push(DiffSegmentDto {
            text: span.rule.replace_text.clone(),
            replaced: true,
            rule_id: Some(span.rule.id.clone()),
            original_text: Some(text[span.start..span.end].to_string()),
        });
        pos = span.end;
    }
    if pos < text.len() {
        segments.push(DiffSegmentDto {
            text: text[pos..].to_string(),
            replaced: false,
            rule_id: None,
            original_text: None,
        });
    }

    let plain: String = segments.iter().map(|s| s.text.as_str()).collect();
    DesensitizeResult {
        plain,
        segments,
        match_count: accepted.len(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn single_pass_prevents_cascade_replacement() {
        let rules = vec![
            DesensitizeRuleDto {
                id: "r1".into(),
                find_text: "林小夏".into(),
                replace_text: "[同事A]".into(),
                is_regex: false,
                priority: 10,
                enabled: true,
            },
            DesensitizeRuleDto {
                id: "r2".into(),
                find_text: "同事A".into(),
                replace_text: "[敏感]".into(),
                is_regex: false,
                priority: 20,
                enabled: true,
            },
        ];

        let res = desensitize_with_diff("经过 林小夏 的工位", &rules);
        assert_eq!(res.plain, "经过 [同事A] 的工位");
        assert_eq!(res.match_count, 1);
    }
}
