use super::chat::call_provider_messages;
use super::providers::resolve_active_provider_for_runtime;
use crate::db::Database;
use crate::error::{AppError, AppResult};
use crate::models::{
    DreamRecordDto, StoryBranchInput, StoryBranchResultDto, StoryboardPanelDto,
    StoryboardResultDto,
};
use crate::services::vault_service;
use serde_json::Value;

pub async fn generate_story_branch(
    db: &Database,
    input: StoryBranchInput,
) -> AppResult<StoryBranchResultDto> {
    let provider = resolve_active_provider_for_runtime(db)?;
    let dream = vault_service::load_dream_by_id_pub(db, &input.dream_id)?
        .ok_or_else(|| AppError::Validation("未找到指定梦境".into()))?;
    let series_note = if let Some(ref sid) = dream.series_id {
        db.with_read_conn(|conn| {
            use rusqlite::OptionalExtension;
            Ok(conn
                .query_row(
                    "SELECT name, world_setting FROM dream_series WHERE id = ?1",
                    rusqlite::params![sid],
                    |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)),
                )
                .optional()?
                .map(|(n, w)| format!("《{n}》({w})")))
        })?
        .unwrap_or_else(|| "独立梦境".into())
    } else {
        "独立梦境".into()
    };

    let sys = "你是 Dream Atlas「如果当时没醒来」交互式梦境剧场编剧。根据原梦境画面、感官与连续剧集世界观，续写一段极具画面感的下一幕，并给出 3 个不同自由意志走向的短选项（每个选项 10~20 字）。请只返回严格 JSON：{\"beat\":\"下一幕正文(120~200字)\",\"choices\":[\"选项1\",\"选项2\",\"选项3\"],\"isEnding\":false}";

    let history_txt = if input.history_beats.is_empty() {
        "尚未开始续写（这是第一轮分支入口）".to_string()
    } else {
        input.history_beats.join("\n---\n")
    };
    let action_txt = input
        .chosen_action
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("沿着梦醒前的瞬间继续留在梦里");

    let user_msg = format!(
        "【原梦标题】{}\n【连续剧集】{}\n【清醒度】{}/5\n【原梦内容】{}\n【已演绎片段】\n{}\n【用户选择的行动】{}",
        dream.title,
        series_note,
        dream.lucidity_score,
        dream.raw_content,
        history_txt,
        action_txt
    );

    let raw = call_provider_messages(&provider, sys, &[("user".into(), user_msg)]).await?;
    let cleaned = raw
        .trim()
        .trim_start_matches("```json")
        .trim_start_matches("```")
        .trim_end_matches("```")
        .trim();

    if let Ok(v) = serde_json::from_str::<Value>(cleaned) {
        let beat = v["beat"].as_str().unwrap_or(cleaned).trim().to_string();
        let choices: Vec<String> = v["choices"]
            .as_array()
            .map(|arr| {
                arr.iter()
                    .filter_map(|x| x.as_str().map(|s| s.trim().to_string()))
                    .filter(|s| !s.is_empty())
                    .take(3)
                    .collect()
            })
            .unwrap_or_default();
        let is_ending = v["isEnding"].as_bool().unwrap_or(choices.is_empty());
        return Ok(StoryBranchResultDto {
            beat,
            choices,
            is_ending,
            provider_name: provider.name,
        });
    }

    Ok(StoryBranchResultDto {
        beat: raw.trim().to_string(),
        choices: if input.history_beats.len() >= 2 {
            Vec::new()
        } else {
            vec![
                "靠近画面里最反常的细节触摸确认".into(),
                "试图呼喊梦里同伴的名字".into(),
                "运用清醒梦视角升空俯瞰全局".into(),
            ]
        },
        is_ending: input.history_beats.len() >= 2,
        provider_name: provider.name,
    })
}

