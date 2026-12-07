use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

pub type SensoryMap = BTreeMap<String, u8>;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DreamActDto {
    pub id: String,
    pub dream_id: String,
    pub act_order: i64,
    pub title: String,
    pub transition_type: String,
    pub content: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiCandidateDto {
    pub name: String,
    #[serde(rename = "type")]
    pub entity_type: String,
    pub type_label: String,
    pub confidence: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiChatMessageDto {
    pub role: String,
    pub text: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub perspective: Option<String>,
    pub ts: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NovelChapterDto {
    pub id: String,
    pub title: String,
    pub body: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DreamRecordDto {
    pub id: String,
    pub title: String,
    pub raw_content: String,
    pub acts: Vec<DreamActDto>,
    pub date_type: String,
    pub dream_date: Option<String>,
    pub fuzzy_era: String,
    pub era_order: i64,
    pub era_label: String,
    pub dream_type: String,
    pub lucidity_score: u8,
    pub sensory_intensities: SensoryMap,
    pub emotion_tags: Vec<String>,
    pub reality_anchor: String,
    pub status: String,
    pub source_label: String,
    pub audio_path: Option<String>,
    pub series_id: Option<String>,
    pub is_public: bool,
    pub public_post_id: Option<String>,
    pub confirmed_entity_ids: Vec<String>,
    pub ai_suggestions: Vec<AiCandidateDto>,
    pub ai_chat: Vec<AiChatMessageDto>,
    pub novel_chapters: Vec<NovelChapterDto>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EntityDto {
    pub id: String,
    pub entity_type: String,
    pub name: String,
    pub normalized_name: String,
    pub aliases: Vec<String>,
    pub is_real_world: bool,
    pub description: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DreamSeriesDto {
    pub id: String,
    pub name: String,
    pub world_setting: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DesensitizeRuleDto {
    pub id: String,
    pub find_text: String,
    pub replace_text: String,
    pub is_regex: bool,
    pub priority: i64,
    pub enabled: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiffSegmentDto {
    pub text: String,
    pub replaced: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rule_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub original_text: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DesensitizePreviewDto {
    pub title_plain: String,
    pub body_plain: String,
    pub title_segments: Vec<DiffSegmentDto>,
    pub body_segments: Vec<DiffSegmentDto>,
    pub match_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SquareCommentDto {
    pub id: String,
    pub user: String,
    pub text: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SquarePostDto {
    pub id: String,
    pub author: String,
    pub time_label: String,
    pub title: String,
    pub excerpt: String,
    pub tags: Vec<String>,
    pub sensory_keys: Vec<String>,
    pub motifs: Vec<String>,
    pub lucidity: u8,
    pub likes: i64,
    pub comments: Vec<SquareCommentDto>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RealityLogDto {
    pub log_date: String,
    pub dream_recall_state: String, // "dreamed" | "vague" | "none"
    pub sleep_quality: Option<u8>,
    pub stress_level: Option<u8>,
    pub physio_tags: Vec<String>,
    pub notes: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DreamRelationDto {
    pub id: String,
    pub source_dream_id: String,
    pub target_dream_id: String,
    pub relation_type: String,
    pub similarity_score: f64,
    pub source: String,
    pub status: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultStateDto {
    pub theme: String,
    pub ai_mode: String,
    pub hero_collapsed: bool,
    pub celebration_enabled: bool,
    pub dreams: Vec<DreamRecordDto>,
    pub entities: Vec<EntityDto>,
    pub series: Vec<DreamSeriesDto>,
    pub dream_relations: Vec<DreamRelationDto>,
    pub desensitize_rules: Vec<DesensitizeRuleDto>,
    pub square_posts: Vec<SquarePostDto>,
    pub reality_logs: Vec<RealityLogDto>,
    pub celebrated_milestones: Vec<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiConfigDto {
    pub mode: String,
    pub cloud_base_url: String,
    pub cloud_model: String,
    pub has_cloud_api_key: bool,
    pub local_ollama_url: String,
    pub local_model: String,
    pub local_embed_model: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiSaveConfigInput {
    pub mode: String,
    pub cloud_base_url: String,
    pub cloud_model: String,
    pub cloud_api_key: Option<String>,
    pub clear_cloud_api_key: Option<bool>,
    pub local_ollama_url: String,
    pub local_model: String,
    pub local_embed_model: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchResultDto {
    pub dreams: Vec<DreamRecordDto>,
    pub entities: Vec<EntityDto>,
    pub query: String,
    pub elapsed_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AtlasNodePosDto {
    pub node_key: String,
    pub x: f64,
    pub y: f64,
    pub pinned: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultStatusDto {
    pub db_path: String,
    pub backup_dir: String,
    pub dream_count: usize,
    pub entity_count: usize,
    pub watch_dir: Option<String>,
    pub watching: bool,
    pub has_pin_lock: bool,
    pub sqlite_vec_enabled: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupResultDto {
    pub snapshot_path: String,
    pub created_at: String,
    pub pruned_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InboxSyncLogDto {
    pub id: String,
    pub source_channel: String,
    pub file_path: String,
    pub file_name: String,
    pub content_sha256: String,
    pub file_size: i64,
    pub dream_id: Option<String>,
    pub import_status: String,
    pub error_message: String,
    pub imported_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportSummaryDto {
    pub imported_count: usize,
    pub skipped_duplicate_count: usize,
    pub failed_count: usize,
    pub dream_ids: Vec<String>,
    pub logs: Vec<InboxSyncLogDto>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EntityMutationDto {
    pub dream_id: String,
    pub entity: EntityDto,
    pub confirmed_entity_ids: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiProviderDto {
    pub id: String,
    pub name: String,
    pub vendor_preset: String,
    pub protocol: String, // "openai_compat" | "anthropic" | "gemini" | "ollama"
    pub base_url: String,
    pub model: String,
    pub embed_model: String,
    pub selected_models: Vec<String>,
    pub is_active: bool,
    pub enabled: bool,
    pub has_api_key: bool,
    pub last_latency_ms: Option<i64>,
    pub last_test_ok: Option<bool>,
    pub sort_order: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiProviderSaveInput {
    pub id: Option<String>,
    pub name: String,
    pub vendor_preset: String,
    pub protocol: String,
    pub base_url: String,
    pub model: String,
    pub embed_model: Option<String>,
    pub selected_models: Option<Vec<String>>,
    pub api_key: Option<String>,
    pub clear_api_key: Option<bool>,
    pub activate: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProbeModelsInput {
    pub provider_id: Option<String>,
    pub protocol: String,
    pub base_url: String,
    pub api_key: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderModelItemDto {
    pub id: String,
    pub owned_by: String,
    pub context_window: Option<u64>,
    pub tags: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderTestResultDto {
    pub provider_id: String,
    pub ok: bool,
    pub latency_ms: u64,
    pub message: String,
    pub models: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentToolTraceDto {
    pub tool: String,
    pub summary: String,
    pub hit_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentActionSuggestionDto {
    pub id: String,
    pub action_type: String, // "create_series" | "assign_series" | "add_tags" | "set_reality_anchor"
    pub title: String,
    pub summary: String,
    pub dream_ids: Vec<String>,
    pub payload: serde_json::Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentMessageDto {
    pub id: String,
    pub session_id: String,
    pub role: String,
    pub content: String,
    pub skill_mode: String,
    pub provider_name: String,
    pub model_name: String,
    pub tool_trace: Vec<AgentToolTraceDto>,
    pub cited_dream_ids: Vec<String>,
    pub suggested_entities: Vec<AiCandidateDto>,
    pub suggested_actions: Vec<AgentActionSuggestionDto>,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentSessionDto {
    pub id: String,
    pub title: String,
    pub skill_mode: String,
    pub linked_dream_id: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentSendInput {
    pub session_id: String,
    pub skill_mode: String,
    pub content: String,
    pub linked_dream_id: Option<String>,
    #[serde(default)]
    pub linked_dream_ids: Option<Vec<String>>,
    pub stream_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentReplyDto {
    pub session: AgentSessionDto,
    pub user_message: AgentMessageDto,
    pub assistant_message: AgentMessageDto,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StoryBranchInput {
    pub dream_id: String,
    pub history_beats: Vec<String>,
    pub chosen_action: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StoryBranchResultDto {
    pub beat: String,
    pub choices: Vec<String>,
    pub is_ending: bool,
    pub provider_name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StoryboardPanelDto {
    pub panel_no: usize,
    pub shot: String,
    pub visual_prompt: String,
    pub narration: String,
    pub mood: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StoryboardResultDto {
    pub title: String,
    pub source: String,
    pub panels: Vec<StoryboardPanelDto>,
    pub markdown: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SimilarDreamDto {
    pub dream_id: String,
    pub score: i64,
    pub match_kind: String, // "hybrid" | "semantic" | "entity"
    pub shared_names: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VectorIndexStatusDto {
    pub total_dreams: usize,
    pub indexed_count: usize,
    pub model_name: String,
    pub sqlite_vec_enabled: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WhisperConfigDto {
    pub cli_path: String,
    pub model_path: String,
    pub api_model: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioTranscribeResultDto {
    pub text: String,
    pub engine: String, // "whisper_cpp" | "cloud_api" | "none"
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeProgressEvent {
    pub task_id: String,
    pub component: String, // "whisper" | "ollama" | "ollama_model"
    pub stage: String,     // "downloading" | "extracting" | "verifying" | "pulling" | "done" | "error"
    pub message: String,
    pub downloaded_bytes: u64,
    pub total_bytes: Option<u64>,
    pub percent: u8,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeStatusDto {
    pub whisper_cli_ready: bool,
    pub whisper_model_ready: bool,
    pub whisper_ready: bool,
    pub whisper_cli_path: String,
    pub whisper_model_path: String,
    pub whisper_model_name: String,
    pub whisper_api_model: String,
    pub whisper_managed_bytes: u64,
    pub ollama_installed: bool,
    pub ollama_binary_path: String,
    pub ollama_running: bool,
    pub ollama_models: Vec<String>,
    pub ai_mode: String,
    pub active_provider_name: String,
    pub active_provider_protocol: String,
    pub active_embed_model: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EmbedProbeResultDto {
    pub supported: bool,
    pub provider_name: String,
    pub protocol: String,
    pub current_embed_model: String,
    pub available_models: Vec<String>,
    pub tested_model: String,
    pub dim: Option<usize>,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentSkillDto {
    pub id: String,
    pub slug: String,
    pub name: String,
    pub icon: String,
    pub description: String,
    pub system_prompt: String,
    pub starters: Vec<String>,
    pub include_series: bool,
    pub include_sleep: bool,
    pub allow_actions: bool,
    pub allow_entities: bool,
    pub is_builtin: bool,
    pub is_customized: bool,
    pub sort_order: i64,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentSkillSaveInput {
    pub id: Option<String>,
    pub slug: Option<String>,
    pub name: String,
    pub icon: String,
    pub description: String,
    pub system_prompt: String,
    pub starters: Vec<String>,
    pub include_series: bool,
    pub include_sleep: bool,
    pub allow_actions: bool,
    pub allow_entities: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateConfigDto {
    pub channel: String,
    pub auto_check: bool,
    pub current_version: String,
    pub current_sha: String,
    pub build_channel: String,
    pub current_exe_path: String,
    pub current_exe_dir: String,
    pub can_in_place_update: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateAssetDto {
    pub name: String,
    pub platform: String,
    pub arch: String,
    pub kind: String,
    pub size: u64,
    pub sha256: String,
    pub download_url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCheckResultDto {
    pub has_update: bool,
    pub channel: String,
    pub current_version: String,
    pub current_sha: String,
    pub latest_version: String,
    pub latest_sha: String,
    pub tag: String,
    pub published_at: String,
    pub release_notes: String,
    pub html_url: String,
    pub asset: Option<UpdateAssetDto>,
    pub can_in_place_update: bool,
    pub install_dir: String,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateDownloadResultDto {
    pub staged_path: String,
    pub sha256: String,
    pub size: u64,
    pub asset_name: String,
    pub asset_kind: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateProgressEvent {
    pub stage: String,
    pub message: String,
    pub downloaded_bytes: u64,
    pub total_bytes: Option<u64>,
    pub percent: u8,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupSnapshotInfoDto {
    pub file_name: String,
    pub path: String,
    pub size_bytes: u64,
    pub created_at: String,
    pub kind: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WebDavConfigDto {
    pub enabled: bool,
    pub endpoint: String,
    pub username: String,
    pub remote_path: String,
    pub has_password: bool,
    pub has_passphrase: bool,
    pub last_sync_at: Option<String>,
    pub last_sync_status: Option<String>,
    #[serde(default)]
    pub include_media: bool,
    #[serde(default)]
    pub last_remote_etag: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WebDavSyncResultDto {
    pub ok: bool,
    pub direction: String,
    pub message: String,
    pub synced_at: String,
    pub remote_size_bytes: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopPrefsDto {
    pub close_to_tray: bool,
    pub zen_hotkey: String,
    #[serde(default)]
    pub autostart: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LucidPrefsDto {
    pub enabled: bool,
    pub interval_minutes: i64,
    pub start_hour: i64,
    pub end_hour: i64,
    #[serde(default)]
    pub pinned_signs: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LanDropStatusDto {
    pub running: bool,
    pub url: String,
    pub pin: String,
    pub port: u16,
    pub received_count: u64,
    #[serde(default)]
    pub local_ips: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DreamMediaDto {
    pub id: String,
    pub dream_id: String,
    pub kind: String,
    pub panel_no: Option<i64>,
    pub prompt: String,
    pub rel_path: String,
    pub provider_name: String,
    pub model_name: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SeriesBibleEntryDto {
    pub id: String,
    pub series_id: String,
    pub category: String,
    pub title: String,
    pub content: String,
    pub status: String,
    pub linked_dream_ids: Vec<String>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SeriesBibleUpsertInput {
    pub id: Option<String>,
    pub series_id: String,
    pub category: String,
    pub title: String,
    pub content: String,
    pub status: String,
    pub linked_dream_ids: Vec<String>,
}
