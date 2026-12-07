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
}