fn build_offline_storyboard(dream: &DreamRecordDto) -> StoryboardResultDto {
    let title = if dream.title.trim().is_empty() {
        "未命名梦境".to_string()
    } else {
        dream.title.trim().to_string()
    };

    let chunks: Vec<String> = if !dream.acts.is_empty() {
        dream
            .acts
            .iter()
            .map(|a| format!("{}：{}", a.title, a.content))
            .collect()
    } else {
        dream
            .raw_content
            .split(['。', '！', '？', '\n'])
            .map(str::trim)
            .filter(|s| s.chars().count() >= 4)
            .take(5)
            .map(String::from)
            .collect()
    };

    let shots = ["远景建立", "中景推近", "主观视角", "特写细节", "逆光定格"];
    let raw_panels = if chunks.is_empty() {
        vec![dream.raw_content.clone()]
    } else {
        chunks
    };

    let panels: Vec<StoryboardPanelDto> = raw_panels
        .into_iter()
        .take(5)
        .enumerate()
        .map(|(idx, line)| StoryboardPanelDto {
            panel_no: idx + 1,
            shot: shots[idx % shots.len()].into(),
            visual_prompt: format!("Cinematic dreamscape, {}, mood: {}", line, dream.dream_type),
            narration: line,
            mood: if dream.emotion_tags.is_empty() {
                dream.dream_type.clone()
            } else {
                dream.emotion_tags.join(" / ")
            },
        })
        .collect();

    let mut md = format!("# 《{title}》4 格漫画分镜脚本\n\n");
    for p in &panels {
        md.push_str(&format!(
            "### 第 {} 镜 · [{}]\n- **画面**：{}\n- **旁白/对白**：{}\n- **氛围情绪**：{}\n\n",
            p.panel_no, p.shot, p.visual_prompt, p.narration, p.mood
        ));
    }

    StoryboardResultDto {
        title,
        source: "offline_template".into(),
        panels,
        markdown: md,
    }
}

pub async fn generate_storyboard(db: &Database, dream_id: &str) -> AppResult<StoryboardResultDto> {
    let dream = vault_service::load_dream_by_id_pub(db, dream_id)?
        .ok_or_else(|| AppError::Validation("未找到指定梦境".into()))?;

    let Ok(provider) = resolve_active_provider_for_runtime(db) else {
        return Ok(build_offline_storyboard(&dream));
    };

    let sys = "你是影视与漫画分镜师，请把梦境拆解为 4~5 格电影感分镜。只输出严格 JSON 数组：[{\"panelNo\":1,\"shot\":\"远景/特写\",\"visualPrompt\":\"画面视觉描述\",\"narration\":\"旁白或短台词\",\"mood\":\"色彩与情绪\"}]";
    let prompt = format!("标题：{}\n正文：{}", dream.title, dream.raw_content);
    let Ok(raw) = call_provider_messages(&provider, sys, &[("user".into(), prompt)]).await else {
        return Ok(build_offline_storyboard(&dream));
    };

    let cleaned = raw
        .trim()
        .trim_start_matches("```json")
        .trim_start_matches("```")
        .trim_end_matches("```")
        .trim();

    if let Ok(arr) = serde_json::from_str::<Vec<Value>>(cleaned) {
        let mut panels = Vec::new();
        for (i, item) in arr.into_iter().enumerate() {
            panels.push(StoryboardPanelDto {
                panel_no: item["panelNo"].as_u64().map(|n| n as usize).unwrap_or(i + 1),
                shot: item["shot"].as_str().unwrap_or("中景").to_string(),
                visual_prompt: item["visualPrompt"].as_str().unwrap_or("").to_string(),
                narration: item["narration"].as_str().unwrap_or("").to_string(),
                mood: item["mood"].as_str().unwrap_or("星夜氛围").to_string(),
            });
        }
        if !panels.is_empty() {
            let title = if dream.title.trim().is_empty() {
                "未命名梦境".to_string()
            } else {
                dream.title.trim().to_string()
            };
            let mut md = format!("# 《{title}》分镜脚本（{}）\n\n", provider.name);
            for p in &panels {
                md.push_str(&format!(
                    "### 第 {} 镜 · [{}]\n- **画面**：{}\n- **旁白/对白**：{}\n- **氛围**：{}\n\n",
                    p.panel_no, p.shot, p.visual_prompt, p.narration, p.mood
                ));
            }
            return Ok(StoryboardResultDto {
                title,
                source: format!("ai:{}", provider.name),
                panels,
                markdown: md,
            });
        }
    }

    Ok(build_offline_storyboard(&dream))
}

