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

const BH_MAX_DEPTH: u8 = 16;
const BH_THETA: f64 = 0.75;

#[derive(Clone, Copy)]
struct BhNode {
    cx: f64,
    cy: f64,
    half: f64,
    mass: f64,
    com_x: f64,
    com_y: f64,
    body: Option<usize>,
    children: [usize; 4],
}

impl BhNode {
    #[inline]
    fn empty(cx: f64, cy: f64, half: f64) -> Self {
        Self {
            cx,
            cy,
            half,
            mass: 0.0,
            com_x: 0.0,
            com_y: 0.0,
            body: None,
            children: [0; 4],
        }
    }
}

#[inline]
fn bh_quadrant(cx: f64, cy: f64, bx: f64, by: f64) -> usize {
    let right = usize::from(bx >= cx);
    let bottom = usize::from(by >= cy);
    (bottom << 1) | right
}

#[inline]
fn bh_ensure_child(nodes: &mut Vec<BhNode>, node_idx: usize, q: usize) -> usize {
    let existing = nodes[node_idx].children[q];
    if existing != 0 {
        return existing;
    }
    let parent = nodes[node_idx];
    let q_half = parent.half * 0.5;
    let child_cx = if (q & 1) != 0 {
        parent.cx + q_half
    } else {
        parent.cx - q_half
    };
    let child_cy = if (q & 2) != 0 {
        parent.cy + q_half
    } else {
        parent.cy - q_half
    };
    let c_idx = nodes.len();
    nodes.push(BhNode::empty(child_cx, child_cy, q_half));
    nodes[node_idx].children[q] = c_idx;
    c_idx
}

fn bh_insert(
    nodes: &mut Vec<BhNode>,
    node_idx: usize,
    b_idx: usize,
    bx: f64,
    by: f64,
    x: &[f64],
    y: &[f64],
    depth: u8,
) {
    let mass = nodes[node_idx].mass;
    if mass == 0.0 {
        let node = &mut nodes[node_idx];
        node.mass = 1.0;
        node.com_x = bx;
        node.com_y = by;
        node.body = Some(b_idx);
        return;
    }

    let new_mass = mass + 1.0;
    nodes[node_idx].com_x = (nodes[node_idx].com_x * mass + bx) / new_mass;
    nodes[node_idx].com_y = (nodes[node_idx].com_y * mass + by) / new_mass;
    nodes[node_idx].mass = new_mass;

    if depth >= BH_MAX_DEPTH {
        nodes[node_idx].body = None;
        return;
    }

    let has_children = nodes[node_idx].children != [0; 4];
    if !has_children {
        if let Some(old_b) = nodes[node_idx].body.take() {
            let (cx, cy) = (nodes[node_idx].cx, nodes[node_idx].cy);
            let q_old = bh_quadrant(cx, cy, x[old_b], y[old_b]);
            let c_old = bh_ensure_child(nodes, node_idx, q_old);
            bh_insert(nodes, c_old, old_b, x[old_b], y[old_b], x, y, depth + 1);
        }
    }

    let (cx, cy) = (nodes[node_idx].cx, nodes[node_idx].cy);
    let q_new = bh_quadrant(cx, cy, bx, by);
    let c_new = bh_ensure_child(nodes, node_idx, q_new);
    bh_insert(nodes, c_new, b_idx, bx, by, x, y, depth + 1);
}

#[allow(clippy::too_many_arguments)]
fn bh_repulse(
    nodes: &[BhNode],
    node_idx: usize,
    i: usize,
    xi: f64,
    yi: f64,
    k_sq: f64,
    fx_acc: &mut f64,
    fy_acc: &mut f64,
) {
    let node = &nodes[node_idx];
    if node.mass == 0.0 {
        return;
    }
    let is_leaf = node.children == [0; 4];
    if is_leaf {
        if node.body == Some(i) && node.mass <= 1.0 {
            return;
        }
        let same_leaf = node.mass > 1.0
            && (xi - node.cx).abs() <= node.half + 1e-6
            && (yi - node.cy).abs() <= node.half + 1e-6;
        let eff_mass = if same_leaf {
            (node.mass - 1.0).max(0.0)
        } else {
            node.mass
        };
        if eff_mass <= 0.0 {
            return;
        }
        let mut dx = xi - node.com_x;
        let mut dy = yi - node.com_y;
        let mut dist_sq = dx * dx + dy * dy;
        if dist_sq < 0.0004 {
            dx = 0.35 + ((i % 5) as f64) * 0.1;
            dy = 0.35 + ((i % 7) as f64) * 0.1;
            dist_sq = dx * dx + dy * dy;
        }
        let dist = dist_sq.sqrt().max(0.01);
        let force = (k_sq * eff_mass) / dist;
        *fx_acc += (dx / dist) * force;
        *fy_acc += (dy / dist) * force;
        return;
    }

    let dx = xi - node.com_x;
    let dy = yi - node.com_y;
    let dist = (dx * dx + dy * dy).sqrt().max(0.01);
    if (node.half * 2.0) / dist < BH_THETA {
        let force = (k_sq * node.mass) / dist;
        *fx_acc += (dx / dist) * force;
        *fy_acc += (dy / dist) * force;
        return;
    }

    for &c_idx in &node.children {
        if c_idx != 0 {
            bh_repulse(nodes, c_idx, i, xi, yi, k_sq, fx_acc, fy_acc);
        }
    }
}

