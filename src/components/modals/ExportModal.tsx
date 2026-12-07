import React, { useMemo } from 'react';
import { save as saveDialog } from '@tauri-apps/plugin-dialog';
import { bridge, isTauriRuntime } from '../../services/bridge';
import { DreamRecordDto, getDreamDisplayTitle } from '../../types/domain';

interface ExportModalProps {
  mode: 'counselor' | 'markdown' | null;
  dreams: DreamRecordDto[];
  onClose: () => void;
  onToast: (msg: string) => void;
}

export const ExportModal: React.FC<ExportModalProps> = ({ mode, dreams, onClose, onToast }) => {
  const content = useMemo(() => {
    if (!mode) return '';
    if (mode === 'counselor') {
      return (
        `# 近期梦境与情绪节律复盘摘要\n\n- 统计样本：${dreams.length} 场梦\n\n## 重点梦境摘要\n` +
        dreams
          .slice(0, 8)
          .map(
            d =>
              `### [${d.dateType === 'exact' ? d.dreamDate : d.fuzzyEra}] ${getDreamDisplayTitle(d).text}\n- 清醒度：${d.lucidityScore}/5 | 现实状态：${d.realityAnchor || '未填'}\n- 摘要：${d.rawContent}\n`
          )
          .join('\n')
      );
    }
    return dreams
      .map(
        d =>
          `---\ntitle: "${getDreamDisplayTitle(d).text}"\ndate: "${d.dateType === 'exact' ? d.dreamDate : d.fuzzyEra}"\nlucidity: ${d.lucidityScore}\n---\n\n${d.rawContent}\n`
      )
      .join('\n');
  }, [mode, dreams]);

  if (!mode) return null;

  const saveNativeFile = async (exportFormat: 'counselor' | 'markdown' | 'json') => {
    const ext = exportFormat === 'json' ? 'json' : 'md';
    const filePath = await saveDialog({
      title: '导出 Dream Atlas 本地档案',
      defaultPath: `dream-atlas-${exportFormat}.${ext}`,
      filters: [{ name: ext.toUpperCase(), extensions: [ext] }]
    });
    if (!filePath) return;
    const res = await bridge.exportToFile(filePath, exportFormat);
    if (res.ok) {
      onToast(`已流式导出至 ${filePath} (${res.data ?? 0} 字节)`);
    } else {
      onToast(res.error?.message ?? '导出文件失败');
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
          <div className="modal-title">
            {mode === 'counselor' ? '🩺 心理咨询复盘结构化摘要 (Markdown)' : '📦 本地梦库全量 Markdown 导出预览'}
          </div>
          <button className="btn btn-ghost btn-sm" onClick={onClose}>
            ✕
          </button>
        </div>
        <div className="modal-body">
          <pre
            style={{
              margin: 0,
              whiteSpace: 'pre-wrap',
              fontFamily: 'var(--font-mono)',
              fontSize: 12,
              background: 'var(--bg-input)',
              padding: 14,
              borderRadius: 8,
              border: '1px solid var(--border-subtle)',
              color: 'var(--text-secondary)'
            }}
          >
            {content}
          </pre>
        </div>
        <div className="modal-footer">
          <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>纯文本 Markdown / JSON 格式，零平台锁定</span>
          <div style={{ display: 'flex', gap: 8 }}>
            {isTauriRuntime() && (
              <>
                <button className="btn btn-sm" onClick={() => void saveNativeFile('json')}>
                  💾 导出全量 JSON
                </button>
                <button className="btn btn-teal btn-sm" onClick={() => void saveNativeFile(mode)}>
                  💾 保存 Markdown 文件
                </button>
              </>
            )}
            <button
              className="btn btn-primary btn-sm"
              onClick={() => {
                navigator.clipboard?.writeText(content);
                onToast('已复制到剪贴板');
              }}
            >
              📋 复制到剪贴板
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
