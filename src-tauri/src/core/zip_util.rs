use crate::error::{AppError, AppResult};

pub fn crc32_ieee(data: &[u8]) -> u32 {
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

/// 纯 Rust 无外部依赖生成标准未压缩 ZIP 归档（兼容 EPUB 3 与加密多媒体灾备包）
pub fn build_zip_stored(files: &[(&str, &[u8])]) -> Vec<u8> {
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
        archive.extend_from_slice(&20u16.to_le_bytes());
        archive.extend_from_slice(&0x0800u16.to_le_bytes()); // UTF-8 filename flag
        archive.extend_from_slice(&0u16.to_le_bytes()); // compression 0 (stored)
        archive.extend_from_slice(&0u16.to_le_bytes());
        archive.extend_from_slice(&0x5421u16.to_le_bytes());
        archive.extend_from_slice(&crc.to_le_bytes());
        archive.extend_from_slice(&size.to_le_bytes());
        archive.extend_from_slice(&size.to_le_bytes());
        archive.extend_from_slice(&(name_bytes.len() as u16).to_le_bytes());
        archive.extend_from_slice(&0u16.to_le_bytes());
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

fn read_u16_le(buf: &[u8], off: usize) -> AppResult<u16> {
    let slice = buf
        .get(off..off + 2)
        .ok_or_else(|| AppError::Validation("ZIP 文件结构已截断".into()))?;
    Ok(u16::from_le_bytes([slice[0], slice[1]]))
}

fn read_u32_le(buf: &[u8], off: usize) -> AppResult<u32> {
    let slice = buf
        .get(off..off + 4)
        .ok_or_else(|| AppError::Validation("ZIP 文件结构已截断".into()))?;
    Ok(u32::from_le_bytes([slice[0], slice[1], slice[2], slice[3]]))
}

/// 解析 Stored（未压缩）ZIP 归档并校验 CRC32，拒绝非法路径穿越 (`..` / 绝对路径 / 反斜杠)
pub fn read_zip_stored(bytes: &[u8]) -> AppResult<Vec<(String, Vec<u8>)>> {
    if bytes.len() < 22 {
        return Err(AppError::Validation("无效的 ZIP 归档体积".into()));
    }
    let eocd_pos = bytes
        .windows(4)
        .rposition(|w| w == 0x0605_4B50u32.to_le_bytes())
        .ok_or_else(|| AppError::Validation("未找到 ZIP 中央目录结束标记".into()))?;
    let total_entries = read_u16_le(bytes, eocd_pos + 10)? as usize;
    let cd_offset = read_u32_le(bytes, eocd_pos + 16)? as usize;

    let mut pos = cd_offset;
    let mut entries = Vec::with_capacity(total_entries);
    for _ in 0..total_entries {
        if read_u32_le(bytes, pos)? != 0x0201_4B50u32 {
            return Err(AppError::Validation("ZIP 中央目录签名损坏".into()));
        }
        let method = read_u16_le(bytes, pos + 10)?;
        if method != 0 {
            return Err(AppError::Validation(format!(
                "仅支持 Stored(0) 压缩方式，收到 {method}"
            )));
        }
        let expected_crc = read_u32_le(bytes, pos + 16)?;
        let comp_size = read_u32_le(bytes, pos + 20)? as usize;
        let name_len = read_u16_le(bytes, pos + 28)? as usize;
        let extra_len = read_u16_le(bytes, pos + 30)? as usize;
        let comment_len = read_u16_le(bytes, pos + 32)? as usize;
        let local_offset = read_u32_le(bytes, pos + 42)? as usize;

        let name_start = pos + 46;
        let raw_name = bytes
            .get(name_start..name_start + name_len)
            .ok_or_else(|| AppError::Validation("ZIP 文件名越界".into()))?;
        let name = String::from_utf8(raw_name.to_vec())
            .map_err(|_| AppError::Validation("ZIP 文件名非有效 UTF-8".into()))?;

        if name.is_empty()
            || name.starts_with('/')
            || name.starts_with('\\')
            || name.contains("..")
            || name.contains('\\')
            || name.contains(':')
        {
            return Err(AppError::Validation(format!(
                "ZIP 包含不安全的路径条目: {name}"
            )));
        }

        if read_u32_le(bytes, local_offset)? != 0x0403_4B50u32 {
            return Err(AppError::Validation("ZIP 本地文件头签名损坏".into()));
        }
        let l_name_len = read_u16_le(bytes, local_offset + 26)? as usize;
        let l_extra_len = read_u16_le(bytes, local_offset + 28)? as usize;
        let data_start = local_offset + 30 + l_name_len + l_extra_len;
        let data = bytes
            .get(data_start..data_start + comp_size)
            .ok_or_else(|| AppError::Validation("ZIP 文件体数据越界".into()))?;

        if crc32_ieee(data) != expected_crc {
            return Err(AppError::Validation(format!(
                "ZIP 条目 {name} CRC32 校验失败"
            )));
        }

        entries.push((name, data.to_vec()));
        pos = name_start + name_len + extra_len + comment_len;
    }

    Ok(entries)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stored_zip_round_trips_and_rejects_path_traversal() {
        let archive = build_zip_stored(&[
            ("vault.db", b"sqlite-bytes"),
            ("audio/zen_1.wav", b"RIFF0000"),
            ("media/images/cover.png", b"\x89PNG\r\n"),
        ]);
        let entries = read_zip_stored(&archive).expect("read zip");
        assert_eq!(entries.len(), 3);
        assert_eq!(entries[0].0, "vault.db");
        assert_eq!(entries[1].1, b"RIFF0000");

        let bad_zip = build_zip_stored(&[("../evil.txt", b"oops")]);
        assert!(read_zip_stored(&bad_zip).is_err());
    }
}
