import React, { useEffect, useMemo, useState } from 'react';
import { save as saveDialog } from '@tauri-apps/plugin-dialog';
import { bridge, isTauriRuntime } from '../../services/bridge';
import {
  DreamRecordDto,
  DreamSeriesDto,
  getDreamDisplayTitle
} from '../../types/domain';

export interface StoryBibleExportTabProps {
  series: DreamSeriesDto;
  seriesDreams: DreamRecordDto[];
  bibleEntriesCount: number;
  onToast: (msg: string) => void;
}

function getDreamWordCount(dream: DreamRecordDto): number {
  const baseText =
    dream.rawContent?.trim() ||
    dream.acts
      .map(a => a.content)
      .join('')
      .trim();
  const chapterText = dream.novelChapters.map(c => c.body).join('');
  return (baseText + chapterText).replace(/\s+/g, '').length;
}

function sanitizeFileName(name: string): string {
  const cleaned = name.replace(/[\\/:*?"<>|]/g, '_').trim();
  return cleaned || 'dream-atlas-series';
}

export const StoryBibleExportTab: React.FC<StoryBibleExportTabProps> = ({
  series,
  seriesDreams,
  bibleEntriesCount,
  onToast
}) => {
  const [exportingKind, setExportingKind] = useState<'epub' | 'html' | null>(null);
  const [lastExportMsg, setLastExportMsg] = useState<string | null>(null);

  useEffect(() => {
    setExportingKind(null);
    setLastExportMsg(null);
  }, [series.id]);

  const exportSummary = useMemo(() => {
    const totalChars = seriesDreams.reduce((sum, d) => sum + getDreamWordCount(d), 0);
    const organizedCount = seriesDreams.filter(d => d.status === 'organized').length;
    return { totalChars, organizedCount };
  }, [seriesDreams]);

  const handleExport = async (kind: 'epub' | 'html') => {
    if (!isTauriRuntime()) {
      const msg =
        kind === 'epub'
          ? '当前为浏览器预览模式，请在桌面端导出 .epub 电子书文件'
          : '当前为浏览器预览模式，请在桌面端导出打印版设定集 .html 文件';
      setLastExportMsg(msg);
      onToast(msg);
      return;
    }

    const baseName = sanitizeFileName(series.name);
    const filePath = await saveDialog({
      title: kind === 'epub' ? '导出系列 EPUB 3 电子书' : '导出系列设定集与小说排版 HTML',
      defaultPath: `${baseName}.${kind}`,
      filters: [
        {
          name: kind === 'epub' ? 'EPUB 3 电子书' : 'HTML 打印排版电子书',
          extensions: [kind]
        }
      ]
    });

    if (!filePath) return;

    setExportingKind(kind);
    try {
      const res =
        kind === 'epub'
          ? await bridge.exportSeriesEpub(series.id, filePath)
          : await bridge.exportSeriesBookHtml(series.id, filePath);

      if (res.ok) {
        const bytes = res.data ?? 0;
        const successMsg =
          kind === 'epub'
            ? `已生成 EPUB 3 电子书：${filePath}（${bytes} 字节）`
            : `已导出打印排版书稿 HTML：${filePath}（${bytes} 字节）`;
        setLastExportMsg(successMsg);
        onToast(successMsg);
      } else {
        const errMsg = res.error?.message ?? '导出失败';
        setLastExportMsg(errMsg);
        onToast(errMsg);
      }
    } finally {
      setExportingKind(null);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {/* 汇总卡片 */}
      <div
        className="sec-card"
        style={{
          background: 'var(--bg-panel)',
          display: 'grid',
          gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
          gap: 10
        }}
      >
        <div>
          <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>系列章节数</div>
          <div style={{ fontSize: 18, fontWeight: 700, fontFamily: 'var(--font-mono)', marginTop: 2 }}>
            {seriesDreams.length}
          </div>
        </div>
        <div>
          <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>总字数估算</div>
          <div style={{ fontSize: 18, fontWeight: 700, fontFamily: 'var(--font-mono)', marginTop: 2 }}>
            {exportSummary.totalChars.toLocaleString()}
          </div>
        </div>
        <div>
          <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>已整理篇章</div>
          <div style={{ fontSize: 18, fontWeight: 700, fontFamily: 'var(--font-mono)', marginTop: 2 }}>
            {exportSummary.organizedCount}/{seriesDreams.length}
          </div>
        </div>
        <div>
          <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>设定集词条</div>
          <div style={{ fontSize: 18, fontWeight: 700, fontFamily: 'var(--font-mono)', marginTop: 2 }}>
            {bibleEntriesCount}
          </div>
        </div>
      </div>

      {/* 导出格式选项 */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))',
          gap: 12
        }}
      >
        <div
          className="sec-card"
          style={{
            background: 'var(--bg-panel)',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            gap: 10
          }}
        >
          <div>
            <div className="sec-card-title">
              <span>📕 EPUB 3 标准电子书 (.epub)</span>
              <span className="mini-tag entity">阅读器兼容</span>
            </div>
            <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', lineHeight: 1.6 }}>
              将全系列梦境正文、分幕小说章节与设定集附录打包为标准 EPUB 3 电子书，可直接导入 Apple Books、Kindle、微信读书或 Calibre 阅读。
            </div>
          </div>
          <button
            type="button"
            className="btn btn-primary"
            disabled={exportingKind !== null || seriesDreams.length === 0}
            onClick={() => handleExport('epub')}
          >
            {exportingKind === 'epub' ? '正在生成 EPUB…' : '导出 .epub 电子书'}
          </button>
        </div>

        <div
          className="sec-card"
          style={{
            background: 'var(--bg-panel)',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            gap: 10
          }}
        >
          <div>
            <div className="sec-card-title">
              <span>🖨️ 打印级排版书稿 (.html)</span>
              <span className="mini-tag">Print-to-PDF</span>
            </div>
            <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', lineHeight: 1.6 }}>
              生成包含封面、世界观总纲、目录与分章正文的精致排版 HTML 书稿；在浏览器中打开并按 Ctrl+P / Cmd+P 即可一键另存为 PDF 实体打印稿。
            </div>
          </div>
          <button
            type="button"
            className="btn btn-teal"
            disabled={exportingKind !== null || seriesDreams.length === 0}
            onClick={() => handleExport('html')}
          >
            {exportingKind === 'html' ? '正在生成排版 HTML…' : '导出 .html 打印版书稿'}
          </button>
        </div>
      </div>

      {!isTauriRuntime() && (
        <div
          className="sec-card"
          style={{
            borderColor: 'rgba(245, 185, 113, 0.36)',
            background: 'var(--accent-amber-soft)',
            fontSize: 12.5,
            color: 'var(--text-primary)'
          }}
        >
          💡 当前运行在浏览器预览模式，原生系统保存对话框与 Rust 打包引擎仅在桌面端可用。
        </div>
      )}

      {lastExportMsg && (
        <div
          className="sec-card"
          style={{
            borderColor: 'rgba(56, 226, 199, 0.34)',
            background: 'var(--accent-teal-soft)',
            fontSize: 12.5,
            color: 'var(--text-primary)',
            fontFamily: 'var(--font-mono)',
            wordBreak: 'break-all'
          }}
        >
          {lastExportMsg}
        </div>
      )}

      {/* 章节目录预览 */}
      <div className="sec-card" style={{ background: 'var(--bg-panel)' }}>
        <div className="sec-card-title">
          <span>📑 章节目录预览（按纪年顺序）</span>
          <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
            共 {seriesDreams.length} 章
          </span>
        </div>

        {seriesDreams.length === 0 ? (
          <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', padding: '12px 4px' }}>
            系列内暂无章节，至少关联 1 篇梦境后即可导出电子书。
          </div>
        ) : (
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: 6,
              maxHeight: 210,
              overflowY: 'auto'
            }}
          >
            {seriesDreams.map((d, idx) => {
              const titleObj = getDreamDisplayTitle(d);
              const charCount = getDreamWordCount(d);
              return (
                <div
                  key={d.id}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 10,
                    padding: '6px 9px',
                    borderRadius: 'var(--radius-sm)',
                    background: 'var(--bg-surface-solid)',
                    border: '1px solid var(--border-subtle)',
                    fontSize: 12.5
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                    <span
                      style={{
                        fontFamily: 'var(--font-mono)',
                        fontSize: 11.5,
                        color: 'var(--accent-primary)',
                        flexShrink: 0
                      }}
                    >
                      第 {idx + 1} 章
                    </span>
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {titleObj.text}
                    </span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
                    {d.eraLabel && (
                      <span className="mini-tag" style={{ fontFamily: 'var(--font-mono)' }}>
                        {d.eraLabel}
                      </span>
                    )}
                    {d.novelChapters.length > 0 && (
                      <span className="mini-tag entity">含 {d.novelChapters.length} 节小说稿</span>
                    )}
                    <span style={{ fontSize: 11.5, color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>
                      {charCount} 字
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
