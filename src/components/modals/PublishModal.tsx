import React from 'react';
import { desensitizeWithDiff } from '../../core/desensitize';
import { DesensitizeRuleDto, DreamRecordDto, getDreamDisplayTitle } from '../../types/domain';

interface PublishModalProps {
  dream: DreamRecordDto | null;
  rules: DesensitizeRuleDto[];
  onClose: () => void;
  onConfirm: (dreamId: string) => void;
}

export const PublishModal: React.FC<PublishModalProps> = ({ dream, rules, onClose, onConfirm }) => {
  if (!dream) return null;
  const titleRes = desensitizeWithDiff(getDreamDisplayTitle(dream).text, rules);
  const bodyRes = desensitizeWithDiff(dream.rawContent, rules);

  return (
    <div
      className="modal-backdrop"
      onMouseDown={e => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal wide">
        <div className="modal-header">
          <div className="modal-title">🛡️ 隐私脱敏预览（确认后才允许离开本地）</div>
          <button className="btn btn-ghost btn-sm" onClick={onClose}>
            ✕
          </button>
        </div>
        <div className="modal-body">
          <div className="sec-card">
            <div className="sec-card-title">
              <span>📋 发布配置</span>
              <span className="mini-tag">匿名马甲：潜航员_07</span>
            </div>
            <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
              原始标题与正文不会直接上传；下方展示经「全局脱敏词典」过滤后的公开副本效果：
            </div>
          </div>
          <div className="sec-card">
            <div style={{ fontWeight: 600, marginBottom: 6 }}>
              {titleRes.segments.map((s, i) =>
                s.replaced ? (
                  <span key={i} className="diff-highlight" title={`原词: ${s.originalText}`}>
                    {s.text}
                  </span>
                ) : (
                  <React.Fragment key={i}>{s.text}</React.Fragment>
                )
              )}
            </div>
            <div style={{ fontSize: 13, lineHeight: 1.7, color: 'var(--text-secondary)', whiteSpace: 'pre-wrap' }}>
              {bodyRes.segments.map((s, i) =>
                s.replaced ? (
                  <span key={i} className="diff-highlight" title={`原词: ${s.originalText}`}>
                    {s.text}
                  </span>
                ) : (
                  <React.Fragment key={i}>{s.text}</React.Fragment>
                )
              )}
            </div>
          </div>
        </div>
        <div className="modal-footer">
          <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
            高亮绿色部分已按「全局脱敏词典」自动替换（共命中 {titleRes.matchCount + bodyRes.matchCount} 处）
          </span>
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="btn" onClick={onClose}>
              取消
            </button>
            <button className="btn btn-teal" onClick={() => onConfirm(dream.id)}>
              ✓ 确认脱敏并发布到梦友广场
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
