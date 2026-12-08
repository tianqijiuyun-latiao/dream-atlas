import React, { Suspense, useEffect, useMemo, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';

const AgentView = React.lazy(() => import('./components/AgentView').then(m => ({ default: m.AgentView })));
const AtlasView = React.lazy(() => import('./components/AtlasView').then(m => ({ default: m.AtlasView })));
const InsightsView = React.lazy(() => import('./components/InsightsView').then(m => ({ default: m.InsightsView })));
const SquareView = React.lazy(() => import('./components/SquareView').then(m => ({ default: m.SquareView })));
const WorkbenchView = React.lazy(() => import('./components/WorkbenchView').then(m => ({ default: m.WorkbenchView })));
const SettingsModal = React.lazy(() => import('./components/SettingsModal').then(m => ({ default: m.SettingsModal })));
const UpdateModal = React.lazy(() => import('./components/UpdateModal').then(m => ({ default: m.UpdateModal })));
const LanDropModal = React.lazy(() => import('./components/LanDropModal').then(m => ({ default: m.LanDropModal })));
const StoryBibleModal = React.lazy(() => import('./components/StoryBibleModal').then(m => ({ default: m.StoryBibleModal })));

class MainStageErrorBoundary extends React.Component<
  { resetKey: string; children: React.ReactNode },
  { error: Error | null }
> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidUpdate(prevProps: { resetKey: string }) {
    if (prevProps.resetKey !== this.props.resetKey && this.state.error) {
      this.setState({ error: null });
    }
  }

  render() {
    if (this.state.error) {
      return (
        <div
          style={{
            margin: 'auto',
            maxWidth: 460,
            padding: '24px 28px',
            borderRadius: 14,
            background: 'var(--bg-surface-solid)',
            border: '1px solid var(--border-strong)',
            textAlign: 'center',
            display: 'flex',
            flexDirection: 'column',
            gap: 12
          }}
        >
          <div style={{ fontSize: 28 }}>✦</div>
          <strong style={{ fontSize: 15 }}>当前视图渲染遇到异常</strong>
          <div className="muted" style={{ fontSize: 12.5 }}>
            {this.state.error.message || '发生了意外的界面渲染错误，点击下方按钮可立即恢复。'}
          </div>
          <div style={{ display: 'flex', justifyContent: 'center', gap: 10 }}>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => this.setState({ error: null })}
            >
              重新加载视图
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
import {
  ExportModal,
  ImportModal,
  PosterModal,
  PublishModal,
  QuickDraftModal,
  SearchModal,
  VaultLockOverlay,
  ZenCaptureOverlay
} from './components/Modals';
import { Sidebar } from './components/Sidebar';
import { StreakCelebration } from './components/StreakCelebration';
import { TimelineView } from './components/TimelineView';
import { Titlebar } from './components/Titlebar';
import { computeStreakSummary } from './core/streak';
import { useVaultStore } from './store/useVaultStore';

export const App: React.FC = () => {
  const {
    vault,
    dreamMetaVersion,
    status,
    page,
    activeDreamId,
    atlasFocusNode,
    locked,
    aiBusy,
    providers,
    zenOpen,
    quickDraftState,
    importOpen,
    searchOpen,
    settingsOpen,
    settingsInitialTab,
    publishDreamId,
    posterDreamId,
    exportMode,
    activeCelebrationMilestone,
    toasts,
    updateConfig,
    updateCheck,
    updateChecking,
    updateDownloading,
    updateProgress,
    updateStaged,
    updateError,
    updateModalOpen,
    lanDropOpen,
    lanDropRunning,
    storyBibleSeriesId,
    lucidPrefs,
    desktopPrefs
  } = useVaultStore(
    useShallow(s => ({
      vault: s.vault,
      dreamMetaVersion: s.dreamMetaVersion,
      status: s.status,
      page: s.page,
      activeDreamId: s.activeDreamId,
      atlasFocusNode: s.atlasFocusNode,
      locked: s.locked,
      aiBusy: s.aiBusy,
      providers: s.providers,
      zenOpen: s.zenOpen,
      quickDraftState: s.quickDraftState,
      importOpen: s.importOpen,
      searchOpen: s.searchOpen,
      settingsOpen: s.settingsOpen,
      settingsInitialTab: s.settingsInitialTab,
      publishDreamId: s.publishDreamId,
      posterDreamId: s.posterDreamId,
      exportMode: s.exportMode,
      activeCelebrationMilestone: s.activeCelebrationMilestone,
      toasts: s.toasts,
      updateConfig: s.updateConfig,
      updateCheck: s.updateCheck,
      updateChecking: s.updateChecking,
      updateDownloading: s.updateDownloading,
      updateProgress: s.updateProgress,
      updateStaged: s.updateStaged,
      updateError: s.updateError,
      updateModalOpen: s.updateModalOpen,
      lanDropOpen: s.lanDropOpen,
      lanDropRunning: s.lanDropRunning,
      storyBibleSeriesId: s.storyBibleSeriesId,
      lucidPrefs: s.lucidPrefs,
      desktopPrefs: s.desktopPrefs
    }))
  );
  const actions = useVaultStore.getState();
  const activeProviderName = providers.find(p => p.isActive)?.name;

  useEffect(() => {
    let cleanup: (() => void) | undefined;
    void actions.initApp().then(fn => {
      cleanup = fn;
    });
    return () => {
      cleanup?.();
      void actions.flushPendingDreamSaves();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        actions.setSearchOpen(true);
      }
      if (e.key === 'Escape') {
        actions.setZenOpen(false);
        actions.setQuickDraftState({ open: false });
        actions.setImportOpen(false);
        actions.setSearchOpen(false);
        actions.setSettingsOpen(false);
        actions.setPublishDreamId(null);
        actions.setPosterDreamId(null);
        actions.setExportMode(null);
        actions.setLanDropOpen(false);
        actions.setStoryBibleSeriesId(null);
        actions.dismissCelebration();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const dreamById = useMemo(
    () => new Map(vault.dreams.map(d => [d.id, d])),
    [vault.dreams]
  );

  const activeDream = dreamById.get(activeDreamId) ?? vault.dreams[0] ?? null;
  const activeBibleSeries = storyBibleSeriesId
    ? vault.series.find(s => s.id === storyBibleSeriesId) ?? null
    : null;

  const draftCount = useMemo(() => {
    void dreamMetaVersion;
    const list = useVaultStore.getState().vault.dreams;
    let cnt = 0;
    for (const d of list) {
      if (d.status === 'draft') cnt += 1;
    }
    return cnt;
  }, [dreamMetaVersion]);

  const streak = useMemo(() => {
    void dreamMetaVersion;
    const list = useVaultStore.getState().vault.dreams;
    return computeStreakSummary(
      list,
      vault.realityLogs ?? [],
      vault.celebratedMilestones ?? []
    );
  }, [dreamMetaVersion, vault.realityLogs, vault.celebratedMilestones]);

  const publishDream = publishDreamId ? dreamById.get(publishDreamId) ?? null : null;
  const posterDream = posterDreamId ? dreamById.get(posterDreamId) ?? null : null;

  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem('dream-atlas-sidebar-collapsed') === '1';
    } catch {
      return false;
    }
  });

  const toggleSidebar = () => {
    setSidebarCollapsed(prev => {
      const next = !prev;
      try {
        localStorage.setItem('dream-atlas-sidebar-collapsed', next ? '1' : '0');
      } catch {
        // ignore
      }
      return next;
    });
  };

  return (
    <div className="app-root">
      <Titlebar
        dreamCount={vault.dreams.length}
        sqliteVecEnabled={Boolean(status?.sqliteVecEnabled)}
        updateAvailable={Boolean(updateCheck?.hasUpdate)}
        updateVersion={updateCheck?.latestVersion}
        updateChannel={updateConfig?.channel}
        zenHotkey={desktopPrefs.zenHotkey}
        sidebarCollapsed={sidebarCollapsed}
        onToggleSidebar={toggleSidebar}
        onOpenSearch={() => actions.setSearchOpen(true)}
        onOpenZen={() => actions.setZenOpen(true)}
        onOpenUpdate={() => actions.setUpdateModalOpen(true)}
      />

      <div className="app-shell">
        <Sidebar
          collapsed={sidebarCollapsed}
          page={page}
          draftCount={draftCount}
          totalDreams={vault.dreams.length}
          entityCount={vault.entities.length}
          squareCount={vault.squarePosts.length}
          currentStreak={streak.currentStreak}
          streakIcon={streak.currentBadge?.iconKind ?? null}
          theme={vault.theme}
          aiMode={vault.aiMode}
          activeProviderName={activeProviderName}
          lanDropRunning={lanDropRunning}
          onSwitchPage={p => {
            actions.setAtlasFocusNode(null);
            actions.setPage(p);
          }}
          onOpenZen={() => actions.setZenOpen(true)}
          onOpenLanDrop={() => actions.setLanDropOpen(true)}
          onOpenQuickDraft={() => actions.setQuickDraftState({ open: true })}
          onOpenImport={() => actions.setImportOpen(true)}
          onOpenSearch={() => actions.setSearchOpen(true)}
          onOpenSettings={() => actions.setSettingsOpen(true)}
          onChangeTheme={theme => void actions.setTheme(theme)}
        />

        <main className="main-stage">
          <MainStageErrorBoundary resetKey={`${page}-${activeDreamId ?? ''}`}>
            <Suspense fallback={<div className="lazy-stage-fallback">正在唤醒星图视图…</div>}>
              {page === 'timeline' && (
                <TimelineView
                  dreams={vault.dreams}
                  entities={vault.entities}
                  series={vault.series}
                  realityLogs={vault.realityLogs ?? []}
                  celebratedMilestones={vault.celebratedMilestones ?? []}
                  heroCollapsed={vault.heroCollapsed}
                  onToggleHero={() => void actions.toggleHeroCollapsed()}
                  onOpenDream={id => {
                    actions.setActiveDreamId(id);
                    actions.setPage('workbench');
                  }}
                  onDeleteDream={id => void actions.deleteDream(id)}
                  onOpenQuickDraft={(presetDate, forceFuzzy) =>
                    actions.setQuickDraftState({ open: true, presetDate, forceFuzzy })
                  }
                  onOpenZen={() => actions.setZenOpen(true)}
                  onOpenImport={() => actions.setImportOpen(true)}
                  onGoAtlas={() => actions.setPage('atlas')}
                  onOpenStoryBible={seriesId => actions.setStoryBibleSeriesId(seriesId)}
                  onUpsertRealityLog={log => void actions.upsertRealityLog(log)}
                  onQuickCheckInNoDream={dateIso => void actions.quickCheckInNoDream(dateIso)}
                  onReplayCelebration={days => actions.replayCelebration(days)}
                />
              )}

              {page === 'workbench' && activeDream && (
                <WorkbenchView
                  dream={activeDream}
                  allDreams={vault.dreams}
                  entities={vault.entities}
                  series={vault.series}
                  dreamRelations={vault.dreamRelations ?? []}
                  aiMode={vault.aiMode}
                  aiBusy={aiBusy}
                  onBack={() => actions.setPage('timeline')}
                  onUpdateDream={actions.updateDream}
                  onDeleteDream={id => void actions.deleteDream(id)}
                  onAddManualEntity={(dreamId, type, name) =>
                    void actions.addManualEntity(dreamId, type, name)
                  }
                  onUnlinkEntity={(dreamId, entityId) => void actions.unlinkEntity(dreamId, entityId)}
                  onAddDreamRelation={(srcId, tgtId, relType) =>
                    actions.addDreamRelation(srcId, tgtId, relType)
                  }
                  onDeleteDreamRelation={relId => actions.deleteDreamRelation(relId)}
                  onRunAiExtract={dreamId => void actions.runAiExtract(dreamId)}
                  onAcceptAiCandidate={(dreamId, idx) =>
                    void actions.reviewAiCandidate(dreamId, idx, true)
                  }
                  onRejectAiCandidate={(dreamId, idx) =>
                    void actions.reviewAiCandidate(dreamId, idx, false)
                  }
                  onSendAiChat={(dreamId, perspective, text) =>
                    void actions.sendAiChat(dreamId, perspective, text)
                  }
                  onCreateSeriesForDream={(dreamId, name) =>
                    void actions.createSeriesForDream(dreamId, name)
                  }
                  onOpenEntityInAtlas={entityId => {
                    actions.setAtlasFocusNode(`ent:${entityId}`);
                    actions.setPage('atlas');
                  }}
                  onOpenDream={id => actions.setActiveDreamId(id)}
                  onOpenPublish={id => actions.setPublishDreamId(id)}
                  onOpenPoster={id => actions.setPosterDreamId(id)}
                  onOpenStoryBible={seriesId => actions.setStoryBibleSeriesId(seriesId)}
                  onOpenSettings={() => actions.setSettingsOpen(true)}
                  onToast={actions.toast}
                />
              )}

              {page === 'atlas' && (
                <AtlasView
                  dreams={vault.dreams}
                  entities={vault.entities}
                  series={vault.series}
                  dreamRelations={vault.dreamRelations ?? []}
                  initialNodeKey={atlasFocusNode}
                  onOpenDream={id => {
                    actions.setActiveDreamId(id);
                    actions.setPage('workbench');
                  }}
                  onUpdateEntity={actions.updateEntity}
                  onMergeEntities={actions.mergeEntities}
                  onToast={actions.toast}
                />
              )}

              {page === 'insights' && (
                <InsightsView
                  dreams={vault.dreams}
                  entities={vault.entities}
                  realityLogs={vault.realityLogs ?? []}
                  celebratedMilestones={vault.celebratedMilestones ?? []}
                  pinnedSigns={lucidPrefs.pinnedSigns}
                  onTogglePinSign={label => actions.togglePinnedDreamSign(label)}
                  onOpenLucidSettings={() => actions.setSettingsOpen(true, 'desktop')}
                  onOpenExport={mode => actions.setExportMode(mode)}
                  onToast={actions.toast}
                />
              )}

              {page === 'agent' && (
                <AgentView
                  onOpenDream={id => {
                    actions.setActiveDreamId(id);
                    actions.setPage('workbench');
                  }}
                  onOpenSettings={() => actions.setSettingsOpen(true)}
                />
              )}

              {page === 'square' && (
                <SquareView
                  localDreams={vault.dreams}
                  posts={vault.squarePosts}
                  onLikePost={postId => void actions.likePost(postId)}
                  onAddComment={(postId, text) => void actions.addComment(postId, text)}
                />
              )}
            </Suspense>
          </MainStageErrorBoundary>
        </main>
      </div>

      <ZenCaptureOverlay
        open={zenOpen}
        onClose={() => actions.setZenOpen(false)}
        onSave={(content, sensory, openWorkbench, audioPath) =>
          void actions.saveZenDream(content, sensory, openWorkbench, audioPath)
        }
        onToast={actions.toast}
      />

      <QuickDraftModal
        open={quickDraftState.open}
        presetDate={quickDraftState.presetDate}
        forceFuzzy={quickDraftState.forceFuzzy}
        existingDreams={vault.dreams}
        onClose={() => actions.setQuickDraftState({ open: false })}
        onSave={input => void actions.saveQuickDraft(input)}
        onToast={actions.toast}
      />

      <ImportModal
        open={importOpen}
        watchDir={status?.watchDir ?? null}
        watching={Boolean(status?.watching)}
        onClose={() => actions.setImportOpen(false)}
        onBatchPaste={raw => void actions.batchPasteImport(raw)}
        onImportDraft={(content, label) => void actions.importDraftText(content, label)}
        onImportNativeFiles={paths => void actions.importNativeFiles(paths)}
        onSetWatchDir={dir => void actions.setWatchDir(dir)}
        onScanInboxNow={() => void actions.scanInboxNow()}
        onToast={actions.toast}
      />

      <SearchModal
        open={searchOpen}
        dreams={vault.dreams}
        entities={vault.entities}
        onClose={() => actions.setSearchOpen(false)}
        onSelectDream={id => {
          actions.setActiveDreamId(id);
          actions.setPage('workbench');
        }}
        onSelectEntity={id => {
          actions.setAtlasFocusNode(`ent:${id}`);
          actions.setPage('atlas');
        }}
      />

      <PublishModal
        dream={publishDream}
        rules={vault.desensitizeRules}
        onClose={() => actions.setPublishDreamId(null)}
        onConfirm={dreamId => void actions.confirmPublish(dreamId)}
      />

      <PosterModal
        dream={posterDream}
        rules={vault.desensitizeRules}
        onClose={() => actions.setPosterDreamId(null)}
        onToast={actions.toast}
      />

      <Suspense fallback={null}>
        {settingsOpen && (
          <SettingsModal
            open={settingsOpen}
            initialTab={settingsInitialTab}
            theme={vault.theme}
            celebrationEnabled={vault.celebrationEnabled ?? true}
            status={status}
            rules={vault.desensitizeRules}
            updateConfig={updateConfig}
            updateCheck={updateCheck}
            updateChecking={updateChecking}
            lucidPrefs={lucidPrefs}
            onClose={() => actions.setSettingsOpen(false)}
            onDesktopPrefsSaved={actions.setDesktopPrefs}
            onChangeTheme={theme => void actions.setTheme(theme)}
            onChangeCelebrationEnabled={enabled => void actions.setCelebrationEnabled(enabled)}
            onBackupSnapshot={() => actions.backupSnapshot()}
            onRefreshVault={() => actions.refreshVault()}
            onSetPinLock={pin => void actions.setPinLock(pin)}
            onSetWatchDir={dir => void actions.setWatchDir(dir)}
            onScanInboxNow={() => void actions.scanInboxNow()}
            onAddRule={(f, r) => void actions.addDesensitizeRule(f, r)}
            onRemoveRule={id => void actions.removeDesensitizeRule(id)}
            onResetDemo={() => void actions.resetDemo()}
            onSaveUpdateConfig={(channel, autoCheck) =>
              void actions.saveUpdateConfig(channel, autoCheck)
            }
            onCheckUpdate={channel => void actions.checkForUpdates(false, channel)}
            onOpenUpdateModal={() => {
              actions.setSettingsOpen(false);
              actions.setUpdateModalOpen(true);
            }}
            onSaveLucidPrefs={prefs => actions.saveLucidPrefs(prefs)}
            onToast={actions.toast}
          />
        )}

        {updateModalOpen && (
          <UpdateModal
            open={updateModalOpen}
            config={updateConfig}
            checkResult={updateCheck}
            checking={updateChecking}
            downloading={updateDownloading}
            progress={updateProgress}
            staged={updateStaged}
            error={updateError}
            onClose={() => actions.setUpdateModalOpen(false)}
            onRecheck={channel => void actions.checkForUpdates(false, channel)}
            onStartDownload={() => void actions.downloadLatestUpdate()}
            onCancelDownload={() => void actions.cancelUpdateDownload()}
            onApplyAndRestart={() => void actions.applyDownloadedUpdate()}
            onSkipVersion={() => void actions.skipLatestUpdateVersion()}
          />
        )}

        {lanDropOpen && (
          <LanDropModal
            open={lanDropOpen}
            onClose={() => actions.setLanDropOpen(false)}
            onRefreshVault={() => actions.refreshVault()}
            onToast={actions.toast}
            onStatusChange={actions.setLanDropRunning}
          />
        )}

        {activeBibleSeries && (
          <StoryBibleModal
            open={Boolean(activeBibleSeries)}
            series={activeBibleSeries}
            dreams={vault.dreams}
            entities={vault.entities}
            onClose={() => actions.setStoryBibleSeriesId(null)}
            onOpenDream={id => {
              actions.setStoryBibleSeriesId(null);
              actions.setActiveDreamId(id);
              actions.setPage('workbench');
            }}
            onToast={actions.toast}
          />
        )}
      </Suspense>

      <ExportModal
        mode={exportMode}
        dreams={vault.dreams}
        onClose={() => actions.setExportMode(null)}
        onToast={actions.toast}
      />

      <VaultLockOverlay open={locked} onUnlock={pin => actions.unlockVault(pin)} />

      <StreakCelebration
        milestone={activeCelebrationMilestone}
        currentStreak={streak.currentStreak}
        longestStreak={streak.longestStreak}
        totalDreams={vault.dreams.length}
        onClose={() => actions.dismissCelebration()}
        onToast={actions.toast}
      />

      <div className="toast-wrap">
        {toasts.map(t => (
          <div key={t.id} className="toast">
            {t.msg}
          </div>
        ))}
      </div>
    </div>
  );
};
