import React from 'react';
import { StreakIconKind } from '../core/streak';
import { AiMode, ThemeId } from '../types/domain';
import { StreakBadgeIcon } from './StreakBadgeIcon';

export type NavPage = 'timeline' | 'workbench' | 'atlas' | 'insights' | 'agent' | 'square';

interface SidebarProps {
  page: NavPage;
  draftCount: number;
  totalDreams: number;
  entityCount: number;
  squareCount: number;
  currentStreak: number;
  streakIcon: StreakIconKind | null;
  theme: ThemeId;
  aiMode: AiMode;
  activeProviderName?: string;
  lanDropRunning?: boolean;
  onSwitchPage: (page: NavPage) => void;
  onOpenZen: () => void;
  onOpenLanDrop?: () => void;
  onOpenQuickDraft: () => void;
  onOpenImport: () => void;
  onOpenSearch: () => void;
  onOpenSettings: () => void;
  onChangeTheme: (theme: ThemeId) => void;
  collapsed?: boolean;
}

export const Sidebar: React.FC<SidebarProps> = ({
  page,
  draftCount,
  totalDreams,
  entityCount,
  squareCount,
  currentStreak,
  streakIcon,
  theme,
  aiMode,
  activeProviderName,
  lanDropRunning = false,
  onSwitchPage,
  onOpenZen,
  onOpenLanDrop,
  onOpenQuickDraft,
  onOpenImport,
  onOpenSearch,
  onOpenSettings,
  onChangeTheme,
  collapsed = false
}) => {
  const modeClass = aiMode === 'offline' ? 'offline' : aiMode === 'cloud' ? 'ai-cloud' : 'ai-local';
  const dotClass = aiMode === 'offline' ? 'teal' : aiMode === 'cloud' ? 'indigo' : 'violet';
  const modeLabel =
    aiMode === 'offline'
      ? '本地离线模式'
      : aiMode === 'cloud'
        ? `AI · ${activeProviderName || '云端API'}`
        : `AI · ${activeProviderName || '本地Ollama'}`;

  const activeNav = page === 'workbench' ? 'timeline' : page;

  return (
    <aside className={`sidebar ${collapsed ? 'collapsed' : ''}`} aria-hidden={collapsed}>
      <div className="brand">
        <div className="brand-left">
          <div className="brand-logo">DA</div>
          <div>
            <div className="brand-title">Dream Atlas</div>
            <div className="brand-sub">平行梦境档案库</div>
          </div>
        </div>
        <span className="brand-badge">v1.1</span>
      </div>

      <div className="quick-actions">
        <button className="btn btn-zen" onClick={onOpenZen}>
          🌙 晨间速记 60s (含语音)
        </button>
        <div className="quick-btn-row">
          <button className="btn btn-primary btn-sm" onClick={onOpenQuickDraft}>
            + 记新梦
          </button>
          <button className="btn btn-sm" onClick={onOpenImport}>
            📥 导入碎片
          </button>
        </div>
        {onOpenLanDrop && (
          <button
            className="btn btn-sm"
            onClick={onOpenLanDrop}
            style={{ justifyContent: lanDropRunning ? 'space-between' : 'center' }}
          >
            <span>📱 手机扫码速记 (局域网)</span>
            {lanDropRunning && (
              <span
                style={{
                  fontSize: 10.5,
                  fontWeight: 600,
                  color: 'var(--accent-teal)',
                  textShadow: '0 0 8px rgba(56, 226, 199, 0.55)'
                }}
              >
                ● 监听中
              </span>
            )}
          </button>
        )}
        <button className="btn search-trigger" onClick={onOpenSearch}>
          <span>🔍 快速搜索</span>
          <span className="kbd">Ctrl+K</span>
        </button>
      </div>

      <div className="nav-section-label">🔒 本地私密梦库</div>
      <nav className="nav-list">
        <div
          className={`nav-item ${activeNav === 'timeline' ? 'active' : ''}`}
          onClick={() => onSwitchPage('timeline')}
        >
          <span className="nav-item-left">📖 梦境流 & 日历</span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            {currentStreak > 0 && (
              <span
                className={`streak-mini-pill ${currentStreak >= 8 ? 'ringed' : ''}`}
                title={`已连续观测 ${currentStreak} 天`}
              >
                {streakIcon ? <StreakBadgeIcon kind={streakIcon} size={13} /> : '🌙'}
                <span>{currentStreak}d</span>
              </span>
            )}
            <span className={`nav-count ${draftCount > 0 ? 'warn' : ''}`} title="待整理草稿数">
              {draftCount > 0 ? `${draftCount} 草稿` : totalDreams}
            </span>
          </span>
        </div>
        <div
          className={`nav-item ${activeNav === 'atlas' ? 'active' : ''}`}
          onClick={() => onSwitchPage('atlas')}
        >
          <span className="nav-item-left">🕸 星云图谱 Atlas</span>
          <span className="nav-count">{entityCount}</span>
        </div>
        <div
          className={`nav-item ${activeNav === 'insights' ? 'active' : ''}`}
          onClick={() => onSwitchPage('insights')}
        >
          <span className="nav-item-left">📊 感官与节律洞察</span>
        </div>
        <div
          className={`nav-item ${activeNav === 'agent' ? 'active' : ''}`}
          onClick={() => onSwitchPage('agent')}
        >
          <span className="nav-item-left">✦ 星梦 Agent 助手</span>
          <span className="nav-count">{aiMode === 'offline' ? '离线' : 'AI'}</span>
        </div>
      </nav>

      <div className="sidebar-divider" />

      <div className="nav-section-label">🌐 公开隔离区 (Phase 2)</div>
      <nav className="nav-list">
        <div
          className={`nav-item ${activeNav === 'square' ? 'active' : ''}`}
          onClick={() => onSwitchPage('square')}
        >
          <span className="nav-item-left">💬 梦友广场 · 共梦雷达</span>
          <span className="nav-count">{squareCount}</span>
        </div>
      </nav>

      <div className="sidebar-footer">
        <div className="theme-switcher" title="切换界面视觉主题">
          <button
            className={`theme-opt ${theme === 'starlight' ? 'active' : ''}`}
            onClick={() => onChangeTheme('starlight')}
          >
            🌌 星夜
          </button>
          <button
            className={`theme-opt ${theme === 'dreamcore' ? 'active' : ''}`}
            onClick={() => onChangeTheme('dreamcore')}
          >
            🔮 梦核
          </button>
          <button
            className={`theme-opt ${theme === 'morning' ? 'active' : ''}`}
            onClick={() => onChangeTheme('morning')}
          >
            ☀️ 晨雾
          </button>
        </div>
        <div className="nav-item" onClick={onOpenSettings}>
          <span className="nav-item-left">⚙ 设置、AI 与脱敏词典</span>
        </div>
        <div className={`mode-pill ${modeClass}`} onClick={onOpenSettings} title="点击切换 AI 运行模式">
          <span style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
            <span className={`dot ${dotClass}`} />
            <span>{modeLabel}</span>
          </span>
          <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>切换</span>
        </div>
      </div>
    </aside>
  );
};
