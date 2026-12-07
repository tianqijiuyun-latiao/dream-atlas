import React, { Suspense, useEffect } from 'react';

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
  const store = useVaultStore();
  const { vault, status, page, activeDreamId, atlasFocusNode, locked } = store;
  const activeProviderName = store.providers.find(p => p.isActive)?.name;

  useEffect(() => {
    let cleanup: (() => void) | undefined;
    void store.initApp().then(fn => {
      cleanup = fn;
    });
    return () => {
      cleanup?.();
      void store.flushPendingDreamSaves();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        store.setSearchOpen(true);
      }
      if (e.key === 'Escape') {
        store.setZenOpen(false);
        store.setQuickDraftState({ open: false });
        store.setImportOpen(false);
        store.setSearchOpen(false);
        store.setSettingsOpen(false);
        store.setPublishDreamId(null);
        store.setPosterDreamId(null);
        store.setExportMode(null);
        store.setLanDropOpen(false);
        store.setStoryBibleSeriesId(null);
        store.dismissCelebration();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const activeDream =
    vault.dreams.find(d => d.id === activeDreamId) ?? vault.dreams[0] ?? null;
  const activeBibleSeries = store.storyBibleSeriesId
    ? vault.series.find(s => s.id === store.storyBibleSeriesId) ?? null
    : null;

  const draftCount = vault.dreams.filter(d => d.status === 'draft').length;
  const streak = computeStreakSummary(
    vault.dreams,
    vault.realityLogs ?? [],
    vault.celebratedMilestones ?? []
  );
  const publishDream = store.publishDreamId
    ? vault.dreams.find(d => d.id === store.publishDreamId) ?? null
    : null;
  const posterDream = store.posterDreamId
    ? vault.dreams.find(d => d.id === store.posterDreamId) ?? null
    : null;

  return (
    <div className="app-root">
      <Titlebar
        dreamCount={vault.dreams.length}
        sqliteVecEnabled={Boolean(status?.sqliteVecEnabled)}
        updateAvailable={Boolean(store.updateCheck?.hasUpdate)}
        updateVersion={store.updateCheck?.latestVersion}
        updateChannel={store.updateConfig?.channel}
        onOpenSearch={() => store.setSearchOpen(true)}
        onOpenZen={() => store.setZenOpen(true)}
        onOpenUpdate={() => store.setUpdateModalOpen(true)}
      />

      <div className="app-shell">
        <Sidebar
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
          onSwitchPage={p => {
            store.setAtlasFocusNode(null);
            store.setPage(p);
          }}
          onOpenZen={() => store.setZenOpen(true)}
          onOpenLanDrop={() => store.setLanDropOpen(true)}
          onOpenQuickDraft={() => store.setQuickDraftState({ open: true })}
          onOpenImport={() => store.setImportOpen(true)}
          onOpenSearch={() => store.setSearchOpen(true)}
          onOpenSettings={() => store.setSettingsOpen(true)}
          onChangeTheme={theme => void store.setTheme(theme)}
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
                  onToggleHero={() => void store.toggleHeroCollapsed()}
                  onOpenDream={id => {
                    store.setActiveDreamId(id);
                    store.setPage('workbench');
                  }}
                  onDeleteDream={id => void store.deleteDream(id)}
                  onOpenQuickDraft={(presetDate, forceFuzzy) =>
                    store.setQuickDraftState({ open: true, presetDate, forceFuzzy })
                  }
                  onOpenZen={() => store.setZenOpen(true)}
                  onOpenImport={() => store.setImportOpen(true)}
                  onGoAtlas={() => store.setPage('atlas')}
                  onOpenStoryBible={seriesId => store.setStoryBibleSeriesId(seriesId)}
                  onUpsertRealityLog={log => void store.upsertRealityLog(log)}
                  onQuickCheckInNoDream={dateIso => void store.quickCheckInNoDream(dateIso)}
                  onReplayCelebration={days => store.replayCelebration(days)}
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
                  aiBusy={store.aiBusy}
                  onBack={() => store.setPage('timeline')}
                  onUpdateDream={store.updateDream}
                  onDeleteDream={id => void store.deleteDream(id)}
                  onAddManualEntity={(dreamId, type, name) =>
                    void store.addManualEntity(dreamId, type, name)
                  }
                  onUnlinkEntity={(dreamId, entityId) => void store.unlinkEntity(dreamId, entityId)}
                  onAddDreamRelation={(srcId, tgtId, relType) =>
                    store.addDreamRelation(srcId, tgtId, relType)
                  }
                  onDeleteDreamRelation={relId => store.deleteDreamRelation(relId)}
                  onRunAiExtract={dreamId => void store.runAiExtract(dreamId)}
                  onAcceptAiCandidate={(dreamId, idx) =>
                    void store.reviewAiCandidate(dreamId, idx, true)
                  }
                  onRejectAiCandidate={(dreamId, idx) =>
                    void store.reviewAiCandidate(dreamId, idx, false)
                  }
                  onSendAiChat={(dreamId, perspective, text) =>
                    void store.sendAiChat(dreamId, perspective, text)
                  }
                  onCreateSeriesForDream={(dreamId, name) =>
                    void store.createSeriesForDream(dreamId, name)
                  }
                  onOpenEntityInAtlas={entityId => {
                    store.setAtlasFocusNode(`ent:${entityId}`);
                    store.setPage('atlas');
                  }}
                  onOpenDream={id => store.setActiveDreamId(id)}
                  onOpenPublish={id => store.setPublishDreamId(id)}
                  onOpenPoster={id => store.setPosterDreamId(id)}
                  onOpenStoryBible={seriesId => store.setStoryBibleSeriesId(seriesId)}
                  onOpenSettings={() => store.setSettingsOpen(true)}
                  onToast={store.toast}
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
                    store.setActiveDreamId(id);
                    store.setPage('workbench');
                  }}
                  onUpdateEntity={store.updateEntity}
                  onMergeEntities={store.mergeEntities}
                  onToast={store.toast}
                />
              )}

              {page === 'insights' && (
                <InsightsView
                  dreams={vault.dreams}
                  entities={vault.entities}
                  realityLogs={vault.realityLogs ?? []}
                  celebratedMilestones={vault.celebratedMilestones ?? []}
                  pinnedSigns={store.lucidPrefs.pinnedSigns}
                  onTogglePinSign={label => store.togglePinnedDreamSign(label)}
                  onOpenLucidSettings={() => store.setSettingsOpen(true)}
                  onOpenExport={mode => store.setExportMode(mode)}
                  onToast={store.toast}
                />
              )}

              {page === 'agent' && (
                <AgentView
                  onOpenDream={id => {
                    store.setActiveDreamId(id);
                    store.setPage('workbench');
                  }}
                  onOpenSettings={() => store.setSettingsOpen(true)}
                />
              )}

              {page === 'square' && (
                <SquareView
                  localDreams={vault.dreams}
                  posts={vault.squarePosts}
                  onLikePost={postId => void store.likePost(postId)}
                  onAddComment={(postId, text) => void store.addComment(postId, text)}
                />
              )}
            </Suspense>
          </MainStageErrorBoundary>
        </main>
      </div>

      <ZenCaptureOverlay
        open={store.zenOpen}
        onClose={() => store.setZenOpen(false)}
        onSave={(content, sensory, openWorkbench, audioPath) =>
          void store.saveZenDream(content, sensory, openWorkbench, audioPath)
        }
        onToast={store.toast}
      />

      <QuickDraftModal
        open={store.quickDraftState.open}
        presetDate={store.quickDraftState.presetDate}
        forceFuzzy={store.quickDraftState.forceFuzzy}
        existingDreams={vault.dreams}
        onClose={() => store.setQuickDraftState({ open: false })}
        onSave={input => void store.saveQuickDraft(input)}
        onToast={store.toast}
      />

      <ImportModal
        open={store.importOpen}
        watchDir={status?.watchDir ?? null}
        watching={Boolean(status?.watching)}
        onClose={() => store.setImportOpen(false)}
        onBatchPaste={raw => void store.batchPasteImport(raw)}
        onImportDraft={(content, label) => void store.importDraftText(content, label)}
        onImportNativeFiles={paths => void store.importNativeFiles(paths)}
        onSetWatchDir={dir => void store.setWatchDir(dir)}
        onScanInboxNow={() => void store.scanInboxNow()}
        onToast={store.toast}
      />

      <SearchModal
        open={store.searchOpen}
        dreams={vault.dreams}
        entities={vault.entities}
        onClose={() => store.setSearchOpen(false)}
        onSelectDream={id => {
          store.setActiveDreamId(id);
          store.setPage('workbench');
        }}
        onSelectEntity={id => {
          store.setAtlasFocusNode(`ent:${id}`);
          store.setPage('atlas');
        }}
      />

      <PublishModal
        dream={publishDream}
        rules={vault.desensitizeRules}
        onClose={() => store.setPublishDreamId(null)}
        onConfirm={dreamId => void store.confirmPublish(dreamId)}
      />

      <PosterModal
        dream={posterDream}
        rules={vault.desensitizeRules}
        onClose={() => store.setPosterDreamId(null)}
        onToast={store.toast}
      />

      <Suspense fallback={null}>
        {store.settingsOpen && (
          <SettingsModal
            open={store.settingsOpen}
            theme={vault.theme}
            celebrationEnabled={vault.celebrationEnabled ?? true}
            status={status}
            rules={vault.desensitizeRules}
            updateConfig={store.updateConfig}
            updateCheck={store.updateCheck}
            updateChecking={store.updateChecking}
            lucidPrefs={store.lucidPrefs}
            onClose={() => store.setSettingsOpen(false)}
            onChangeTheme={theme => void store.setTheme(theme)}
            onChangeCelebrationEnabled={enabled => void store.setCelebrationEnabled(enabled)}
            onBackupSnapshot={() => store.backupSnapshot()}
            onRefreshVault={() => store.refreshVault()}
            onSetPinLock={pin => void store.setPinLock(pin)}
            onSetWatchDir={dir => void store.setWatchDir(dir)}
            onScanInboxNow={() => void store.scanInboxNow()}
            onAddRule={(f, r) => void store.addDesensitizeRule(f, r)}
            onRemoveRule={id => void store.removeDesensitizeRule(id)}
            onResetDemo={() => void store.resetDemo()}
            onSaveUpdateConfig={(channel, autoCheck) =>
              void store.saveUpdateConfig(channel, autoCheck)
            }
            onCheckUpdate={channel => void store.checkForUpdates(false, channel)}
            onOpenUpdateModal={() => {
              store.setSettingsOpen(false);
              store.setUpdateModalOpen(true);
            }}
            onSaveLucidPrefs={prefs => store.saveLucidPrefs(prefs)}
            onToast={store.toast}
          />
        )}

        {store.updateModalOpen && (
          <UpdateModal
            open={store.updateModalOpen}
            config={store.updateConfig}
            checkResult={store.updateCheck}
            checking={store.updateChecking}
            downloading={store.updateDownloading}
            progress={store.updateProgress}
            staged={store.updateStaged}
            error={store.updateError}
            onClose={() => store.setUpdateModalOpen(false)}
            onRecheck={channel => void store.checkForUpdates(false, channel)}
            onStartDownload={() => void store.downloadLatestUpdate()}
            onCancelDownload={() => void store.cancelUpdateDownload()}
            onApplyAndRestart={() => void store.applyDownloadedUpdate()}
            onSkipVersion={() => void store.skipLatestUpdateVersion()}
          />
        )}

        {store.lanDropOpen && (
          <LanDropModal
            open={store.lanDropOpen}
            onClose={() => store.setLanDropOpen(false)}
            onRefreshVault={() => store.refreshVault()}
            onToast={store.toast}
          />
        )}

        {activeBibleSeries && (
          <StoryBibleModal
            open={Boolean(activeBibleSeries)}
            series={activeBibleSeries}
            dreams={vault.dreams}
            entities={vault.entities}
            onClose={() => store.setStoryBibleSeriesId(null)}
            onOpenDream={id => {
              store.setStoryBibleSeriesId(null);
              store.setActiveDreamId(id);
              store.setPage('workbench');
            }}
            onToast={store.toast}
          />
        )}
      </Suspense>

      <ExportModal
        mode={store.exportMode}
        dreams={vault.dreams}
        onClose={() => store.setExportMode(null)}
        onToast={store.toast}
      />

      <VaultLockOverlay open={locked} onUnlock={pin => store.unlockVault(pin)} />

      <StreakCelebration
        milestone={store.activeCelebrationMilestone}
        currentStreak={streak.currentStreak}
        longestStreak={streak.longestStreak}
        totalDreams={vault.dreams.length}
        onClose={() => store.dismissCelebration()}
        onToast={store.toast}
      />

      <div className="toast-wrap">
        {store.toasts.map(t => (
          <div key={t.id} className="toast">
            {t.msg}
          </div>
        ))}
      </div>
    </div>
  );
};
