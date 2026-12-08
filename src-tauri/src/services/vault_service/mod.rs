mod dreams;
mod entities;
mod import_export;
mod square_atlas;

pub use dreams::*;
pub use entities::*;
pub use import_export::*;
pub use square_atlas::*;

use crate::models::SensoryMap;
use std::collections::BTreeMap;

pub(super) fn type_label(entity_type: &str) -> &'static str {
    match entity_type {
        "person" => "人物",
        "location" => "地点",
        _ => "意象",
    }
}

pub(super) fn sensory_label(key: &str) -> &'static str {
    match key {
        "tactile" => "触觉",
        "gustatory" => "味觉",
        "olfactory" => "嗅觉",
        "auditory" => "听觉",
        "weightless" => "失重/飞行",
        "pain" => "痛感/压迫",
        _ => "感官",
    }
}

pub(super) fn dream_type_label(dt: &str) -> &'static str {
    match dt {
        "vivid" => "高拟真梦",
        "lucid" => "清醒梦",
        "recurring" => "连续梦",
        "nightmare" => "噩梦",
        _ => "普通梦",
    }
}

pub(super) fn parse_sensory_json(raw: &str) -> SensoryMap {
    if let Ok(map) = serde_json::from_str::<SensoryMap>(raw) {
        return map;
    }
    // 兼容旧版数组格式 ["tactile","auditory"] -> {"tactile":3,"auditory":3}
    if let Ok(arr) = serde_json::from_str::<Vec<String>>(raw) {
        let mut map = BTreeMap::new();
        for k in arr {
            map.insert(k, 3);
        }
        return map;
    }
    BTreeMap::new()
}


