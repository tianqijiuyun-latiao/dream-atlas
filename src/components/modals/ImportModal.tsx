import React, { useRef, useState } from 'react';
import { open as openDialog } from '@tauri-apps/plugin-dialog';
import { splitBatchPaste } from '../../core/importParser';
import { isTauriRuntime } from '../../services/bridge';

interface ImportModalProps {
  open: boolean;
  watchDir: string | null;
  watching: boolean;
  onClose: () => void;
  onBatchPaste: (rawText: string) => void;
  onImportDraft: (content: string, sourceLabel: string) => void;
  onImportNativeFiles: (paths: string[]) => void;
  onSetWatchDir: (dir: string | null) => void;
  onScanInboxNow: () => void;
  onToast: (msg: string) => void;
}

export const ImportModal: React.FC<ImportModalProps> = ({
  open,
  watchDir,
  watching,
  onClose,
  onBatchPaste,
  onImportDraft,
  onImportNativeFiles,
  onSetWatchDir,
  onScanInboxNow,
  onToast
}) => {
  const [tab, setTab] = useState<'paste' | 'file' | 'watch'>('paste');
  const [pasteText, setPasteText] = useState(
    '凌晨5点醒来记一笔：我又回到那个没有墙的学校走廊，地板是温热的，手里拿着一块咸味的冰块。\n---\n昨天半夜的碎片：@陌生白衣人 说“电梯只能往左开”，醒来心脏跳得特别快，有真实的失重感。'
  );
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  if (!open) return null;

  const segments = splitBatchPaste(pasteText);

  const pickNativeFiles = async () => {
    if (!isTauriRuntime()) {
      fileInputRef.current?.click();
      return;
    }
    const selected = await openDialog({
      multiple: true,
      title: '选择手机梦境笔记或语音文件',
      filters: [{ name: '梦境文件', extensions: ['txt', 'md', 'm4a', 'mp3', 'wav'] }]
    });
    if (!selected) return;
    const paths = Array.isArray(selected) ? selected : [selected];
    if (paths.length > 0) {
      onImportNativeFiles(paths);
    }
  };

  const pickWatchFolder = async () => {
    if (!isTauriRuntime()) {
      onToast('真实目录监听仅在桌面客户端可用');
      return;
    }
    const selected = await openDialog({
      directory: true,
      multiple: false,
      title: '选择手机同步收件箱目录（如 OneDrive / iCloud / 坚果云同步目录）'
    });
    if (typeof selected === 'string' && selected) {
      onSetWatchDir(selected);
    }
  };

  return (
    <div
      className="modal-backdrop"
      onMouseDown={e => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal wide">
        <div className="modal-header">
          <div className="modal-title">📥 导入手机晨间速记（Mobile-to-Desktop 桥接）</div>
          <button className="btn btn-ghost btn-sm" onClick={onClose}>
            ✕
          </button>
        </div>
        <div className="modal-body">
          <div className="segmented" style={{ alignSelf: 'flex-start' }}>
            <button className={tab === 'paste' ? 'active' : ''} onClick={() => setTab('paste')}>
              1. 批量文本粘贴 (微信/备忘录)
            </button>
            <button className={tab === 'file' ? 'active' : ''} onClick={() => setTab('file')}>
              2. 语音 / Markdown 文件导入
            </button>
            <button className={tab === 'watch' ? 'active' : ''} onClick={() => setTab('watch')}>
              3. 同步目录实时收件箱
            </button>
          </div>

          {tab === 'paste' && (
            <div>
              <p style={{ fontSize: 12.5, color: 'var(--text-secondary)', margin: '4px 0 8px' }}>
                把手机微信「文件传输助手」或系统备忘录里记的多段碎片粘贴进来，用 <code>---</code> 分隔，系统将自动批量生成
                <b>「待整理草稿」</b>（支持 SHA-256 幂等防重）：
              </p>
              <textarea
                className="wb-textarea"
                style={{ minHeight: 150 }}
                value={pasteText}
                onChange={e => setPasteText(e.target.value)}
              />
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 8 }}>
                <span style={{ fontSize: 12, color: 'var(--accent-teal)' }}>
                  已识别 {segments.length} 条独立梦境碎片
                </span>
                <button
                  className="btn btn-primary btn-sm"
                  onClick={() => {
                    if (segments.length === 0) {
                      onToast('未检测到有效文本');
                      return;
                    }
                    onBatchPaste(pasteText);
                  }}
                >
                  一键导入为待整理草稿
                </button>
              </div>
            </div>
          )}

          {tab === 'file' && (
            <div>
              <div className="dropzone" onClick={() => void pickNativeFiles()}>
                <div style={{ fontSize: 26, marginBottom: 6 }}>🎙️ / 📄</div>
                <div style={{ fontWeight: 600, marginBottom: 4 }}>
                  点击选择手机录音 (.m4a/.mp3/.wav) 或文本 (.txt/.md)
                </div>
                <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                  自动计算 SHA-256 写入 sync_inbox_logs 幂等防重，同一文件不会重复导入
                </div>
                <input
                  ref={fileInputRef}
                  type="file"
                  style={{ display: 'none' }}
                  multiple
                  accept=".txt,.md,.m4a,.mp3,.wav"
                  onChange={e => {
                    const files = e.target.files;
                    if (!files?.length) return;
                    Array.from(files).forEach(f => {
                      if (/\.(m4a|mp3|wav)$/i.test(f.name)) {
                        onImportDraft(
                          `[语音附件: ${f.name}] 刚睁眼录下的梦：房间天花板变成了透明鱼缸，能听到水声。`,
                          '手机语音导入'
                        );
                      } else {
                        const reader = new FileReader();
                        reader.onload = ev => {
                          onImportDraft(String(ev.target?.result ?? ''), `文件导入 (${f.name})`);
                        };
                        reader.readAsText(f);
                      }
                    });
                    onClose();
                  }}
                />
              </div>
              <div style={{ marginTop: 10, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>快速体验导入一条示例片段：</span>
                <button
                  className="btn btn-sm"
                  onClick={() => {
                    onImportDraft(
                      '[语音附件: 20261203_0645.m4a] 刚醒来录一段：在一条发着蓝光的地下河边捡到一块温热的石头，好像以前梦里见过。',
                      '手机语音导入'
                    );
                    onClose();
                  }}
                >
                  🎧 导入示例语音文本草稿
                </button>
              </div>
            </div>
          )}

          {tab === 'watch' && (
            <div className="sec-card">
              <div className="sec-card-title">
                <span>📁 本地同步收件箱实时监听（notify 原生守护）</span>
                <span
                  className="mini-tag"
                  style={{
                    background: watching ? 'var(--accent-teal-soft)' : 'rgba(140,160,210,0.12)',
                    color: watching ? 'var(--accent-teal)' : 'var(--text-muted)'
                  }}
                >
                  {watching ? '● 实时监听中' : '未开启'}
                </span>
              </div>
              <div style={{ fontFamily: 'var(--font-mono)', fontSize: 12, color: 'var(--text-secondary)', marginBottom: 8 }}>
                当前监听目录：{watchDir || '尚未绑定目录'}
              </div>
              <p style={{ fontSize: 12.5, color: 'var(--text-secondary)', margin: '0 0 12px' }}>
                配合手机 iCloud / OneDrive / 坚果云快捷指令，把语音转文字保存为 <code>.md</code> 或 <code>.txt</code> 到此目录，Rust 后台监听服务会自动按 SHA-256 去重并静默收入草稿箱。
              </p>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button className="btn btn-primary btn-sm" onClick={() => void pickWatchFolder()}>
                  📂 选择同步目录
                </button>
                {watchDir && (
                  <>
                    <button className="btn btn-teal btn-sm" onClick={onScanInboxNow}>
                      🔄 立即扫描新文件
                    </button>
                    <button className="btn btn-ghost btn-sm" onClick={() => onSetWatchDir(null)}>
                      停止监听
                    </button>
                  </>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
