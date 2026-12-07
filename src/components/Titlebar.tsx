import React, { useEffect, useState } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { isTauriRuntime } from '../services/bridge';
import { UpdateChannel } from '../types/domain';

interface TitlebarProps {
  dreamCount: number;
  sqliteVecEnabled: boolean;
  updateAvailable?: boolean;
  updateVersion?: string;
  updateChannel?: UpdateChannel;
  zenHotkey?: string;
  sidebarCollapsed?: boolean;
  onToggleSidebar?: () => void;
  onOpenSearch: () => void;
  onOpenZen: () => void;
  onOpenUpdate?: () => void;
}

export const Titlebar: React.FC<TitlebarProps> = ({
  dreamCount,
  sqliteVecEnabled,
  updateAvailable = false,
  updateVersion,
  updateChannel,
  zenHotkey = 'Alt+Shift+D',
  sidebarCollapsed = false,
  onToggleSidebar,
  onOpenSearch,
  onOpenZen,
  onOpenUpdate
}) => {
  const [maximized, setMaximized] = useState(false);
  const tauri = isTauriRuntime();

  useEffect(() => {
    if (!tauri) return;
    const win = getCurrentWindow();
    win.isMaximized().then(setMaximized).catch(() => {});
    let unlisten: (() => void) | undefined;
    win
      .onResized(async () => {
        try {
          setMaximized(await win.isMaximized());
        } catch {
          // ignore
        }
      })
      .then(fn => {
        unlisten = fn;
      })
      .catch(() => {});
    return () => {
      unlisten?.();
    };
  }, [tauri]);

  const handleMinimize = () => {
    if (!tauri) return;
    void getCurrentWindow().minimize();
  };

  const handleToggleMaximize = async () => {
    if (!tauri) return;
    const win = getCurrentWindow();
    await win.toggleMaximize();
    setMaximized(await win.isMaximized());
  };

  const handleClose = () => {
    if (!tauri) return;
    void getCurrentWindow().close();
  };

  return (
    <header className="titlebar" data-tauri-drag-region>
      <div className="titlebar-left" data-tauri-drag-region>
        {onToggleSidebar && (
          <button
            type="button"
            className={`titlebar-sidebar-btn ${sidebarCollapsed ? 'collapsed' : ''}`}
            title={sidebarCollapsed ? '展开左侧导航栏' : '隐藏左侧导航栏'}
            aria-label={sidebarCollapsed ? '展开左侧导航栏' : '隐藏左侧导航栏'}
            aria-pressed={!sidebarCollapsed}
            onMouseDown={e => e.stopPropagation()}
            onClick={onToggleSidebar}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <rect x="3" y="4" width="18" height="16" rx="2.5" />
              <line x1="9" y1="4" x2="9" y2="20" />
              {sidebarCollapsed ? (
                <polyline points="13 10 15.5 12 13 14" />
              ) : (
                <polyline points="15 10 12.5 12 15 14" />
              )}
            </svg>
          </button>
        )}
        <span className="titlebar-orb" />
        <span className="titlebar-name" data-tauri-drag-region>
          Dream Atlas
        </span>
        <span className="titlebar-pill">
          {tauri ? 'SQLite WAL 本地主库' : 'Browser Preview'} · {dreamCount} 梦境
          {sqliteVecEnabled ? ' · Vec' : ''}
        </span>
      </div>

      <div className="titlebar-center">
        <button
          type="button"
          className="titlebar-search"
          onClick={onOpenSearch}
          title="全局全文检索 (Ctrl+K)"
        >
          <span className="titlebar-search-left">
            <svg
              className="titlebar-search-icon"
              width="13"
              height="13"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.1"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <circle cx="11" cy="11" r="7.5" />
              <path d="M20 20l-3.8-3.8" />
            </svg>
            <span className="titlebar-search-placeholder">
              搜索梦境、人物、地点或感官…
            </span>
          </span>
          <span className="titlebar-search-kbd">
            <kbd className="kbd">Ctrl</kbd>
            <kbd className="kbd">K</kbd>
          </span>
        </button>
      </div>

      <div className="titlebar-right">
        {updateAvailable && onOpenUpdate && (
          <button
            className="titlebar-action titlebar-update-pill"
            onClick={onOpenUpdate}
            title={`发现${updateChannel === 'dev' ? ' Dev ' : ' '}新版本 ${updateVersion ?? ''}，点击查看详情并一键升级`}
          >
            ⬆ {updateChannel === 'dev' ? 'Dev 更新' : '新版本'} {updateVersion ?? ''}
          </button>
        )}
        <button
          className="titlebar-action"
          onClick={onOpenZen}
          title={`晨间 60s 暗光速记 (全局热键 ${zenHotkey})`}
        >
          🌙 速记 ({zenHotkey})
        </button>
        {tauri && (
          <div className="win-controls">
            <button
              className="win-btn"
              onClick={handleMinimize}
              aria-label="最小化"
              title="最小化"
            >
              ─
            </button>
            <button
              className="win-btn"
              onClick={handleToggleMaximize}
              aria-label={maximized ? '还原' : '最大化'}
              title={maximized ? '还原' : '最大化'}
            >
              {maximized ? '❐' : '□'}
            </button>
            <button
              className="win-btn close"
              onClick={handleClose}
              aria-label="关闭"
              title="关闭"
            >
              ✕
            </button>
          </div>
        )}
      </div>
    </header>
  );
};
