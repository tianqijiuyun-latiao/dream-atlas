mod chat;
mod creative;
mod embeddings;
mod providers;

pub use chat::{call_provider_messages, call_provider_messages_stream, extract_entities_for_dream, interpret_reply_for_dream};
pub use creative::{generate_story_branch, generate_storyboard};
pub use embeddings::{
    embed_text_with_provider, find_similar_dreams_hybrid, get_vector_status,
    probe_embedding_capabilities, rebuild_all_embeddings, search_semantic_dream_ids_by_text,
    search_semantic_dream_ids_by_vec, set_active_provider_embed_model, store_dream_vector,
};
pub(crate) use embeddings::is_embedding_model_id;
pub use providers::{
    activate_provider, delete_provider, fetch_provider_models, get_active_provider, get_ai_config,
    get_provider_by_id, list_providers, probe_provider_models,
    resolve_active_provider_for_runtime, save_ai_config, test_ai_connection,
    test_provider_connection, upsert_provider,
};
pub(crate) use chat::normalize_openai_endpoint_urls;

#[cfg(test)]
use chat::{build_openai_chat_payload, is_html_response, is_reasoning_model, normalize_openai_chat_urls};
#[cfg(test)]
use crate::db::Database;
#[cfg(test)]
use crate::models::{AiProviderDto, AiProviderSaveInput};
#[cfg(test)]
use serde_json::json;

pub(super) fn type_label(t: &str) -> &'static str {
    match t {
        "person" => "人物",
        "location" => "地点",
        _ => "意象",
    }
}


