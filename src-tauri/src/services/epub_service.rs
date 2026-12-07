use crate::db::Database;
use crate::error::{AppError, AppResult};
use crate::models::{SeriesBibleEntryDto, SeriesBibleUpsertInput};
use crate::services::vault_service;
use chrono::Utc;
use rusqlite::params;
use std::path::Path;

pub fn list_series_bible_entries(
    db: &Database,
    series_id: &str,
) -> AppResult<Vec<SeriesBibleEntryDto>> {
    db.with_conn(|conn| {
        let mut stmt = conn.prepare(
            "SELECT id, series_id, category, title, content, status, linked_dream_ids, created_at, updated_at
             FROM series_bible_entries
             WHERE series_id = ?1
             ORDER BY updated_at DESC",
        )?;
        let rows = stmt
            .query_map(params![series_id], |r| {
                let links_raw: String = r.get(6)?;
                let linked: Vec<String> = serde_json::from_str(&links_raw).unwrap_or_default();
                Ok(SeriesBibleEntryDto {
                    id: r.get(0)?,
                    series_id: r.get(1)?,
                    category: r.get(2)?,
                    title: r.get(3)?,
                    content: r.get(4)?,
                    status: r.get(5)?,
                    linked_dream_ids: linked,
                    created_at: r.get(7)?,
                    updated_at: r.get(8)?,
                })
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(rows)
    })
}

pub fn upsert_series_bible_entry(
    db: &Database,
    input: SeriesBibleUpsertInput,
) -> AppResult<SeriesBibleEntryDto> {
    let title = input.title.trim().to_string();
    if title.is_empty() {
        return Err(AppError::Validation("设定词条标题不能为空".into()));
    }
    let category = match input.category.trim() {
        "world_rule" | "foreshadow" | "character" | "location" => input.category.trim().to_string(),
        _ => "world_rule".to_string(),
    };
    let status = match input.status.trim() {
        "resolved" => "resolved".to_string(),
        _ => "open".to_string(),
    };
    let id = input
        .id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .unwrap_or_else(|| format!("sb_{}", uuid::Uuid::new_v4().simple()));
    let now = Utc::now().to_rfc3339();
    let links_json = serde_json::to_string(&input.linked_dream_ids)?;

    db.with_tx(|tx| {
        tx.execute(
            "INSERT INTO series_bible_entries(id, series_id, category, title, content, status, linked_dream_ids, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
             ON CONFLICT(id) DO UPDATE SET
               category = excluded.category,
               title = excluded.title,
               content = excluded.content,
               status = excluded.status,
               linked_dream_ids = excluded.linked_dream_ids,
               updated_at = excluded.updated_at",
            params![
                id,
                input.series_id,
                category,
                title,
                input.content.trim(),
                status,
                links_json,
                now,
                now
            ],
        )?;
        Ok(())
    })?;

    Ok(SeriesBibleEntryDto {
        id,
        series_id: input.series_id,
        category,
        title,
        content: input.content.trim().to_string(),
        status,
        linked_dream_ids: input.linked_dream_ids,
        created_at: now.clone(),
        updated_at: now,
    })
}

pub fn delete_series_bible_entry(db: &Database, entry_id: &str) -> AppResult<()> {
    db.with_tx(|tx| {
        tx.execute(
            "DELETE FROM series_bible_entries WHERE id = ?1",
            params![entry_id],
        )?;
        Ok(())
    })
}

fn xml_escape(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    for ch in raw.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&#39;"),
            _ => out.push(ch),
        }
    }
    out
}

fn text_to_paragraphs(text: &str) -> String {
    text.lines()
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .map(|l| format!("<p>{}</p>", xml_escape(l)))
        .collect::<Vec<_>>()
        .join("\n")
}

fn crc32_ieee(data: &[u8]) -> u32 {
    let mut crc = 0xFFFF_FFFFu32;
    for &b in data {
        crc ^= b as u32;
        for _ in 0..8 {
            let mask = (crc & 1).wrapping_neg();
            crc = (crc >> 1) ^ (0xEDB8_8320 & mask);
        }
    }
    !crc
}

