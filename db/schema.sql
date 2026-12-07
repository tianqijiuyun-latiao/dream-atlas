-- ============================================================================
-- Dream Atlas 本地核心数据库 Schema (SQLite 3.45+)
-- 对齐 docs/04-detailed-design.md 第 2.1 ~ 2.4 节
-- ============================================================================
PRAGMA foreign_keys = ON;
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
PRAGMA busy_timeout = 5000;
-- 迁移版本号由桌面端 Migration Runner 维护 (当前基线版本 = 1)
-- PRAGMA user_version = 1;

-- 1. 连续梦剧集表 (FR-205, FR-305)
CREATE TABLE IF NOT EXISTS dream_series (
    id            TEXT PRIMARY KEY,
    name          TEXT NOT NULL CHECK (length(trim(name)) > 0),
    world_setting TEXT NOT NULL DEFAULT '',
    created_at    TEXT NOT NULL,
    updated_at    TEXT NOT NULL
);

-- 2. 现实状态锚点日志表 (FR-502)
CREATE TABLE IF NOT EXISTS reality_logs (
    log_date      TEXT PRIMARY KEY CHECK (log_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
    sleep_quality INTEGER CHECK (sleep_quality IS NULL OR (sleep_quality BETWEEN 1 AND 5)),
    stress_level  INTEGER CHECK (stress_level IS NULL OR (stress_level BETWEEN 1 AND 5)),
    physio_tags   TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(physio_tags)),
    notes         TEXT NOT NULL DEFAULT '',
    created_at    TEXT NOT NULL,
    updated_at    TEXT NOT NULL
);

-- 3. 梦境主表 (FR-101 ~ FR-106, FR-201 ~ FR-203, FR-603, FR-605)
CREATE TABLE IF NOT EXISTS dreams (
    id                  TEXT PRIMARY KEY,
    title               TEXT NOT NULL DEFAULT '',
    raw_content         TEXT NOT NULL DEFAULT '',
    date_type           TEXT NOT NULL DEFAULT 'exact'
                        CHECK (date_type IN ('exact', 'fuzzy')),
    dream_date          TEXT,
    fuzzy_era           TEXT NOT NULL DEFAULT '',
    era_order           INTEGER NOT NULL DEFAULT 0,
    era_label           TEXT NOT NULL DEFAULT '',
    dream_type          TEXT NOT NULL DEFAULT 'normal'
                        CHECK (dream_type IN ('normal', 'vivid', 'lucid', 'nightmare', 'recurring')),
    lucidity_score      INTEGER NOT NULL DEFAULT 3
                        CHECK (lucidity_score BETWEEN 1 AND 5),
    sensory_intensities TEXT NOT NULL DEFAULT '{}'
                        CHECK (json_valid(sensory_intensities)),
    emotion_tags        TEXT NOT NULL DEFAULT '[]'
                        CHECK (json_valid(emotion_tags)),
    reality_anchor      TEXT NOT NULL DEFAULT '',
    reality_log_date    TEXT REFERENCES reality_logs(log_date) ON DELETE SET NULL,
    status              TEXT NOT NULL DEFAULT 'draft'
                        CHECK (status IN ('draft', 'organized')),
    source_label        TEXT NOT NULL DEFAULT '桌面端记录',
    audio_path          TEXT,
    series_id           TEXT REFERENCES dream_series(id) ON DELETE SET NULL,
    is_public           INTEGER NOT NULL DEFAULT 0 CHECK (is_public IN (0, 1)),
    public_post_id      TEXT,
    published_at        TEXT,
    created_at          TEXT NOT NULL,
    updated_at          TEXT NOT NULL,
    CHECK (
        (date_type = 'exact' AND dream_date IS NOT NULL AND dream_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]')
        OR
        (date_type = 'fuzzy' AND dream_date IS NULL)
    )
);

-- 4. 梦境场景分幕表 (FR-203)
CREATE TABLE IF NOT EXISTS dream_acts (
    id              TEXT PRIMARY KEY,
    dream_id        TEXT NOT NULL REFERENCES dreams(id) ON DELETE CASCADE,
    act_order       INTEGER NOT NULL CHECK (act_order >= 0),
    title           TEXT NOT NULL DEFAULT '',
    transition_type TEXT NOT NULL DEFAULT '自然过渡'
                    CHECK (transition_type IN ('自然过渡', '场景突跳', '感官骤变', '清醒觉醒')),
    content         TEXT NOT NULL DEFAULT '',
    created_at      TEXT NOT NULL,
    updated_at      TEXT NOT NULL,
    UNIQUE (dream_id, act_order)
);

