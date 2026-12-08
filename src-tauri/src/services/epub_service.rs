use crate::core::zip_util::build_zip_stored;
use crate::db::Database;
use crate::error::{AppError, AppResult};
use crate::models::{SeriesBibleEntryDto, SeriesBibleUpsertInput};
use crate::services::{audio_service, media_service, vault_service};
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

struct BookChapter {
    file_name: String,
    title: String,
    body_html: String,
}

struct EmbeddedImage {
    id: String,
    href: String,
    mime_type: &'static str,
    is_cover_image: bool,
    bytes: Vec<u8>,
}

fn infer_image_mime_and_ext(rel_path: &str) -> (&'static str, &'static str) {
    let lower = rel_path.to_ascii_lowercase();
    if lower.ends_with(".jpg") || lower.ends_with(".jpeg") {
        ("image/jpeg", "jpg")
    } else if lower.ends_with(".webp") {
        ("image/webp", "webp")
    } else {
        ("image/png", "png")
    }
}

fn prepare_series_book(
    db: &Database,
    series_id: &str,
    embed_media: bool,
) -> AppResult<(String, String, Vec<BookChapter>, Vec<EmbeddedImage>)> {
    let (series, mut dreams) = db.with_read_conn(|conn| {
        use rusqlite::OptionalExtension;
        let s = conn
            .query_row(
                "SELECT id, name, world_setting FROM dream_series WHERE id = ?1",
                params![series_id],
                |r| {
                    Ok(crate::models::DreamSeriesDto {
                        id: r.get(0)?,
                        name: r.get(1)?,
                        world_setting: r.get(2)?,
                    })
                },
            )
            .optional()?
            .ok_or_else(|| AppError::Validation("未找到指定连续剧集".into()))?;
        let ds = vault_service::load_dreams_by_series(conn, series_id)?;
        Ok((s, ds))
    })?;
    let bible = list_series_bible_entries(db, series_id)?;
    dreams.sort_by(|a, b| a.era_order.cmp(&b.era_order));

    let mut chapters = Vec::new();
    let mut embedded_images: Vec<EmbeddedImage> = Vec::new();
    let mut cover_assigned = false;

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

        let mut cover_html = String::new();
        let mut storyboard_html = String::new();
        if embed_media {
            if let Ok(media_items) = media_service::list_dream_media(db, &d.id) {
                for m in media_items {
                    let Ok(full_path) = media_service::resolve_safe_media_path(db, &m.rel_path) else {
                        continue;
                    };
                    let Ok(bytes) = std::fs::read(&full_path) else {
                        continue;
                    };
                    let (mime_type, ext) = infer_image_mime_and_ext(&m.rel_path);
                    let href = format!("images/{}.{ext}", m.id);
                    let is_cover_image = m.kind == "cover" && !cover_assigned;
                    if is_cover_image {
                        cover_assigned = true;
                    }
                    let caption = if m.kind == "cover" {
                        format!("《{}》梦境视觉封面", title)
                    } else if let Some(no) = m.panel_no {
                        format!("第 {no} 镜分镜插画")
                    } else {
                        "梦境插画".to_string()
                    };
                    let figure = format!(
                        "<figure class=\"dream-figure\"><img src=\"{}\" alt=\"{}\"/><figcaption>{}</figcaption></figure>\n",
                        xml_escape(&href),
                        xml_escape(&caption),
                        xml_escape(&caption)
                    );
                    if m.kind == "cover" {
                        cover_html.push_str(&figure);
                    } else {
                        storyboard_html.push_str(&figure);
                    }
                    embedded_images.push(EmbeddedImage {
                        id: m.id,
                        href,
                        mime_type,
                        is_cover_image,
                        bytes,
                    });
                }
            }
        }

        let mut body = format!(
            "<p class=\"meta\">时间：{} · 清醒度：{}/5</p>\n{}{}",
            xml_escape(&d.era_label),
            d.lucidity_score,
            cover_html,
            text_to_paragraphs(&d.raw_content)
        );
        for nov in &d.novel_chapters {
            body.push_str(&format!(
                "<h3>续写章节：{}</h3>\n{}",
                xml_escape(&nov.title),
                text_to_paragraphs(&nov.body)
            ));
        }
        if !storyboard_html.is_empty() {
            body.push_str("<h3>分镜视觉画板</h3>\n");
            body.push_str(&storyboard_html);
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

    Ok((series.name.clone(), series.world_setting.clone(), chapters, embedded_images))
}

pub fn build_series_epub_bytes(db: &Database, series_id: &str) -> AppResult<Vec<u8>> {
    let (series_title, _desc, chapters, embedded_images) =
        prepare_series_book(db, series_id, true)?;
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
figure.dream-figure { margin: 1.2em 0; text-align: center; page-break-inside: avoid; }
figure.dream-figure img { max-width: 100%; height: auto; border-radius: 6px; }
figure.dream-figure figcaption { font-size: 0.85em; color: #64748b; margin-top: 0.4em; }
"#
    .as_bytes()
    .to_vec();

    let mut manifest_items = String::from(
        "    <item id=\"nav\" href=\"nav.xhtml\" media-type=\"application/xhtml+xml\" properties=\"nav\"/>\n    <item id=\"css\" href=\"styles.css\" media-type=\"text/css\"/>\n",
    );
    let mut spine_items = String::new();
    let mut nav_links = String::new();
    let mut xhtml_files: Vec<(String, Vec<u8>)> = Vec::new();
    let mut image_files: Vec<(String, Vec<u8>)> = Vec::new();

    for img in embedded_images {
        let cover_attr = if img.is_cover_image {
            " properties=\"cover-image\""
        } else {
            ""
        };
        manifest_items.push_str(&format!(
            "    <item id=\"img_{}\" href=\"{}\" media-type=\"{}\"{cover_attr}/>\n",
            xml_escape(&img.id),
            xml_escape(&img.href),
            img.mime_type
        ));
        image_files.push((format!("OEBPS/{}", img.href), img.bytes));
    }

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
    owned_entries.extend(image_files);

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

pub fn build_series_book_html(db: &Database, series_id: &str) -> AppResult<String> {
    let (series_title, series_desc, chapters, embedded_images) =
        prepare_series_book(db, series_id, true)?;
    let sections = chapters
        .iter()
        .map(|ch| {
            let mut body_html = ch.body_html.clone();
            for img in &embedded_images {
                let needle = format!("src=\"{}\"", xml_escape(&img.href));
                if body_html.contains(&needle) {
                    let b64 = audio_service::base64_encode(&img.bytes);
                    let data_uri = format!("src=\"data:{};base64,{b64}\"", img.mime_type);
                    body_html = body_html.replace(&needle, &data_uri);
                }
            }
            format!(
                "<section class=\"chapter\"><h1>{}</h1>{}</section>",
                xml_escape(&ch.title),
                body_html
            )
        })
        .collect::<Vec<_>>()
        .join("\n<hr/>\n");

    Ok(format!(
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
  figure.dream-figure {{ margin: 1.2em 0; text-align: center; page-break-inside: avoid; }}
  figure.dream-figure img {{ max-width: 100%; height: auto; border-radius: 8px; box-shadow: 0 6px 20px rgba(15, 23, 42, 0.12); }}
  figure.dream-figure figcaption {{ font-size: 12px; color: #64748b; margin-top: 6px; }}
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
    ))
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
    let html = build_series_book_html(db, series_id)?;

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
    use crate::core::zip_util::read_zip_stored;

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

    #[test]
    fn epub3_embeds_dream_media_artwork_when_present() {
        let tmp = std::env::temp_dir().join(format!(
            "dream_atlas_epub_media_test_{}",
            uuid::Uuid::new_v4().simple()
        ));
        let db = Database::open(&tmp).expect("open disk db");
        let img_dir = tmp.join("media").join("images");
        std::fs::create_dir_all(&img_dir).unwrap();
        let png_stub = b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR";
        std::fs::write(img_dir.join("med_epub_cover.png"), png_stub).unwrap();

        let state = vault_service::load_vault_state(&db).unwrap();
        let target_dream = state.dreams.iter().find(|d| d.series_id.as_deref() == Some("s1")).unwrap();
        let now = Utc::now().to_rfc3339();
        db.with_tx(|tx| {
            tx.execute(
                "INSERT INTO dream_media(id, dream_id, kind, panel_no, prompt, rel_path, provider_name, model_name, created_at)
                 VALUES (?1, ?2, 'cover', NULL, 'Glass station cover', 'media/images/med_epub_cover.png', 'test', 'flux', ?3)",
                params!["med_epub_cover", target_dream.id, now],
            )?;
            Ok(())
        })
        .unwrap();

        let epub = build_series_epub_bytes(&db, "s1").expect("build epub with artwork");
        let entries = read_zip_stored(&epub).expect("read epub zip");

        assert!(entries
            .iter()
            .any(|(name, bytes)| name == "OEBPS/images/med_epub_cover.png" && bytes == png_stub));
        let opf = String::from_utf8(
            entries
                .iter()
                .find(|(n, _)| n == "OEBPS/content.opf")
                .unwrap()
                .1
                .clone(),
        )
        .unwrap();
        assert!(opf.contains("properties=\"cover-image\""));
        assert!(opf.contains("href=\"images/med_epub_cover.png\""));

        let has_img_tag = entries.iter().any(|(n, b)| {
            n.starts_with("OEBPS/chap_")
                && String::from_utf8_lossy(b).contains("<img src=\"images/med_epub_cover.png\"")
        });
        assert!(has_img_tag);

        let html = build_series_book_html(&db, "s1").expect("build html with inline base64");
        assert!(html.contains("<figure class=\"dream-figure\">"));
        assert!(html.contains("data:image/png;base64,"));

        drop(db);
        let _ = std::fs::remove_dir_all(&tmp);
    }
}