/// 纯 Rust 无外部依赖生成标准未压缩 ZIP 归档（满足 EPUB `mimetype` 首项不压缩规范）
fn build_zip_stored(files: &[(&str, &[u8])]) -> Vec<u8> {
    let mut archive = Vec::new();
    let mut central_dir = Vec::new();
    let mut count = 0u16;

    for (name, data) in files {
        let name_bytes = name.as_bytes();
        let crc = crc32_ieee(data);
        let size = data.len() as u32;
        let offset = archive.len() as u32;

        // Local File Header
        archive.extend_from_slice(&0x0403_4B50u32.to_le_bytes());
        archive.extend_from_slice(&20u16.to_le_bytes()); // version needed
        archive.extend_from_slice(&0x0800u16.to_le_bytes()); // UTF-8 filename flag
        archive.extend_from_slice(&0u16.to_le_bytes()); // compression 0 (stored)
        archive.extend_from_slice(&0u16.to_le_bytes()); // mod time
        archive.extend_from_slice(&0x5421u16.to_le_bytes()); // mod date
        archive.extend_from_slice(&crc.to_le_bytes());
        archive.extend_from_slice(&size.to_le_bytes());
        archive.extend_from_slice(&size.to_le_bytes());
        archive.extend_from_slice(&(name_bytes.len() as u16).to_le_bytes());
        archive.extend_from_slice(&0u16.to_le_bytes()); // extra len
        archive.extend_from_slice(name_bytes);
        archive.extend_from_slice(data);

        // Central Directory Header
        central_dir.extend_from_slice(&0x0201_4B50u32.to_le_bytes());
        central_dir.extend_from_slice(&20u16.to_le_bytes());
        central_dir.extend_from_slice(&20u16.to_le_bytes());
        central_dir.extend_from_slice(&0x0800u16.to_le_bytes());
        central_dir.extend_from_slice(&0u16.to_le_bytes());
        central_dir.extend_from_slice(&0u16.to_le_bytes());
        central_dir.extend_from_slice(&0x5421u16.to_le_bytes());
        central_dir.extend_from_slice(&crc.to_le_bytes());
        central_dir.extend_from_slice(&size.to_le_bytes());
        central_dir.extend_from_slice(&size.to_le_bytes());
        central_dir.extend_from_slice(&(name_bytes.len() as u16).to_le_bytes());
        central_dir.extend_from_slice(&0u16.to_le_bytes());
        central_dir.extend_from_slice(&0u16.to_le_bytes());
        central_dir.extend_from_slice(&0u16.to_le_bytes());
        central_dir.extend_from_slice(&0u16.to_le_bytes());
        central_dir.extend_from_slice(&0u32.to_le_bytes());
        central_dir.extend_from_slice(&offset.to_le_bytes());
        central_dir.extend_from_slice(name_bytes);
        count = count.saturating_add(1);
    }

    let cd_offset = archive.len() as u32;
    let cd_size = central_dir.len() as u32;
    archive.extend_from_slice(&central_dir);

    // End of Central Directory
    archive.extend_from_slice(&0x0605_4B50u32.to_le_bytes());
    archive.extend_from_slice(&0u16.to_le_bytes());
    archive.extend_from_slice(&0u16.to_le_bytes());
    archive.extend_from_slice(&count.to_le_bytes());
    archive.extend_from_slice(&count.to_le_bytes());
    archive.extend_from_slice(&cd_size.to_le_bytes());
    archive.extend_from_slice(&cd_offset.to_le_bytes());
    archive.extend_from_slice(&0u16.to_le_bytes());
    archive
}

struct BookChapter {
    file_name: String,
    title: String,
    body_html: String,
}

fn prepare_series_book(
    db: &Database,
    series_id: &str,
) -> AppResult<(String, String, Vec<BookChapter>)> {
    let state = vault_service::load_vault_state(db)?;
    let series = state
        .series
        .iter()
        .find(|s| s.id == series_id)
        .ok_or_else(|| AppError::Validation("未找到指定连续剧集".into()))?;
    let bible = list_series_bible_entries(db, series_id)?;

    let mut dreams: Vec<_> = state
        .dreams
        .into_iter()
        .filter(|d| d.series_id.as_deref() == Some(series_id))
        .collect();
    dreams.sort_by(|a, b| a.era_order.cmp(&b.era_order));

    let mut chapters = Vec::new();

    // 章节 0: 设定圣经（世界法则 / 伏笔 / 核心地点与人物志）
    if !bible.is_empty() || !series.world_setting.trim().is_empty() {
        let mut lore = String::new();
        if !series.world_setting.trim().is_empty() {
            lore.push_str(&format!(
                "<p class=\"intro\">{}</p>",
                xml_escape(&series.world_setting)
            ));
        }
        for entry in &bible {
            let cat_label = match entry.category.as_str() {
                "world_rule" => "世界法则",
                "foreshadow" => if entry.status == "resolved" { "已回收伏笔" } else { "未解伏笔" },
                "character" => "核心人物",
                _ => "核心地点",
            };
            lore.push_str(&format!(
                "<h2>[{}] {}</h2>\n{}",
                cat_label,
                xml_escape(&entry.title),
                text_to_paragraphs(&entry.content)
            ));
        }
        chapters.push(BookChapter {
            file_name: "chap_00_bible.xhtml".into(),
            title: "平行世界设定圣经 · Story Bible".into(),
            body_html: lore,
        });
    }

    for (idx, d) in dreams.iter().enumerate() {
        let title = if d.title.trim().is_empty() {
            format!("未命名梦境 #{}", idx + 1)
        } else {
            d.title.clone()
        };
        let mut body = format!(
            "<p class=\"meta\">时间：{} · 清醒度：{}/5</p>\n{}",
            xml_escape(&d.era_label),
            d.lucidity_score,
            text_to_paragraphs(&d.raw_content)
        );
        for nov in &d.novel_chapters {
            body.push_str(&format!(
                "<h3>续写章节：{}</h3>\n{}",
                xml_escape(&nov.title),
                text_to_paragraphs(&nov.body)
            ));
        }
        chapters.push(BookChapter {
            file_name: format!("chap_{:02}.xhtml", idx + 1),
            title,
            body_html: body,
        });
    }

    if chapters.is_empty() {
        chapters.push(BookChapter {
            file_name: "chap_01.xhtml".into(),
            title: "序章".into(),
            body_html: "<p>该连续剧集暂无梦境记录。</p>".into(),
        });
    }

    Ok((series.name.clone(), series.world_setting.clone(), chapters))
}

