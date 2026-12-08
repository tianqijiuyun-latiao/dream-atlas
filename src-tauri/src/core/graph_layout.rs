use crate::models::{AtlasNodePosDto, DreamRecordDto, EntityDto};
use std::collections::HashMap;
use std::f64::consts::PI;

pub const CANVAS_WIDTH: f64 = 960.0;
pub const CANVAS_HEIGHT: f64 = 560.0;

/// 基于 Fruchterman-Reingold 力导向算法的星云坐标求解器。
/// 保留用户已固定（pinned = true）的节点坐标，其余节点按拓扑张力自然收敛。
pub fn compute_force_layout(
    dreams: &[DreamRecordDto],
    entities: &[EntityDto],
    existing: &HashMap<String, AtlasNodePosDto>,
    force_reset: bool,
) -> Vec<AtlasNodePosDto> {
    let dream_links: Vec<(String, Vec<String>)> = dreams
        .iter()
        .map(|d| (d.id.clone(), d.confirmed_entity_ids.clone()))
        .collect();
    let entity_ids: Vec<String> = entities.iter().map(|e| e.id.clone()).collect();
    compute_force_layout_light(&dream_links, &entity_ids, existing, force_reset)
}

/// 轻量图谱力导向布局求解器：仅依赖节点 ID 与边关系，避免加载正文与衍生 JSON。
pub fn compute_force_layout_light(
    dream_links: &[(String, Vec<String>)],
    entity_ids: &[String],
    existing: &HashMap<String, AtlasNodePosDto>,
    force_reset: bool,
) -> Vec<AtlasNodePosDto> {
    let mut keys: Vec<String> = Vec::with_capacity(dream_links.len() + entity_ids.len());
    let mut idx_map: HashMap<String, usize> = HashMap::new();
    let mut x = Vec::new();
    let mut y = Vec::new();
    let mut pinned = Vec::new();

    let cx = CANVAS_WIDTH / 2.0;
    let cy = CANVAS_HEIGHT / 2.0;

    for (i, (did, _)) in dream_links.iter().enumerate() {
        let key = format!("drm:{did}");
        let pos = existing.get(&key);
        let (px, py, is_pin) = if let Some(p) = pos.filter(|p| !force_reset || p.pinned) {
            (p.x, p.y, p.pinned)
        } else {
            let ang = (i as f64 / dream_links.len().max(1) as f64) * 2.0 * PI - PI / 2.0;
            (cx + ang.cos() * 210.0, cy + ang.sin() * 175.0, false)
        };
        idx_map.insert(key.clone(), keys.len());
        keys.push(key);
        x.push(px);
        y.push(py);
        pinned.push(is_pin);
    }

    for (i, eid) in entity_ids.iter().enumerate() {
        let key = format!("ent:{eid}");
        let pos = existing.get(&key);
        let (px, py, is_pin) = if let Some(p) = pos.filter(|p| !force_reset || p.pinned) {
            (p.x, p.y, p.pinned)
        } else {
            let ang = (i as f64 / entity_ids.len().max(1) as f64) * 2.0 * PI + 0.35;
            let r = 85.0 + ((i % 4) as f64) * 34.0;
            (cx + ang.cos() * r, cy + ang.sin() * r, false)
        };
        idx_map.insert(key.clone(), keys.len());
        keys.push(key);
        x.push(px);
        y.push(py);
        pinned.push(is_pin);
    }

    let n = keys.len();
    if n == 0 {
        return Vec::new();
    }

    let mut edges: Vec<(usize, usize)> = Vec::new();
    for (did, eids) in dream_links {
        if let Some(&u) = idx_map.get(&format!("drm:{did}")) {
            for eid in eids {
                if let Some(&v) = idx_map.get(&format!("ent:{eid}")) {
                    edges.push((u, v));
                }
            }
        }
    }

    let area = CANVAS_WIDTH * CANVAS_HEIGHT;
    let k = (area / n as f64).sqrt() * 0.85;
    let iterations = 80;
    let mut temp = 42.0;

    for iter in 0..iterations {
        let mut disp_x = vec![0.0_f64; n];
        let mut disp_y = vec![0.0_f64; n];

        // 排斥力
        for i in 0..n {
            for j in (i + 1)..n {
                let mut dx = x[i] - x[j];
                let mut dy = y[i] - y[j];
                let dist_sq = dx * dx + dy * dy;
                let dist = dist_sq.sqrt().max(0.01);
                if dist < 0.02 {
                    dx = 0.5;
                    dy = 0.5;
                }
                let force = (k * k) / dist;
                let fx = (dx / dist) * force;
                let fy = (dy / dist) * force;
                disp_x[i] += fx;
                disp_y[i] += fy;
                disp_x[j] -= fx;
                disp_y[j] -= fy;
            }
        }

        // 边吸引力
        for &(u, v) in &edges {
            let dx = x[u] - x[v];
            let dy = y[u] - y[v];
            let dist = (dx * dx + dy * dy).sqrt().max(0.01);
            let force = (dist * dist) / (k * 1.15);
            let fx = (dx / dist) * force;
            let fy = (dy / dist) * force;
            disp_x[u] -= fx;
            disp_y[u] -= fy;
            disp_x[v] += fx;
            disp_y[v] += fy;
        }

        // 轻微向心引力防飞散
        for i in 0..n {
            disp_x[i] += (cx - x[i]) * 0.08;
            disp_y[i] += (cy - y[i]) * 0.08;
        }

        for i in 0..n {
            if pinned[i] {
                continue;
            }
            let mag = (disp_x[i] * disp_x[i] + disp_y[i] * disp_y[i])
                .sqrt()
                .max(0.001);
            let step = mag.min(temp);
            x[i] = (x[i] + (disp_x[i] / mag) * step).clamp(52.0, CANVAS_WIDTH - 52.0);
            y[i] = (y[i] + (disp_y[i] / mag) * step).clamp(48.0, CANVAS_HEIGHT - 48.0);
        }

        temp *= 1.0 - (iter as f64 / iterations as f64) * 0.05;
    }

    keys.into_iter()
        .enumerate()
        .map(|(i, node_key)| AtlasNodePosDto {
            node_key,
            x: (x[i] * 100.0).round() / 100.0,
            y: (y[i] * 100.0).round() / 100.0,
            pinned: pinned[i],
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeMap;

    #[test]
    fn respects_pinned_nodes_during_layout() {
        let dreams = vec![DreamRecordDto {
            id: "d1".into(),
            title: "Dream 1".into(),
            raw_content: "".into(),
            acts: vec![],
            date_type: "exact".into(),
            dream_date: Some("2026-12-03".into()),
            fuzzy_era: "".into(),
            era_order: 1,
            era_label: "2026-12-03".into(),
            dream_type: "vivid".into(),
            lucidity_score: 4,
            sensory_intensities: BTreeMap::new(),
            emotion_tags: vec![],
            reality_anchor: "".into(),
            status: "organized".into(),
            source_label: "".into(),
            audio_path: None,
            series_id: None,
            is_public: false,
            public_post_id: None,
            confirmed_entity_ids: vec!["e1".into()],
            ai_suggestions: vec![],
            ai_chat: vec![],
            novel_chapters: vec![],
            created_at: "".into(),
            updated_at: "".into(),
        }];
        let entities = vec![EntityDto {
            id: "e1".into(),
            entity_type: "location".into(),
            name: "玻璃车站".into(),
            normalized_name: "玻璃车站".into(),
            aliases: vec![],
            is_real_world: false,
            description: "".into(),
        }];
        let mut existing = HashMap::new();
        existing.insert(
            "drm:d1".into(),
            AtlasNodePosDto {
                node_key: "drm:d1".into(),
                x: 123.45,
                y: 234.56,
                pinned: true,
            },
        );
        let out = compute_force_layout(&dreams, &entities, &existing, true);
        let d1 = out.iter().find(|n| n.node_key == "drm:d1").unwrap();
        assert!((d1.x - 123.45).abs() < 0.01);
        assert!((d1.y - 234.56).abs() < 0.01);
        assert!(d1.pinned);
    }
}