#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::Database;
    use crate::models::RealityLogDto;

    #[test]
    fn fts5_jieba_and_single_char_fallback_search() {
        let db = Database::open_in_memory().unwrap();
        let res_word = search_vault(&db, "玻璃车站").unwrap();
        assert!(res_word.dreams.iter().any(|d| d.id == "d1"));

        let res_single = search_vault(&db, "雾").unwrap();
        assert!(!res_single.dreams.is_empty());
    }

    #[test]
    fn inbox_import_is_sha256_idempotent() {
        let db = Database::open_in_memory().unwrap();
        let first = import_text_idempotent(
            &db,
            "watch_dir",
            "C:\\inbox\\test.md",
            "test.md",
            "清晨梦到一座漂浮在水面上的 [[蓝色灯塔]]",
            "同步目录",
        )
        .unwrap();
        assert!(first.0.is_some());
        assert_eq!(first.1.import_status, "imported");

        let second = import_text_idempotent(
            &db,
            "watch_dir",
            "C:\\inbox\\test.md",
            "test.md",
            "清晨梦到一座漂浮在水面上的 [[蓝色灯塔]]",
            "同步目录",
        )
        .unwrap();
        assert!(second.0.is_none());
        assert_eq!(second.1.import_status, "skipped_duplicate");
    }

    #[test]
    fn reality_log_upsert_and_milestone_persistence() {
        let db = Database::open_in_memory().unwrap();
        let saved = upsert_reality_log(
            &db,
            RealityLogDto {
                log_date: "2026-12-05".into(),
                dream_recall_state: "none".into(),
                sleep_quality: Some(5),
                stress_level: None,
                physio_tags: vec!["放松".into()],
                notes: "睡得很好".into(),
            },
        )
        .unwrap();
        assert_eq!(saved.dream_recall_state, "none");
        assert_eq!(saved.sleep_quality, Some(5));

        let list = mark_milestone_celebrated(&db, 8).unwrap();
        assert_eq!(list, vec![8]);
        let list2 = mark_milestone_celebrated(&db, 8).unwrap();
        assert_eq!(list2, vec![8]);

        let state = load_vault_state(&db).unwrap();
        assert!(state.reality_logs.iter().any(|r| r.log_date == "2026-12-05"));
        assert_eq!(state.celebrated_milestones, vec![8]);
    }

    #[test]
    fn entity_merge_and_dream_relation_crud_work() {
        let db = Database::open_in_memory().unwrap();
        let before = load_vault_state(&db).unwrap();
        assert!(before.entities.len() >= 2);
        let src_id = before.entities[0].id.clone();
        let tgt_id = before.entities[1].id.clone();
        let src_name = before.entities[0].name.clone();

        let after_merge = merge_entities(&db, &src_id, &tgt_id).unwrap();
        assert!(!after_merge.entities.iter().any(|e| e.id == src_id));
        let merged_tgt = after_merge.entities.iter().find(|e| e.id == tgt_id).unwrap();
        assert!(merged_tgt.aliases.contains(&src_name));

        let rels = add_dream_relation(&db, "d1", "d2", "sequel").unwrap();
        assert!(rels
            .iter()
            .any(|r| r.source_dream_id == "d1" && r.target_dream_id == "d2" && r.relation_type == "sequel"));
        let rel_id = rels[0].id.clone();
        let rels_after_del = delete_dream_relation(&db, &rel_id).unwrap();
        assert!(!rels_after_del.iter().any(|r| r.id == rel_id));
    }

    #[test]
    fn upsert_dream_rejects_duplicate_non_empty_title_but_allows_empty_drafts() {
        let db = Database::open_in_memory().unwrap();
        let existing = load_vault_state(&db).unwrap().dreams[0].clone();
        assert!(!existing.title.trim().is_empty());

        let mut dup = existing.clone();
        dup.id = "d_dup_test".into();
        dup.title = format!("  {}  ", existing.title);
        let err = upsert_dream(&db, dup, false).unwrap_err();
        assert_eq!(err.into_payload().code, "ERR_VALIDATION");

        let mut empty1 = existing.clone();
        empty1.id = "d_empty_1".into();
        empty1.title = "".into();
        empty1.acts.clear();
        upsert_dream(&db, empty1, false).unwrap();

        let mut empty2 = existing.clone();
        empty2.id = "d_empty_2".into();
        empty2.title = "   ".into();
        empty2.acts.clear();
        upsert_dream(&db, empty2, false).unwrap();
    }

    #[test]
    fn phase1_scaling_bench_1000_dreams() {
        struct BenchDir(std::path::PathBuf);
        impl Drop for BenchDir {
            fn drop(&mut self) {
                let _ = std::fs::remove_dir_all(&self.0);
            }
        }
        let dir = BenchDir(
            std::env::temp_dir().join(format!("dream_atlas_bench_{}", uuid::Uuid::new_v4().simple())),
        );
        std::fs::create_dir_all(&dir.0).unwrap();
        let db = Database::open(&dir.0).expect("open bench db");
        crate::core::search::warmup_jieba();

        db.with_tx(|tx| {
            let mut entity_ids = Vec::with_capacity(20);
            for e in 0..20 {
                let eid = format!("ent_bench_{e}");
                let ename = format!("星象实体{e}");
                tx.execute(
                    "INSERT INTO entities(id, entity_type, name, normalized_name, aliases, is_real_world, description, created_at, updated_at)
                     VALUES (?1, 'symbol', ?2, ?3, '[]', 0, '基准测试实体', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')",
                    rusqlite::params![eid, ename, format!("norm_bench_{e}")],
                )?;
                entity_ids.push(eid);
            }

            let base_body = "昨晚在梦里穿过一层又一层的雾气与银色长廊，走向漂浮在夜空边缘的星海图书馆。书架之间悬挂着微弱的风铃与潮汐投影，仿佛每一次翻页都会改写城市角落的记忆轨迹。";
            let long_body = format!("{base_body} {base_body} {base_body} #星海 #清醒梦 [[星象实体0]]");

            for i in 0..1000 {
                let did = format!("d_bench_{i:04}");
                let title = if i == 42 {
                    "星海图书馆的玻璃走廊".to_string()
                } else {
                    format!("凌晨梦境记录片段 #{i:04}")
                };
                let body = if i % 25 == 0 {
                    long_body.clone()
                } else {
                    format!("第{i}夜的梦境场景在黎明薄雾与镜面阶梯之间延展，#梦境日记 #记录 #{i} {base_body}")
                };
                let date_str = format!("2025-{:02}-{:02}", (i % 12) + 1, (i % 28) + 1);
                let era_order = 20250000 + i as i64;
                tx.execute(
                    "INSERT INTO dreams(id, title, raw_content, date_type, dream_date, fuzzy_era, era_order, era_label, dream_type, lucidity_score, sensory_intensities, emotion_tags, reality_anchor, status, source_label, audio_path, series_id, is_public, public_post_id, created_at, updated_at)
                     VALUES (?1, ?2, ?3, 'exact', ?4, '', ?5, '2025年', 'vivid', 4, '{\"tactile\":4}', '[\"平静\",\"惊奇\"]', '清晨醒来仍记得光泽', 'organized', '基准测试', NULL, NULL, 0, NULL, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')",
                    rusqlite::params![did, title, body, date_str, era_order],
                )?;

                for k in 0..3 {
                    let eid = &entity_ids[(i + k) % entity_ids.len()];
                    tx.execute(
                        "INSERT INTO dream_entity_links(dream_id, entity_id, role_context, source, status, link_origin, confidence, mention_count, created_at, updated_at)
                         VALUES (?1, ?2, '基准测试关联', 'manual', 'confirmed', 'inline', 0.9, 1, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')",
                        rusqlite::params![did, eid],
                    )?;
                }

                crate::core::search::upsert_dream_search_tokens(
                    tx,
                    &did,
                    &title,
                    &body,
                    "",
                    &["平静".to_string(), "惊奇".to_string()],
                    "清晨醒来仍记得光泽",
                )?;
            }
            Ok(())
        })
        .expect("insert 1000 bench dreams");

        let t0 = std::time::Instant::now();
        let all = db.with_read_conn(load_all_dreams).unwrap();
        let load_ms = t0.elapsed().as_secs_f64() * 1000.0;
        assert!(all.len() >= 1010, "expected >= 1010 dreams, got {}", all.len());

        let t1 = std::time::Instant::now();
        let fts_res = search_vault(&db, "星海图书馆").unwrap();
        let search_fts_ms = t1.elapsed().as_secs_f64() * 1000.0;
        assert!(!fts_res.dreams.is_empty());

        let t2 = std::time::Instant::now();
        let single_res = search_vault(&db, "雾").unwrap();
        let search_single_ms = t2.elapsed().as_secs_f64() * 1000.0;
        assert!(!single_res.dreams.is_empty());

        let t3 = std::time::Instant::now();
        let sim_res = crate::services::ai_adapter::find_similar_dreams_hybrid(&db, "d_bench_0042", 5).unwrap();
        let similar_ms = t3.elapsed().as_secs_f64() * 1000.0;
        assert!(!sim_res.is_empty());

        let mut sample_update = all.iter().find(|d| d.id == "d_bench_0042").unwrap().clone();
        sample_update.raw_content.push_str("\n补充一条更新后的梦境细节。");
        let t4 = std::time::Instant::now();
        upsert_dream(&db, sample_update, false).unwrap();
        let upsert_ms = t4.elapsed().as_secs_f64() * 1000.0;

        let t5 = std::time::Instant::now();
        let cold_layout = get_atlas_layout(&db).unwrap();
        let layout_cold_ms = t5.elapsed().as_secs_f64() * 1000.0;
        assert!(cold_layout.len() >= 1010);

        let t6 = std::time::Instant::now();
        let warm_layout = get_atlas_layout(&db).unwrap();
        let layout_warm_ms = t6.elapsed().as_secs_f64() * 1000.0;
        assert_eq!(warm_layout.len(), cold_layout.len());

        println!(
            "[phase1_scaling_bench_1000_dreams] total_dreams={} | load_all_dreams={:.2}ms | search_fts={:.2}ms | search_single_char={:.2}ms | similar_hybrid={:.2}ms | upsert_dream={:.2}ms | atlas_cold={:.2}ms | atlas_warm={:.2}ms",
            all.len(),
            load_ms,
            search_fts_ms,
            search_single_ms,
            similar_ms,
            upsert_ms,
            layout_cold_ms,
            layout_warm_ms
        );

        assert!(search_fts_ms < 250.0, "search_fts too slow: {search_fts_ms:.2}ms");
        assert!(similar_ms < 250.0, "find_similar_dreams_hybrid too slow: {similar_ms:.2}ms");
        assert!(layout_warm_ms < 100.0, "warm get_atlas_layout too slow: {layout_warm_ms:.2}ms");
    }

    #[test]
    fn batch_import_single_tx_and_streaming_export_work() {
        struct CleanDir(std::path::PathBuf);
        impl Drop for CleanDir {
            fn drop(&mut self) {
                let _ = std::fs::remove_dir_all(&self.0);
            }
        }
        let dir = CleanDir(
            std::env::temp_dir().join(format!("dream_atlas_io_{}", uuid::Uuid::new_v4().simple())),
        );
        std::fs::create_dir_all(&dir.0).unwrap();
        let db = Database::open(&dir.0).expect("open io test db");

        let raw: String = (0..100)
            .map(|i| format!("第 {i} 条批量导入梦境碎片：穿过[[玻璃长廊{i}]]看见霓虹灯与潮汐 #批量测试"))
            .collect::<Vec<_>>()
            .join("\n---\n");

        let s1 = import_batch_paste(&db, &raw).expect("batch paste");
        assert_eq!(s1.imported_count, 100);
        assert_eq!(s1.skipped_duplicate_count, 0);
        assert_eq!(s1.failed_count, 0);

        let s2 = import_batch_paste(&db, &raw).expect("idempotent re-paste");
        assert_eq!(s2.imported_count, 0);
        assert_eq!(s2.skipped_duplicate_count, 100);

        let md_path = dir.0.join("export.md");
        let md_bytes = export_vault_to_file(&db, &md_path.to_string_lossy(), "markdown").unwrap();
        assert!(md_bytes > 1000);
        let md_text = std::fs::read_to_string(&md_path).unwrap();
        assert!(md_text.contains("第 0 条批量导入梦境碎片"));
        assert!(md_text.contains("第 99 条批量导入梦境碎片"));

        let c_path = dir.0.join("counselor.md");
        let c_bytes = export_vault_to_file(&db, &c_path.to_string_lossy(), "counselor").unwrap();
        assert!(c_bytes > 200);
        let c_text = std::fs::read_to_string(&c_path).unwrap();
        assert!(c_text.contains("统计样本：110 场梦"));

        let j_path = dir.0.join("vault.json");
        let j_bytes = export_vault_to_file(&db, &j_path.to_string_lossy(), "json").unwrap();
        assert!(j_bytes > 1000);
        let j_text = std::fs::read_to_string(&j_path).unwrap();
        let parsed: crate::models::VaultStateDto = serde_json::from_str(&j_text).unwrap();
        assert_eq!(parsed.dreams.len(), 110);
    }

    #[test]
    #[ignore]
    fn phase3_release_bench_5000_dreams() {
        struct BenchDir(std::path::PathBuf);
        impl Drop for BenchDir {
            fn drop(&mut self) {
                let _ = std::fs::remove_dir_all(&self.0);
            }
        }
        let dir = BenchDir(
            std::env::temp_dir().join(format!("dream_atlas_5k_{}", uuid::Uuid::new_v4().simple())),
        );
        std::fs::create_dir_all(&dir.0).unwrap();
        let db = Database::open(&dir.0).expect("open 5k bench db");
        crate::core::search::warmup_jieba();

        db.with_tx(|tx| {
            let mut entity_ids = Vec::with_capacity(40);
            for e in 0..40 {
                let eid = format!("ent_5k_{e}");
                tx.execute(
                    "INSERT INTO entities(id, entity_type, name, normalized_name, aliases, is_real_world, description, created_at, updated_at)
                     VALUES (?1, 'symbol', ?2, ?3, '[]', 0, '基准实体', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')",
                    rusqlite::params![eid, format!("星海意象{e}"), format!("norm_5k_{e}")],
                )?;
                entity_ids.push(eid);
            }

            let base_body = "夜色下穿过薄雾长廊抵达悬浮在半空的星海图书馆，远处钟楼传出潮汐回响。";
            for i in 0..4500 {
                let did = format!("d_rel_{i:04}");
                let title = if i == 42 {
                    "星海图书馆的钟楼回响".to_string()
                } else {
                    format!("凌晨梦境记录 #{i:04}")
                };
                let body = format!("第{i}夜记录：{base_body} #星海 #{i}");
                let date_str = format!("2024-{:02}-{:02}", (i % 12) + 1, (i % 28) + 1);
                let era_order = 20240000 + i as i64;
                tx.execute(
                    "INSERT INTO dreams(id, title, raw_content, date_type, dream_date, fuzzy_era, era_order, era_label, dream_type, lucidity_score, sensory_intensities, emotion_tags, reality_anchor, status, source_label, audio_path, series_id, is_public, public_post_id, created_at, updated_at)
                     VALUES (?1, ?2, ?3, 'exact', ?4, '', ?5, '2024年', 'vivid', 4, '{\"tactile\":4}', '[\"惊奇\"]', '清晨唤醒', 'organized', '基准测试', NULL, NULL, 0, NULL, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')",
                    rusqlite::params![did, title, body, date_str, era_order],
                )?;
                for k in 0..3 {
                    let eid = &entity_ids[(i + k) % entity_ids.len()];
                    tx.execute(
                        "INSERT INTO dream_entity_links(dream_id, entity_id, role_context, source, status, link_origin, confidence, mention_count, created_at, updated_at)
                         VALUES (?1, ?2, '关联', 'manual', 'confirmed', 'inline', 0.9, 1, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')",
                        rusqlite::params![did, eid],
                    )?;
                }
                crate::core::search::upsert_dream_search_tokens(
                    tx,
                    &did,
                    &title,
                    &body,
                    "",
                    &["惊奇".to_string()],
                    "清晨唤醒",
                )?;
            }
            Ok(())
        })
        .expect("seed 4500 dreams");

        let paste_500: String = (0..500)
            .map(|i| format!("第{i}条 批量导入雾夜梦境碎片：走向星海车站 [[星海意象0]] #批量"))
            .collect::<Vec<_>>()
            .join("\n---\n");

        let t_imp = std::time::Instant::now();
        let imp_res = import_batch_paste(&db, &paste_500).unwrap();
        let batch_import_ms = t_imp.elapsed().as_secs_f64() * 1000.0;
        assert_eq!(imp_res.imported_count, 500);

        let t_load = std::time::Instant::now();
        let all = db.with_read_conn(load_all_dreams).unwrap();
        let load_ms = t_load.elapsed().as_secs_f64() * 1000.0;
        assert!(all.len() >= 5010);

        let t_fts = std::time::Instant::now();
        let fts_res = search_vault(&db, "星海图书馆").unwrap();
        let fts_ms = t_fts.elapsed().as_secs_f64() * 1000.0;
        assert!(!fts_res.dreams.is_empty());

        let t_s1 = std::time::Instant::now();
        let s1_res = search_vault(&db, "雾").unwrap();
        let single_ms = t_s1.elapsed().as_secs_f64() * 1000.0;
        assert!(!s1_res.dreams.is_empty());

        let t_sim = std::time::Instant::now();
        let sim_res =
            crate::services::ai_adapter::find_similar_dreams_hybrid(&db, "d_rel_0042", 5).unwrap();
        let sim_ms = t_sim.elapsed().as_secs_f64() * 1000.0;
        assert!(!sim_res.is_empty());

        let mut upd = all.iter().find(|d| d.id == "d_rel_0042").unwrap().clone();
        upd.raw_content.push_str("\n新增细节。");
        let t_up = std::time::Instant::now();
        upsert_dream(&db, upd, false).unwrap();
        let upsert_ms = t_up.elapsed().as_secs_f64() * 1000.0;

        let t_ac = std::time::Instant::now();
        let cold = get_atlas_layout(&db).unwrap();
        let atlas_cold_ms = t_ac.elapsed().as_secs_f64() * 1000.0;
        assert!(cold.len() >= 5010);

        let t_aw = std::time::Instant::now();
        let warm = get_atlas_layout(&db).unwrap();
        let atlas_warm_ms = t_aw.elapsed().as_secs_f64() * 1000.0;
        assert_eq!(warm.len(), cold.len());

        let md_path = dir.0.join("5k.md");
        let t_md = std::time::Instant::now();
        let md_bytes = export_vault_to_file(&db, &md_path.to_string_lossy(), "markdown").unwrap();
        let export_md_ms = t_md.elapsed().as_secs_f64() * 1000.0;
        assert!(md_bytes > 500_000);

        let c_path = dir.0.join("5k_counselor.md");
        let t_c = std::time::Instant::now();
        let _c_bytes = export_vault_to_file(&db, &c_path.to_string_lossy(), "counselor").unwrap();
        let export_counselor_ms = t_c.elapsed().as_secs_f64() * 1000.0;

        println!(
            "[phase3_release_bench_5000_dreams] total_dreams={} | batch_import_500={:.2}ms | load_all_5k={:.2}ms | search_fts={:.2}ms | search_single_char={:.2}ms | similar_hybrid={:.2}ms | upsert_dream={:.2}ms | atlas_cold_5k={:.2}ms | atlas_warm_5k={:.2}ms | export_md_5k={:.2}ms | export_counselor={:.2}ms",
            all.len(),
            batch_import_ms,
            load_ms,
            fts_ms,
            single_ms,
            sim_ms,
            upsert_ms,
            atlas_cold_ms,
            atlas_warm_ms,
            export_md_ms,
            export_counselor_ms
        );
    }
}
