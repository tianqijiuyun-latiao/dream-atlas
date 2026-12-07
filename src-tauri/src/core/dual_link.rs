use regex::Regex;
use std::collections::{HashMap, HashSet};
use std::sync::OnceLock;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParsedDualLink {
    pub name: String,
    pub normalized_name: String,
    pub entity_type: String, // "location" | "person" | "symbol"
}

fn bracket_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"\[\[([^\]]+)\]\]").expect("valid bracket regex"))
}

fn is_at_boundary(ch: char) -> bool {
    ch.is_whitespace() || matches!(ch, '，' | '。' | '！' | '？' | ',' | '.' | '(' | '（')
}

fn is_at_stop(ch: char) -> bool {
    ch.is_whitespace()
        || matches!(
            ch,
            '，' | '。' | '！' | '？' | ',' | '.' | '(' | ')' | '（' | '）' | '\n' | '\r'
        )
}

/// 解析正文中的 [[实体]] 与 @人物 双链。
/// 对 @人物 使用前导边界约束，确保 test@domain.com 不会被误识别为人物实体。
pub fn extract_dual_links(content: &str) -> Vec<ParsedDualLink> {
    let mut map: HashMap<String, ParsedDualLink> = HashMap::new();
    let mut order: Vec<String> = Vec::new();

    for caps in bracket_regex().captures_iter(content) {
        if let Some(m) = caps.get(1) {
            let name = m.as_str().trim();
            if name.is_empty() {
                continue;
            }
            let norm = name.to_lowercase();
            if !map.contains_key(&norm) {
                order.push(norm.clone());
                map.insert(
                    norm.clone(),
                    ParsedDualLink {
                        name: name.to_string(),
                        normalized_name: norm,
                        entity_type: "location".to_string(),
                    },
                );
            }
        }
    }

    // 扫描 @人物（Rust regex crate 不支持零宽后行断言，使用字符迭代精确对齐边界）
    let chars: Vec<(usize, char)> = content.char_indices().collect();
    let mut i = 0;
    while i < chars.len() {
        let (_, ch) = chars[i];
        if ch == '@' {
            let prev_ok = if i == 0 {
                true
            } else {
                is_at_boundary(chars[i - 1].1)
            };
            if prev_ok {
                let mut j = i + 1;
                let mut count = 0usize;
                while j < chars.len() && count < 24 && !is_at_stop(chars[j].1) {
                    j += 1;
                    count += 1;
                }
                if count > 0 {
                    let start_byte = chars[i + 1].0;
                    let end_byte = if j < chars.len() {
                        chars[j].0
                    } else {
                        content.len()
                    };
                    let name = content[start_byte..end_byte].trim();
                    if !name.is_empty() {
                        let norm = name.to_lowercase();
                        if !map.contains_key(&norm) {
                            order.push(norm.clone());
                            map.insert(
                                norm.clone(),
                                ParsedDualLink {
                                    name: name.to_string(),
                                    normalized_name: norm,
                                    entity_type: "person".to_string(),
                                },
                            );
                        }
                    }
                }
                i = j;
                continue;
            }
        }
        i += 1;
    }

    order.into_iter().filter_map(|k| map.remove(&k)).collect()
}

pub fn merge_confirmed_entity_ids(existing: &[String], parsed_ids: &[String]) -> Vec<String> {
    let mut seen: HashSet<String> = HashSet::new();
    let mut merged = Vec::new();
    for id in existing.iter().chain(parsed_ids.iter()) {
        if seen.insert(id.clone()) {
            merged.push(id.clone());
        }
    }
    merged
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extracts_links_and_ignores_email() {
        let content =
            "我在 [[玻璃车站]] 遇见 @黑衣列车员，联系邮箱是 test@domain.com，还有 [[咸腥海水]]。";
        let links = extract_dual_links(content);
        let names: Vec<&str> = links.iter().map(|l| l.name.as_str()).collect();
        assert_eq!(names, vec!["玻璃车站", "咸腥海水", "黑衣列车员"]);
        assert!(!names.contains(&"domain"));
        assert!(!names.contains(&"domain.com"));
    }
}