pub fn build_series_epub_bytes(db: &Database, series_id: &str) -> AppResult<Vec<u8>> {
    let (series_title, _desc, chapters) = prepare_series_book(db, series_id)?;
    let uuid = uuid::Uuid::new_v4();
    let now = Utc::now().format("%Y-%m-%dT%H:%M:%SZ").to_string();

    let mimetype = b"application/epub+zip".to_vec();
    let container_xml = r#"<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>"#
        .as_bytes()
        .to_vec();

    let css = r#"body { font-family: "PingFang SC", "Microsoft YaHei", serif; line-height: 1.8; margin: 5%; color: #1e293b; }
h1 { font-size: 1.5em; margin-bottom: 0.6em; border-bottom: 1px solid #cbd5e1; padding-bottom: 0.3em; }
h2 { font-size: 1.15em; margin-top: 1.4em; color: #334155; }
p { text-indent: 2em; margin: 0.7em 0; }
p.meta, p.intro { text-indent: 0; color: #64748b; font-size: 0.9em; }
"#
    .as_bytes()
    .to_vec();

    let mut manifest_items = String::from(
        "    <item id=\"nav\" href=\"nav.xhtml\" media-type=\"application/xhtml+xml\" properties=\"nav\"/>\n    <item id=\"css\" href=\"styles.css\" media-type=\"text/css\"/>\n",
    );
    let mut spine_items = String::new();
    let mut nav_links = String::new();
    let mut xhtml_files: Vec<(String, Vec<u8>)> = Vec::new();

    for (i, ch) in chapters.iter().enumerate() {
        let item_id = format!("item_{i}");
        manifest_items.push_str(&format!(
            "    <item id=\"{item_id}\" href=\"{}\" media-type=\"application/xhtml+xml\"/>\n",
            ch.file_name
        ));
        spine_items.push_str(&format!("    <itemref idref=\"{item_id}\"/>\n"));
        nav_links.push_str(&format!(
            "      <li><a href=\"{}\">{}</a></li>\n",
            ch.file_name,
            xml_escape(&ch.title)
        ));

        let xhtml = format!(
            r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="zh-CN">
<head>
  <meta charset="utf-8"/>
  <title>{}</title>
  <link rel="stylesheet" type="text/css" href="styles.css"/>
</head>
<body>
  <h1>{}</h1>
  {}
</body>
</html>"#,
            xml_escape(&ch.title),
            xml_escape(&ch.title),
            ch.body_html
        );
        xhtml_files.push((format!("OEBPS/{}", ch.file_name), xhtml.into_bytes()));
    }

    let opf = format!(
        r#"<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="BookId" xml:lang="zh-CN">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="BookId">urn:uuid:{uuid}</dc:identifier>
    <dc:title>{}</dc:title>
    <dc:creator>Dream Atlas</dc:creator>
    <dc:language>zh-CN</dc:language>
    <meta property="dcterms:modified">{now}</meta>
  </metadata>
  <manifest>
{manifest_items}  </manifest>
  <spine>
{spine_items}  </spine>
</package>"#,
        xml_escape(&series_title)
    );

    let nav_xhtml = format!(
        r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="zh-CN">
<head>
  <meta charset="utf-8"/>
  <title>目录 - {}</title>
  <link rel="stylesheet" type="text/css" href="styles.css"/>
</head>
<body>
  <nav epub:type="toc" id="toc">
    <h1>目录 · {}</h1>
    <ol>
{nav_links}    </ol>
  </nav>
</body>
</html>"#,
        xml_escape(&series_title),
        xml_escape(&series_title)
    );

    let mut owned_entries: Vec<(String, Vec<u8>)> = vec![
        ("mimetype".into(), mimetype),
        ("META-INF/container.xml".into(), container_xml),
        ("OEBPS/styles.css".into(), css),
        ("OEBPS/content.opf".into(), opf.into_bytes()),
        ("OEBPS/nav.xhtml".into(), nav_xhtml.into_bytes()),
    ];
    owned_entries.extend(xhtml_files);

    let refs: Vec<(&str, &[u8])> = owned_entries
        .iter()
        .map(|(k, v)| (k.as_str(), v.as_slice()))
        .collect();
    Ok(build_zip_stored(&refs))
}

pub fn export_series_epub_to_file(
    db: &Database,
    series_id: &str,
    file_path: &str,
) -> AppResult<usize> {
    let clean_path = file_path.trim();
    if clean_path.is_empty() {
        return Err(AppError::Validation("导出路径不能为空".into()));
    }
    let bytes = build_series_epub_bytes(db, series_id)?;
    let target = Path::new(clean_path);
    if let Some(parent) = target.parent().filter(|p| !p.as_os_str().is_empty()) {
        std::fs::create_dir_all(parent)?;
    }
    std::fs::write(target, &bytes)?;
    Ok(bytes.len())
}

pub fn export_series_book_html_to_file(
    db: &Database,
    series_id: &str,
    file_path: &str,
) -> AppResult<usize> {
    let clean_path = file_path.trim();
    if clean_path.is_empty() {
        return Err(AppError::Validation("导出路径不能为空".into()));
    }
    let (series_title, series_desc, chapters) = prepare_series_book(db, series_id)?;
    let sections = chapters
        .iter()
        .map(|ch| format!("<section class=\"chapter\"><h1>{}</h1>{}</section>", xml_escape(&ch.title), ch.body_html))
        .collect::<Vec<_>>()
        .join("\n<hr/>\n");

    let html = format!(
        r#"<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<title>{}</title>
<style>
  body {{ max-width: 760px; margin: 40px auto; padding: 0 24px; font-family: "PingFang SC", "Noto Serif SC", serif; line-height: 1.85; color: #1e293b; }}
  .cover {{ text-align: center; padding: 60px 0 40px; border-bottom: 2px solid #cbd5e1; margin-bottom: 40px; }}
  .cover h1 {{ font-size: 28px; margin-bottom: 10px; }}
  .chapter {{ page-break-after: always; padding-bottom: 24px; }}
  h1 {{ font-size: 22px; }} h2 {{ font-size: 17px; color: #334155; }}
  p {{ text-indent: 2em; }} p.meta, p.intro {{ text-indent: 0; color: #64748b; font-size: 13px; }}
  @media print {{ body {{ margin: 0; }} .chapter {{ page-break-after: always; }} }}
</style>
</head>
<body>
  <div class="cover">
    <h1>🌙 {}</h1>
    <p class="intro">{}</p>
    <p class="meta">由 Dream Atlas · 连续梦设定圣经导出（可直接 Ctrl+P 打印或另存为 PDF）</p>
  </div>
  {}
</body>
</html>"#,
        xml_escape(&series_title),
        xml_escape(&series_title),
        xml_escape(&series_desc),
        sections
    );

    let target = Path::new(clean_path);
    if let Some(parent) = target.parent().filter(|p| !p.as_os_str().is_empty()) {
        std::fs::create_dir_all(parent)?;
    }
    let bytes = html.into_bytes();
    std::fs::write(target, &bytes)?;
    Ok(bytes.len())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn series_bible_crud_and_epub3_zip_layout_work() {
        let db = Database::open_in_memory().unwrap();
        let entry = upsert_series_bible_entry(
            &db,
            SeriesBibleUpsertInput {
                id: None,
                series_id: "s1".into(),
                category: "world_rule".into(),
                title: "潮汐重力定律".into(),
                content: "海底玻璃站台在整点时分会出现 3 秒失重效应。".into(),
                status: "open".into(),
                linked_dream_ids: vec!["d1".into()],
            },
        )
        .expect("upsert bible");
        assert_eq!(entry.category, "world_rule");

        let list = list_series_bible_entries(&db, "s1").expect("list bible");
        assert_eq!(list.len(), 1);

        let epub = build_series_epub_bytes(&db, "s1").expect("build epub");
        assert!(epub.starts_with(b"PK\x03\x04"));
        // EPUB 规范要求首个条目在偏移 30 字节处为未压缩的 "mimetype" 且紧跟 "application/epub+zip"
        assert_eq!(&epub[30..38], b"mimetype");
        assert_eq!(&epub[38..58], b"application/epub+zip");
        assert!(epub.len() > 1200);
    }
}
