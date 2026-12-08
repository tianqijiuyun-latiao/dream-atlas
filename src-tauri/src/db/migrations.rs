use crate::error::AppResult;
use rusqlite::Connection;

const SCHEMA_V1: &str = include_str!("../../../db/schema.sql");

const SCHEMA_V2: &str = r#"
CREATE TABLE IF NOT EXISTS app_settings (
    key        TEXT PRIMARY KEY,
    value      TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS square_posts (
    id           TEXT PRIMARY KEY,
    author       TEXT NOT NULL,
    time_label   TEXT NOT NULL,
    title        TEXT NOT NULL,
    excerpt      TEXT NOT NULL,
    tags         TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(tags)),
    sensory_keys TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(sensory_keys)),
    motifs       TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(motifs)),
    lucidity     INTEGER NOT NULL DEFAULT 3,
    likes        INTEGER NOT NULL DEFAULT 0,
    comments     TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(comments)),
    created_at   TEXT NOT NULL
);

CREATE VIRTUAL TABLE IF NOT EXISTS dreams_search_tokens USING fts5(
    dream_id UNINDEXED,
    title_tokens,
    content_tokens,
    meta_tokens,
    tokenize = 'unicode61 remove_diacritics 1'
);
"#;

const SCHEMA_VEC: &str = r#"
CREATE VIRTUAL TABLE IF NOT EXISTS dream_embeddings USING vec0(
    dream_id TEXT PRIMARY KEY,
    embedding float[768] distance_metric=cosine,
    +model_name TEXT,
    +content_hash TEXT,
    +updated_at TEXT
);
"#;