-- 5. 世界观实体表 (FR-204, FR-304；symbol 涵盖意象与物品)
CREATE TABLE IF NOT EXISTS entities (
    id              TEXT PRIMARY KEY,
    entity_type     TEXT NOT NULL
                    CHECK (entity_type IN ('person', 'location', 'symbol')),
    name            TEXT NOT NULL CHECK (length(trim(name)) > 0),
    normalized_name TEXT NOT NULL UNIQUE,
    aliases         TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(aliases)),
    is_real_world   INTEGER NOT NULL DEFAULT 0 CHECK (is_real_world IN (0, 1)),
    description     TEXT NOT NULL DEFAULT '',
    created_at      TEXT NOT NULL,
    updated_at      TEXT NOT NULL
);

-- 6. 梦境-实体关联表 (支持 manual/ai_suggested 与 confirmed/pending/rejected 流转, FR-204, FR-401)
CREATE TABLE IF NOT EXISTS dream_entity_links (
    dream_id      TEXT NOT NULL REFERENCES dreams(id) ON DELETE CASCADE,
    entity_id     TEXT NOT NULL REFERENCES entities(id) ON DELETE CASCADE,
    role_context  TEXT NOT NULL DEFAULT '',
    source        TEXT NOT NULL DEFAULT 'manual'
                  CHECK (source IN ('manual', 'ai_suggested')),
    status        TEXT NOT NULL DEFAULT 'confirmed'
                  CHECK (status IN ('confirmed', 'pending', 'rejected')),
    link_origin   TEXT NOT NULL DEFAULT 'inline'
                  CHECK (link_origin IN ('inline', 'panel', 'ai')),
    confidence    REAL CHECK (confidence IS NULL OR (confidence >= 0.0 AND confidence <= 1.0)),
    mention_count INTEGER NOT NULL DEFAULT 1 CHECK (mention_count >= 0),
    created_at    TEXT NOT NULL,
    updated_at    TEXT NOT NULL,
    PRIMARY KEY (dream_id, entity_id)
);

-- 7. 跨梦境关联边表 (FR-205, FR-301)
CREATE TABLE IF NOT EXISTS dream_relations (
    id               TEXT PRIMARY KEY,
    source_dream_id  TEXT NOT NULL REFERENCES dreams(id) ON DELETE CASCADE,
    target_dream_id  TEXT NOT NULL REFERENCES dreams(id) ON DELETE CASCADE,
    relation_type    TEXT NOT NULL
                     CHECK (relation_type IN ('sequel', 'same_location', 'same_person', 'similar_vibe', 'shared_sensory')),
    similarity_score REAL NOT NULL DEFAULT 0.0
                     CHECK (similarity_score >= 0.0 AND similarity_score <= 1.0),
    source           TEXT NOT NULL DEFAULT 'manual'
                     CHECK (source IN ('manual', 'ai_suggested')),
    status           TEXT NOT NULL DEFAULT 'confirmed'
                     CHECK (status IN ('confirmed', 'pending', 'rejected')),
    created_at       TEXT NOT NULL,
    CHECK (source_dream_id <> target_dream_id),
    UNIQUE (source_dream_id, target_dream_id, relation_type)
);

-- 8. AI 衍生内容与剧场章节挂载表 (FR-402, FR-403, FR-405)
CREATE TABLE IF NOT EXISTS ai_artifacts (
    id              TEXT PRIMARY KEY,
    dream_id        TEXT REFERENCES dreams(id) ON DELETE CASCADE,
    series_id       TEXT REFERENCES dream_series(id) ON DELETE CASCADE,
    artifact_type   TEXT NOT NULL
                    CHECK (artifact_type IN ('qa_interpret', 'novel_chapter', 'storyboard', 'cover_image', 'story_branch_tree')),
    perspective     TEXT CHECK (perspective IS NULL OR perspective IN ('psychology', 'continuity', 'folklore')),
    title           TEXT NOT NULL DEFAULT '',
    content_or_path TEXT NOT NULL,
    model_name      TEXT NOT NULL DEFAULT 'local_rule_engine',
    ai_mode         TEXT NOT NULL DEFAULT 'offline'
                    CHECK (ai_mode IN ('offline', 'cloud', 'local')),
    created_at      TEXT NOT NULL,
    updated_at      TEXT NOT NULL,
    CHECK (dream_id IS NOT NULL OR series_id IS NOT NULL)
);

-- 9. 全局脱敏词典规则表 (FR-603, FR-404, FR-504)
CREATE TABLE IF NOT EXISTS desensitize_rules (
    id           TEXT PRIMARY KEY,
    find_text    TEXT NOT NULL UNIQUE CHECK (length(find_text) > 0),
    replace_text TEXT NOT NULL CHECK (length(replace_text) > 0),
    is_regex     INTEGER NOT NULL DEFAULT 0 CHECK (is_regex IN (0, 1)),
    priority     INTEGER NOT NULL DEFAULT 100,
    enabled      INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
    created_at   TEXT NOT NULL,
    updated_at   TEXT NOT NULL
);

