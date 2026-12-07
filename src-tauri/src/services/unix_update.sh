#!/usr/bin/env bash
set -euo pipefail

# Dream Atlas macOS / Linux 原地安全替换脚本（失败自动从 .old 回滚）
# Required env:
#   DA_UPDATE_SOURCE     下载完成并校验 SHA256 的安装包 (.app.tar.gz / .AppImage)
#   DA_UPDATE_TARGET     当前运行程序路径 (.app 目录或 AppImage 文件)
#   DA_UPDATE_PID        当前主进程 PID
#   DA_UPDATE_KIND       "app" | "appimage"
#   DA_UPDATE_LOG_PATH   更新日志输出路径

SOURCE="${DA_UPDATE_SOURCE:-}"
TARGET="${DA_UPDATE_TARGET:-}"
TARGET_PID="${DA_UPDATE_PID:-}"
KIND="${DA_UPDATE_KIND:-}"
LOG_PATH="${DA_UPDATE_LOG_PATH:-/tmp/dream-atlas-update.log}"

log() {
  printf '[%s] %s\n' "$(date -u +"%Y-%m-%dT%H:%M:%SZ")" "$*" >> "$LOG_PATH"
}

restore_backup() {
  local backup_path="$1"
  if [[ -e "$backup_path" && ! -e "$TARGET" ]]; then
    mv -f "$backup_path" "$TARGET" || true
    log "Restored backup from $backup_path -> $TARGET"
  fi
}

log "Unix in-place updater started (kind=$KIND, pid=$TARGET_PID, target=$TARGET)"

if [[ -n "$TARGET_PID" ]]; then
  for _ in $(seq 1 120); do
    if ! kill -0 "$TARGET_PID" 2>/dev/null; then
      break
    fi
    sleep 0.25
  done
fi

BACKUP="${TARGET}.old"
rm -rf "$BACKUP"

if [[ "$KIND" == "appimage" ]]; then
  mv -f "$TARGET" "$BACKUP"
  if ! cp -f "$SOURCE" "$TARGET"; then
    restore_backup "$BACKUP"
    exit 1
  fi
  chmod +x "$TARGET"
  rm -f "$BACKUP"
  nohup "$TARGET" >/dev/null 2>&1 &
  log "Relaunched updated AppImage: $TARGET"
  exit 0
fi

if [[ "$KIND" == "app" ]]; then
  STAGE_DIR="$(mktemp -d)"
  tar -xzf "$SOURCE" -C "$STAGE_DIR"
  NEW_APP="$(find "$STAGE_DIR" -maxdepth 2 -name '*.app' -print -quit)"
  if [[ -z "$NEW_APP" ]]; then
    rm -rf "$STAGE_DIR"
    log "ERROR: .app bundle missing inside tarball"
    exit 1
  fi
  mv -f "$TARGET" "$BACKUP"
  if ! mv -f "$NEW_APP" "$TARGET"; then
    restore_backup "$BACKUP"
    rm -rf "$STAGE_DIR"
    exit 1
  fi
  rm -rf "$BACKUP" "$STAGE_DIR"
  open -n "$TARGET" || true
  log "Relaunched updated macOS .app: $TARGET"
  exit 0
fi

log "Unsupported Unix asset kind ($KIND); exiting."
exit 1