/// 轻量图谱力导向布局求解器：仅依赖节点 ID 与边关系，避免加载正文与衍生 JSON。
/// n <= 64 使用精确 O(N²) 成对排斥；n > 64 自动切换扁平 Arena Barnes-Hut 四叉树实现 O(N log N)。
pub fn compute_force_layout_light(
    dream_links: &[(String, Vec<String>)],
    entity_ids: &[String],
    existing: &HashMap<String, AtlasNodePosDto>,
    force_reset: bool,
) -> Vec<AtlasNodePosDto> {
    let mut keys: Vec<String> = Vec::with_capacity(dream_links.len() + entity_ids.len());
    let mut idx_map: HashMap<String, usize> = HashMap::with_capacity(dream_links.len() + entity_ids.len());
    let mut x = Vec::with_capacity(dream_links.len() + entity_ids.len());
    let mut y = Vec::with_capacity(dream_links.len() + entity_ids.len());
    let mut pinned = Vec::with_capacity(dream_links.len() + entity_ids.len());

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
    let k_sq = k * k;
    let iterations = if n <= 400 {
        80
    } else if n <= 1500 {
        55
    } else {
        40
    };
    let mut temp = 42.0;
    let mut bh_arena: Vec<BhNode> = if n > 64 {
        Vec::with_capacity(n * 2)
    } else {
        Vec::new()
    };
    let mut disp_x = vec![0.0_f64; n];
    let mut disp_y = vec![0.0_f64; n];

    for iter in 0..iterations {
        disp_x.fill(0.0);
        disp_y.fill(0.0);

        // 排斥力：小图精确成对，大图 O(N log N) Barnes-Hut 四叉树
        if n <= 64 {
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
                    let force = k_sq / dist;
                    let fx = (dx / dist) * force;
                    let fy = (dy / dist) * force;
                    disp_x[i] += fx;
                    disp_y[i] += fy;
                    disp_x[j] -= fx;
                    disp_y[j] -= fy;
                }
            }
        } else {
            let mut min_x = f64::INFINITY;
            let mut max_x = f64::NEG_INFINITY;
            let mut min_y = f64::INFINITY;
            let mut max_y = f64::NEG_INFINITY;
            for i in 0..n {
                if x[i] < min_x { min_x = x[i]; }
                if x[i] > max_x { max_x = x[i]; }
                if y[i] < min_y { min_y = y[i]; }
                if y[i] > max_y { max_y = y[i]; }
            }
            let root_cx = 0.5 * (min_x + max_x);
            let root_cy = 0.5 * (min_y + max_y);
            let root_half = 0.5 * (max_x - min_x).max(max_y - min_y).max(1.0) + 1.0;

            bh_arena.clear();
            bh_arena.push(BhNode::empty(root_cx, root_cy, root_half));
            for i in 0..n {
                bh_insert(&mut bh_arena, 0, i, x[i], y[i], &x, &y, 0);
            }
            for i in 0..n {
                let mut fx = 0.0;
                let mut fy = 0.0;
                bh_repulse(&bh_arena, 0, i, x[i], y[i], k_sq, &mut fx, &mut fy);
                disp_x[i] += fx;
                disp_y[i] += fy;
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

    #[test]
    fn barnes_hut_handles_coincident_and_large_graphs_within_bounds() {
        let entity_ids: Vec<String> = (0..100).map(|i| format!("e_{i}")).collect();
        let dream_links: Vec<(String, Vec<String>)> = (0..1100)
            .map(|i| {
                let e1 = entity_ids[i % entity_ids.len()].clone();
                let e2 = entity_ids[(i * 7 + 3) % entity_ids.len()].clone();
                (format!("d_{i}"), vec![e1, e2])
            })
            .collect();

        let mut existing = HashMap::new();
        for i in 0..20 {
            existing.insert(
                format!("drm:d_{i}"),
                AtlasNodePosDto {
                    node_key: format!("drm:d_{i}"),
                    x: 480.0,
                    y: 280.0,
                    pinned: false,
                },
            );
        }
        for i in 0..5 {
            existing.insert(
                format!("ent:e_{i}"),
                AtlasNodePosDto {
                    node_key: format!("ent:e_{i}"),
                    x: 150.0 + (i as f64) * 50.0,
                    y: 120.0 + (i as f64) * 30.0,
                    pinned: true,
                },
            );
        }

        let t0 = std::time::Instant::now();
        let out = compute_force_layout_light(&dream_links, &entity_ids, &existing, false);
        let elapsed_ms = t0.elapsed().as_secs_f64() * 1000.0;
        println!("[barnes_hut_1200_nodes] elapsed_ms={elapsed_ms:.2}");

        assert_eq!(out.len(), 1200);
        for p in &out {
            assert!(p.x.is_finite() && p.y.is_finite(), "non-finite coord: {p:?}");
            if p.pinned {
                let idx: usize = p.node_key["ent:e_".len()..].parse().unwrap();
                assert!((p.x - (150.0 + (idx as f64) * 50.0)).abs() < 0.01);
                assert!((p.y - (120.0 + (idx as f64) * 30.0)).abs() < 0.01);
            } else {
                assert!(
                    p.x >= 52.0 && p.x <= CANVAS_WIDTH - 52.0,
                    "x out of bounds: {}",
                    p.x
                );
                assert!(
                    p.y >= 48.0 && p.y <= CANVAS_HEIGHT - 48.0,
                    "y out of bounds: {}",
                    p.y
                );
            }
        }
    }
}