pub fn run_migrations(conn: &Connection, sqlite_vec_loaded: bool) -> AppResult<bool> {
    let current_version: i64 = conn.query_row("PRAGMA user_version", [], |r| r.get(0))?;

    if current_version < 1 {
        conn.execute_batch(SCHEMA_V1)?;
        conn.execute_batch("PRAGMA user_version = 1;")?;
    }

    if current_version < 2 {
        conn.execute_batch(SCHEMA_V2)?;
        conn.execute_batch("PRAGMA user_version = 2;")?;
    }

    if current_version < 3 {
        let mut stmt = conn.prepare("PRAGMA table_info(reality_logs)")?;
        let has_col = stmt
            .query_map([], |r| r.get::<_, String>(1))?
            .flatten()
            .any(|name| name == "dream_recall_state");
        drop(stmt);
        if !has_col {
            conn.execute_batch(
                "ALTER TABLE reality_logs ADD COLUMN dream_recall_state TEXT NOT NULL DEFAULT 'dreamed';",
            )?;
        }
        conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS streak_milestones (
                milestone_days INTEGER PRIMARY KEY,
                unlocked_at    TEXT NOT NULL,
                celebrated     INTEGER NOT NULL DEFAULT 1
             );
             PRAGMA user_version = 3;",
        )?;
    }

    if current_version < 4 {
        conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS ai_providers (
                id              TEXT PRIMARY KEY,
                name            TEXT NOT NULL,
                vendor_preset   TEXT NOT NULL,
                protocol        TEXT NOT NULL CHECK (protocol IN ('openai_compat', 'anthropic', 'gemini', 'ollama')),
                base_url        TEXT NOT NULL,
                model           TEXT NOT NULL,
                embed_model     TEXT NOT NULL DEFAULT '',
                is_active       INTEGER NOT NULL DEFAULT 0 CHECK (is_active IN (0, 1)),
                enabled         INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
                sort_order      INTEGER NOT NULL DEFAULT 100,
                last_latency_ms INTEGER,
                last_test_ok    INTEGER,
                created_at      TEXT NOT NULL,
                updated_at      TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS agent_sessions (
                id              TEXT PRIMARY KEY,
                title           TEXT NOT NULL,
                skill_mode      TEXT NOT NULL DEFAULT 'detective',
                linked_dream_id TEXT,
                created_at      TEXT NOT NULL,
                updated_at      TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS agent_messages (
                id                 TEXT PRIMARY KEY,
                session_id         TEXT NOT NULL REFERENCES agent_sessions(id) ON DELETE CASCADE,
                role               TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'system')),
                content            TEXT NOT NULL,
                skill_mode         TEXT NOT NULL DEFAULT 'detective',
                provider_name      TEXT NOT NULL DEFAULT '',
                model_name         TEXT NOT NULL DEFAULT '',
                tool_trace         TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(tool_trace)),
                cited_dream_ids    TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(cited_dream_ids)),
                suggested_entities TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(suggested_entities)),
                created_at         TEXT NOT NULL
            );

            CREATE INDEX IF NOT EXISTS idx_agent_messages_session
                ON agent_messages(session_id, created_at ASC);
            PRAGMA user_version = 4;",
        )?;

        let p_count: i64 =
            conn.query_row("SELECT COUNT(*) FROM ai_providers", [], |r| r.get(0))?;
        if p_count == 0 {
            let now = "2026-12-05T00:00:00.000Z";
            let presets = [
                ("prov_deepseek", "DeepSeek 官方", "deepseek", "openai_compat", "https://api.deepseek.com/v1", "deepseek-chat", "", 0i64, 10i64),
                ("prov_openai", "OpenAI", "openai", "openai_compat", "https://api.openai.com/v1", "gpt-4o-mini", "text-embedding-3-small", 0, 20),
                ("prov_claude", "Anthropic Claude", "anthropic", "anthropic", "https://api.anthropic.com", "claude-3-5-sonnet-latest", "", 0, 30),
                ("prov_ollama", "本地 Ollama (隐私离线)", "ollama", "ollama", "http://127.0.0.1:11434", "qwen2.5:7b", "nomic-embed-text", 1, 40),
            ];
            for (id, name, preset, proto, url, model, embed, active, order) in presets {
                conn.execute(
                    "INSERT INTO ai_providers(id, name, vendor_preset, protocol, base_url, model, embed_model, is_active, enabled, sort_order, created_at, updated_at)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 1, ?9, ?10, ?11)",
                    rusqlite::params![id, name, preset, proto, url, model, embed, active, order, now, now],
                )?;
            }
        }
    }

    if current_version < 5 {
        let has_selected_models: bool = {
            let mut stmt = conn.prepare("PRAGMA table_info(ai_providers)")?;
            let cols = stmt
                .query_map([], |r| r.get::<_, String>(1))?
                .collect::<rusqlite::Result<Vec<_>>>()?;
            cols.iter().any(|c| c == "selected_models")
        };
        if !has_selected_models {
            conn.execute_batch(
                "ALTER TABLE ai_providers ADD COLUMN selected_models TEXT NOT NULL DEFAULT '[]';",
            )?;
        }
        conn.execute_batch("PRAGMA user_version = 5;")?;
    }

    if current_version < 6 {
        let has_suggested_actions: bool = {
            let mut stmt = conn.prepare("PRAGMA table_info(agent_messages)")?;
            let cols = stmt
                .query_map([], |r| r.get::<_, String>(1))?
                .collect::<rusqlite::Result<Vec<_>>>()?;
            cols.iter().any(|c| c == "suggested_actions")
        };
        if !has_suggested_actions {
            conn.execute_batch(
                "ALTER TABLE agent_messages ADD COLUMN suggested_actions TEXT NOT NULL DEFAULT '[]';",
            )?;
        }
        conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS dream_vectors (
                dream_id     TEXT PRIMARY KEY REFERENCES dreams(id) ON DELETE CASCADE,
                model_name   TEXT NOT NULL,
                dim          INTEGER NOT NULL,
                vector_blob  BLOB NOT NULL,
                content_hash TEXT NOT NULL,
                updated_at   TEXT NOT NULL
             );
             PRAGMA user_version = 6;",
        )?;
    }

    if current_version < 7 {
        conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS agent_skills (
                id                 TEXT PRIMARY KEY,
                slug               TEXT NOT NULL UNIQUE,
                name               TEXT NOT NULL,
                icon               TEXT NOT NULL DEFAULT '✦',
                description        TEXT NOT NULL DEFAULT '',
                system_prompt      TEXT NOT NULL,
                starters_json      TEXT NOT NULL DEFAULT '[]',
                include_series     INTEGER NOT NULL DEFAULT 1,
                include_sleep      INTEGER NOT NULL DEFAULT 0,
                allow_actions      INTEGER NOT NULL DEFAULT 1,
                allow_entities     INTEGER NOT NULL DEFAULT 0,
                is_builtin         INTEGER NOT NULL DEFAULT 0,
                is_customized      INTEGER NOT NULL DEFAULT 0,
                sort_order         INTEGER NOT NULL DEFAULT 100,
                created_at         TEXT NOT NULL,
                updated_at         TEXT NOT NULL
             );
             PRAGMA user_version = 7;",
        )?;
    }

    if current_version < 8 {
        conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS dream_media (
                id            TEXT PRIMARY KEY,
                dream_id      TEXT NOT NULL REFERENCES dreams(id) ON DELETE CASCADE,
                kind          TEXT NOT NULL,
                panel_no      INTEGER,
                prompt        TEXT NOT NULL DEFAULT '',
                rel_path      TEXT NOT NULL,
                provider_name TEXT NOT NULL DEFAULT '',
                model_name    TEXT NOT NULL DEFAULT '',
                created_at    TEXT NOT NULL
             );
             CREATE INDEX IF NOT EXISTS idx_dream_media_dream
                ON dream_media(dream_id, created_at DESC);

             CREATE TABLE IF NOT EXISTS series_bible_entries (
                id               TEXT PRIMARY KEY,
                series_id        TEXT NOT NULL REFERENCES dream_series(id) ON DELETE CASCADE,
                category         TEXT NOT NULL,
                title            TEXT NOT NULL,
                content          TEXT NOT NULL DEFAULT '',
                status           TEXT NOT NULL DEFAULT 'open',
                linked_dream_ids TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(linked_dream_ids)),
                created_at       TEXT NOT NULL,
                updated_at       TEXT NOT NULL
             );
             CREATE INDEX IF NOT EXISTS idx_series_bible_series
                ON series_bible_entries(series_id, updated_at DESC);

             PRAGMA user_version = 8;",
        )?;
    }

    if current_version < 9 {
        conn.execute_batch(
            "DROP TRIGGER IF EXISTS trg_dreams_fts_insert;
             DROP TRIGGER IF EXISTS trg_dreams_fts_delete;
             DROP TRIGGER IF EXISTS trg_dreams_fts_update;
             DROP TABLE IF EXISTS dreams_fts;

             CREATE INDEX IF NOT EXISTS idx_dreams_title_norm
                 ON dreams(LOWER(TRIM(title)));
             CREATE INDEX IF NOT EXISTS idx_dreams_era_created
                 ON dreams(era_order DESC, created_at DESC);

             CREATE TEMP TABLE _tmp_fts_align AS
             SELECT d.rowid AS dream_rowid,
                    MAX(t.dream_id) AS dream_id,
                    MAX(t.title_tokens) AS title_tokens,
                    MAX(t.content_tokens) AS content_tokens,
                    MAX(t.meta_tokens) AS meta_tokens
             FROM dreams_search_tokens t
             JOIN dreams d ON d.id = t.dream_id
             GROUP BY d.rowid;

             DELETE FROM dreams_search_tokens;

             INSERT INTO dreams_search_tokens(rowid, dream_id, title_tokens, content_tokens, meta_tokens)
             SELECT dream_rowid, dream_id, title_tokens, content_tokens, meta_tokens
             FROM _tmp_fts_align;

             DROP TABLE _tmp_fts_align;
             PRAGMA user_version = 9;",
        )?;
    }

    let mut vec_ready = false;
    if sqlite_vec_loaded {
        if conn.execute_batch(SCHEMA_VEC).is_ok() {
            vec_ready = true;
        }
    }

    Ok(vec_ready)
}