-- 10. 手机碎片与同步目录导入防重日志表 (FR-105)
CREATE TABLE IF NOT EXISTS sync_inbox_logs (
    id             TEXT PRIMARY KEY,
    source_channel TEXT NOT NULL
                   CHECK (source_channel IN ('paste', 'file_drop', 'watch_dir', 'mobile_sync')),
    file_path      TEXT NOT NULL DEFAULT '',
    file_name      TEXT NOT NULL DEFAULT '',
    content_sha256 TEXT NOT NULL,
    file_size      INTEGER NOT NULL DEFAULT 0 CHECK (file_size >= 0),
    dream_id       TEXT REFERENCES dreams(id) ON DELETE SET NULL,
    import_status  TEXT NOT NULL DEFAULT 'imported'
                   CHECK (import_status IN ('imported', 'skipped_duplicate', 'failed')),
    error_message  TEXT NOT NULL DEFAULT '',
    imported_at    TEXT NOT NULL
);

-- 11. Atlas 星云图谱力导向布局坐标缓存表 (FR-301, FR-303)
CREATE TABLE IF NOT EXISTS atlas_layout_cache (
    node_key       TEXT PRIMARY KEY,
    x              REAL NOT NULL,
    y              REAL NOT NULL,
    pinned         INTEGER NOT NULL DEFAULT 0 CHECK (pinned IN (0, 1)),
    layout_version INTEGER NOT NULL DEFAULT 1,
    updated_at     TEXT NOT NULL
);

-- ============================================================================
-- 高频查询索引设计
-- ============================================================================
CREATE INDEX IF NOT EXISTS idx_dreams_date_sort
    ON dreams(date_type, dream_date DESC, era_order DESC, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_dreams_status_type
    ON dreams(status, dream_type, lucidity_score);

CREATE INDEX IF NOT EXISTS idx_dreams_series_id
    ON dreams(series_id, era_order ASC)
    WHERE series_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_dreams_public
    ON dreams(is_public, published_at DESC)
    WHERE is_public = 1;

CREATE INDEX IF NOT EXISTS idx_dream_acts_order
    ON dream_acts(dream_id, act_order ASC);

CREATE INDEX IF NOT EXISTS idx_entities_type_name
    ON entities(entity_type, normalized_name);

CREATE INDEX IF NOT EXISTS idx_links_entity_status
    ON dream_entity_links(entity_id, status, dream_id);

CREATE INDEX IF NOT EXISTS idx_links_dream_status
    ON dream_entity_links(dream_id, status, source);

CREATE INDEX IF NOT EXISTS idx_relations_target
    ON dream_relations(target_dream_id, status);

CREATE INDEX IF NOT EXISTS idx_artifacts_dream_type
    ON ai_artifacts(dream_id, artifact_type, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_desensitize_active
    ON desensitize_rules(enabled, priority ASC);

CREATE UNIQUE INDEX IF NOT EXISTS idx_sync_inbox_sha256_imported
    ON sync_inbox_logs(content_sha256)
    WHERE import_status = 'imported';

CREATE INDEX IF NOT EXISTS idx_sync_inbox_channel_time
    ON sync_inbox_logs(source_channel, imported_at DESC);

-- ============================================================================
-- FTS5 全文检索虚表与同步触发器 (FR-101, FR-106)
-- ============================================================================
CREATE VIRTUAL TABLE IF NOT EXISTS dreams_fts USING fts5(
    dream_id UNINDEXED,
    title,
    raw_content,
    fuzzy_era,
    emotion_tags_text,
    reality_anchor,
    tokenize = 'unicode61 remove_diacritics 1'
);

CREATE TRIGGER IF NOT EXISTS trg_dreams_fts_insert
AFTER INSERT ON dreams
BEGIN
    INSERT INTO dreams_fts(dream_id, title, raw_content, fuzzy_era, emotion_tags_text, reality_anchor)
    VALUES (new.id, new.title, new.raw_content, new.fuzzy_era, new.emotion_tags, new.reality_anchor);
END;

CREATE TRIGGER IF NOT EXISTS trg_dreams_fts_delete
AFTER DELETE ON dreams
BEGIN
    DELETE FROM dreams_fts WHERE dream_id = old.id;
END;

CREATE TRIGGER IF NOT EXISTS trg_dreams_fts_update
AFTER UPDATE OF title, raw_content, fuzzy_era, emotion_tags, reality_anchor ON dreams
BEGIN
    DELETE FROM dreams_fts WHERE dream_id = old.id;
    INSERT INTO dreams_fts(dream_id, title, raw_content, fuzzy_era, emotion_tags_text, reality_anchor)
    VALUES (new.id, new.title, new.raw_content, new.fuzzy_era, new.emotion_tags, new.reality_anchor);
END;

-- ============================================================================
-- sqlite-vec 本地向量索引虚表（需加载 sqlite3_vec_init 扩展后执行）
-- ============================================================================
-- CREATE VIRTUAL TABLE IF NOT EXISTS dream_embeddings USING vec0(
--     dream_id TEXT PRIMARY KEY,
--     embedding float[768] distance_metric=cosine,
--     +model_name TEXT,
--     +content_hash TEXT,
--     +updated_at TEXT
-- );