#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn offline_mode_hard_blocks_ai_without_network() {
        let db = Database::open_in_memory().unwrap();
        let rt = tokio::runtime::Runtime::new().unwrap();
        let err = rt
            .block_on(extract_entities_for_dream(&db, "d1"))
            .unwrap_err();
        let payload = err.into_payload();
        assert_eq!(payload.code, "ERR_AI_DISABLED");
        assert_eq!(payload.fallback_action.as_deref(), Some("switch_local_ai"));
    }

    #[test]
    fn cc_switch_provider_activation_maintains_single_active() {
        let db = Database::open_in_memory().unwrap();
        let initial = list_providers(&db).unwrap();
        assert!(initial.len() >= 4);
        assert_eq!(initial.iter().filter(|p| p.is_active).count(), 1);

        let updated = activate_provider(&db, "prov_deepseek").unwrap();
        let active: Vec<&AiProviderDto> = updated.iter().filter(|p| p.is_active).collect();
        assert_eq!(active.len(), 1);
        assert_eq!(active[0].id, "prov_deepseek");
        assert_eq!(get_ai_config(&db).unwrap().mode, "cloud");

        let back = activate_provider(&db, "prov_ollama").unwrap();
        assert_eq!(back.iter().find(|p| p.is_active).unwrap().id, "prov_ollama");
        assert_eq!(get_ai_config(&db).unwrap().mode, "local");
    }

    #[test]
    fn provider_selected_models_round_trips_and_deduplicates() {
        let db = Database::open_in_memory().unwrap();
        let saved = upsert_provider(
            &db,
            AiProviderSaveInput {
                id: Some("prov_deepseek".into()),
                name: "DeepSeek 官方".into(),
                vendor_preset: "deepseek".into(),
                protocol: "openai_compat".into(),
                base_url: "https://api.deepseek.com/v1".into(),
                model: "deepseek-chat".into(),
                embed_model: None,
                selected_models: Some(vec![
                    "deepseek-chat".into(),
                    "deepseek-reasoner".into(),
                    "deepseek-chat".into(),
                ]),
                api_key: None,
                clear_api_key: None,
                activate: Some(false),
            },
        )
        .unwrap();
        let ds = saved.iter().find(|p| p.id == "prov_deepseek").unwrap();
        assert_eq!(
            ds.selected_models,
            vec!["deepseek-chat".to_string(), "deepseek-reasoner".to_string()]
        );
    }

    #[test]
    fn dream_vector_cosine_recall_finds_nearest_neighbor() {
        let db = Database::open_in_memory().unwrap();
        store_dream_vector(&db, "d1", "test-embed", &[1.0, 0.0, 0.0], "glass station").unwrap();
        store_dream_vector(&db, "d2", "test-embed", &[0.95, 0.05, 0.0], "transparent platform").unwrap();
        store_dream_vector(&db, "d3", "test-embed", &[0.0, 1.0, 0.0], "totally unrelated forest").unwrap();

        let status = get_vector_status(&db).unwrap();
        assert_eq!(status.indexed_count, 3);

        let hits = find_similar_dreams_hybrid(&db, "d1", 5).unwrap();
        assert!(!hits.is_empty());
        assert_eq!(hits[0].dream_id, "d2");
        assert!(hits[0].score >= 95);
    }

    #[test]
    fn openai_chat_url_normalization_and_reasoning_detection() {
        assert_eq!(
            normalize_openai_chat_urls("https://relay-test.example.com/"),
            vec![
                "https://relay-test.example.com/v1/chat/completions".to_string(),
                "https://relay-test.example.com/chat/completions".to_string(),
            ]
        );
        assert_eq!(
            normalize_openai_endpoint_urls("https://relay-test.example.com/", "models"),
            vec![
                "https://relay-test.example.com/v1/models".to_string(),
                "https://relay-test.example.com/models".to_string(),
            ]
        );
        assert_eq!(
            normalize_openai_chat_urls("https://api.openai.com/v1/"),
            vec!["https://api.openai.com/v1/chat/completions".to_string()]
        );
        assert_eq!(
            normalize_openai_chat_urls("https://relay.example.com/v1/chat/completions"),
            vec!["https://relay.example.com/v1/chat/completions".to_string()]
        );
        assert!(is_html_response("text/html; charset=utf-8", "<!doctype html>"));
        assert!(!is_html_response("application/json", "{\"data\":[]}"));

        assert!(is_reasoning_model("gpt-6.2-sol"));
        assert!(is_reasoning_model("o3-mini"));
        assert!(!is_reasoning_model("deepseek-chat"));

        let reasoning_payload = build_openai_chat_payload("gpt-6.2-sol", &[], true, None);
        assert!(reasoning_payload.get("temperature").is_none());
        assert_eq!(reasoning_payload["stream"], json!(true));

        let standard_payload = build_openai_chat_payload("deepseek-chat", &[], true, None);
        assert_eq!(standard_payload["temperature"], json!(0.45));
    }

    #[test]
    fn embedding_model_filter_identifies_relay_and_ollama_models() {
        assert!(is_embedding_model_id("snowflake/arctic-embed-l"));
        assert!(is_embedding_model_id("nvidia/embed-qa-4"));
        assert!(is_embedding_model_id("nomic-embed-text:latest"));
        assert!(is_embedding_model_id("BAAI/bge-m3"));
        assert!(is_embedding_model_id("text-embedding-3-small"));
        assert!(!is_embedding_model_id("deepseek-v4-flash"));
        assert!(!is_embedding_model_id("gpt-4o"));
    }

    #[test]
    fn sqlite_vec_768_knn_and_zero_alloc_fallback_match_top_k() {
        let db = Database::open_in_memory().unwrap();
        assert!(db.sqlite_vec_enabled(), "sqlite-vec should be active in test");

        let mut v1 = vec![0.0_f32; 768];
        v1[0] = 1.0;
        let mut v2 = vec![0.0_f32; 768];
        v2[0] = 0.94;
        v2[1] = 0.34;
        let mut v3 = vec![0.0_f32; 768];
        v3[2] = 1.0;

        store_dream_vector(&db, "d1", "bge-768", &v1, "text1").unwrap();
        store_dream_vector(&db, "d2", "bge-768", &v2, "text2").unwrap();
        store_dream_vector(&db, "d3", "bge-768", &v3, "text3").unwrap();

        let vec_hits = search_semantic_dream_ids_by_vec(&db, &v1, Some("d1"), 5).unwrap();
        assert_eq!(vec_hits.len(), 1);
        assert_eq!(vec_hits[0].0, "d2");
        assert!(vec_hits[0].1 > 0.90);

        let hybrid_768 = find_similar_dreams_hybrid(&db, "d1", 5).unwrap();
        assert!(!hybrid_768.is_empty());
        assert_eq!(hybrid_768[0].dream_id, "d2");

        // Zero-alloc fallback path (dim != 768)
        store_dream_vector(&db, "d4", "mini-4", &[0.0, 0.0, 1.0, 0.0], "t4").unwrap();
        store_dream_vector(&db, "d5", "mini-4", &[0.0, 0.0, 0.95, 0.25], "t5").unwrap();
        let fallback_hits =
            search_semantic_dream_ids_by_vec(&db, &[0.0, 0.0, 1.0, 0.0], Some("d4"), 3).unwrap();
        assert_eq!(fallback_hits.len(), 1);
        assert_eq!(fallback_hits[0].0, "d5");
        assert!(fallback_hits[0].1 > 0.95);
    }
}
