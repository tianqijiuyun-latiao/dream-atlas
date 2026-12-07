mod chat;
mod context;
mod skills;

pub use chat::{send_agent_message, send_agent_message_stream};
pub use context::{create_session, delete_session, get_session_messages, list_sessions};
pub use skills::{
    builtin_skills_catalog, delete_skill, fetch_skill_markdown_from_url, list_skills,
    reset_builtin_skill, resolve_skill, rewrite_github_skill_raw_url, upsert_skill,
};

#[cfg(test)]
use context::{build_local_archive_context, build_system_prompt, extract_suggested_actions_from_reply, extract_suggested_entities_from_reply};
#[cfg(test)]
use crate::db::Database;
#[cfg(test)]
use crate::models::{AgentSendInput, AgentSkillSaveInput, DreamRecordDto};
#[cfg(test)]
use crate::services::vault_service;

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::SensoryMap;

    fn make_test_dream(id: &str, title: &str, raw_content: &str, status: &str) -> DreamRecordDto {
        DreamRecordDto {
            id: id.to_string(),
            title: title.to_string(),
            raw_content: raw_content.to_string(),
            acts: vec![],
            date_type: "exact".to_string(),
            dream_date: Some("2026-11-28".to_string()),
            fuzzy_era: String::new(),
            era_order: 0,
            era_label: String::new(),
            dream_type: "lucid".to_string(),
            lucidity_score: 4,
            sensory_intensities: SensoryMap::from([("weightless".to_string(), 4)]),
            emotion_tags: vec![],
            reality_anchor: String::new(),
            status: status.to_string(),
            source_label: "桌面端记录".to_string(),
            audio_path: None,
            series_id: None,
            is_public: false,
            public_post_id: None,
            confirmed_entity_ids: vec![],
            ai_suggestions: vec![],
            ai_chat: vec![],
            novel_chapters: vec![],
            created_at: String::new(),
            updated_at: String::new(),
        }
    }

    #[test]
    fn agent_offline_mode_strictly_returns_err_ai_disabled() {
        let db = Database::open_in_memory().unwrap();
        let sess = create_session(&db, Some("测试探索".into()), None, None).unwrap();
        let rt = tokio::runtime::Runtime::new().unwrap();
        let err = rt
            .block_on(send_agent_message(
                &db,
                AgentSendInput {
                    session_id: sess.id,
                    skill_mode: "detective".into(),
                    content: "帮我查一下玻璃车站的梦".into(),
                    linked_dream_id: None,
                    linked_dream_ids: None,
                    stream_id: None,
                },
            ))
            .unwrap_err();
        assert_eq!(err.into_payload().code, "ERR_AI_DISABLED");
    }

    #[test]
    fn agent_local_archive_context_retrieves_fts_and_sleep_trace() {
        let db = Database::open_in_memory().unwrap();
        let detective = resolve_skill(&db, "detective").unwrap();
        let ctx = build_local_archive_context(&db, "玻璃车站", &detective, &[]).unwrap();
        assert!(ctx.cited_dream_ids.contains(&"d1".to_string()));
        assert!(ctx.prompt_context.contains("玻璃车站"));
        assert!(ctx.tool_trace.len() >= 2);
    }

    #[test]
    fn focused_multi_dream_context_excludes_unrelated_empty_drafts_and_series() {
        let db = Database::open_in_memory().unwrap();
        let d_focus_a = vault_service::upsert_dream(
            &db,
            make_test_dream(
                "d_test_a",
                "无尽商场的扶梯",
                "我在交叉扶梯上忽然学会了飞翔，朝玻璃穹顶上升。",
                "published",
            ),
            false,
        )
        .unwrap()
        .0;
        let d_focus_b = vault_service::upsert_dream(
            &db,
            make_test_dream(
                "d_test_b",
                "山顶的风筝",
                "风筝线断了但我顺着风落回柔软草地。",
                "published",
            ),
            false,
        )
        .unwrap()
        .0;
        let d_empty = vault_service::upsert_dream(
            &db,
            make_test_dream("d_test_empty", "", "   ", "draft"),
            false,
        )
        .unwrap()
        .0;

        let focused = vec![d_focus_a.id.clone(), d_focus_b.id.clone()];
        let folklore = resolve_skill(&db, "folklore").unwrap();
        let ctx = build_local_archive_context(
            &db,
            "帮我从周公解梦的角度解析这两个梦",
            &folklore,
            &focused,
        )
        .unwrap();

        assert_eq!(ctx.cited_dream_ids, focused);
        assert!(ctx.prompt_context.contains("无尽商场的扶梯"));
        assert!(ctx.prompt_context.contains("山顶的风筝"));
        assert!(!ctx.prompt_context.contains(&d_empty.id));
        assert!(!ctx.prompt_context.contains("未命名草稿"));
        assert!(!ctx.prompt_context.contains("海底车站系列"));
    }

    #[test]
    fn full_vault_context_skips_empty_drafts_when_body_dreams_exist() {
        let db = Database::open_in_memory().unwrap();
        let d_empty = vault_service::upsert_dream(
            &db,
            make_test_dream("d_empty_only", "", "", "draft"),
            false,
        )
        .unwrap()
        .0;

        let detective = resolve_skill(&db, "detective").unwrap();
        let ctx = build_local_archive_context(&db, "最近有什么反复场景", &detective, &[]).unwrap();
        assert!(!ctx.cited_dream_ids.contains(&d_empty.id));
        assert!(!ctx.prompt_context.contains(&d_empty.id));
    }

    #[test]
    fn folklore_system_prompt_prioritizes_human_tone_and_blocks_db_chatter() {
        let db = Database::open_in_memory().unwrap();
        let folklore = resolve_skill(&db, "folklore").unwrap();
        let prompt = build_system_prompt(&folklore, "上下文内容");
        assert!(prompt.contains("星梦助手"));
        assert!(prompt.contains("周公解梦"));
        assert!(prompt.contains("说人话"));
        assert!(prompt.contains("其余几篇未命名草稿没有正文"));
        assert!(!prompt.contains("```actions"));
        assert!(!prompt.contains("```entities"));
    }

    #[test]
    fn skill_catalog_crud_customize_reset_and_switches_work() {
        let db = Database::open_in_memory().unwrap();
        let skills = list_skills(&db).unwrap();
        assert_eq!(skills.len(), 6);
        assert!(skills.iter().any(|s| s.id == "jungian" && s.name == "荣格心理"));
        assert!(skills.iter().any(|s| s.id == "folklore" && s.name == "周公解梦"));

        // 自定义内置技能 & 还原默认
        let edited = upsert_skill(
            &db,
            AgentSkillSaveInput {
                id: Some("folklore".into()),
                slug: Some("folklore".into()),
                name: "周公速断".into(),
                icon: "🎋".into(),
                description: "精简直给版".into(),
                system_prompt: "只讲重点吉凶和三条生活建议".into(),
                starters: vec!["帮我直接断梦".into()],
                include_series: false,
                include_sleep: false,
                allow_actions: false,
                allow_entities: false,
            },
        )
        .unwrap();
        assert!(edited.is_builtin);
        assert!(edited.is_customized);
        assert_eq!(edited.name, "周公速断");

        let restored = reset_builtin_skill(&db, "folklore").unwrap();
        assert!(!restored.is_customized);
        assert_eq!(restored.name, "周公解梦");

        // 新建与删除自定义技能
        let custom = upsert_skill(
            &db,
            AgentSkillSaveInput {
                id: None,
                slug: Some("tarot-cyber".into()),
                name: "赛博塔罗解梦".into(),
                icon: "🔮".into(),
                description: "塔罗象征推演".into(),
                system_prompt: "用大阿卡纳意象拆解梦境转折。".into(),
                starters: vec!["抽三张牌呼应这场梦".into()],
                include_series: false,
                include_sleep: false,
                allow_actions: false,
                allow_entities: false,
            },
        )
        .unwrap();
        assert!(!custom.is_builtin);
        assert_eq!(custom.slug, "tarot-cyber");

        let custom_ctx = build_local_archive_context(&db, "玻璃", &custom, &[]).unwrap();
        assert!(!custom_ctx.prompt_context.contains("连续梦剧集设定"));
        assert!(!custom_ctx.prompt_context.contains("近 7 天睡眠观测节律"));

        // 内置不可删，自定义可删
        assert!(delete_skill(&db, "detective").is_err());
        delete_skill(&db, &custom.id).unwrap();
        assert_eq!(list_skills(&db).unwrap().len(), 6);
    }

    #[test]
    fn extracts_entities_and_actions_blocks_cleanly() {
        let sample = "分析完毕。\n```entities\n[{\"name\":\"玻璃花房\",\"type\":\"location\"}]\n```\n```actions\n[{\"actionType\":\"create_series\",\"title\":\"归纳连续剧《水镜车站》\",\"summary\":\"把 d1 归入系列\",\"dreamIds\":[\"d1\"],\"payload\":{\"seriesName\":\"水镜车站\"}}]\n```";
        let (after_ent, ents) = extract_suggested_entities_from_reply(sample);
        let (clean, acts) = extract_suggested_actions_from_reply(&after_ent);
        assert_eq!(clean, "分析完毕。");
        assert_eq!(ents.len(), 1);
        assert_eq!(ents[0].name, "玻璃花房");
        assert_eq!(acts.len(), 1);
        assert_eq!(acts[0].action_type, "create_series");
        assert_eq!(acts[0].title, "归纳连续剧《水镜车站》");
    }

    #[test]
    fn rewrites_github_blob_urls_and_enforces_https() {
        assert!(rewrite_github_skill_raw_url("http://example.com/SKILL.md").is_err());
        let rewritten = rewrite_github_skill_raw_url(
            "https://github.com/owner/repo/blob/main/skills/dream/SKILL.md",
        )
        .unwrap();
        assert_eq!(
            rewritten,
            "https://raw.githubusercontent.com/owner/repo/main/skills/dream/SKILL.md"
        );
    }
}
