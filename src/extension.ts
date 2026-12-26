// ChatTrail entry point. Activation must stay < 300 ms (TR-ARC-005): heavy work is deferred.
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import type { SourceAdapter } from './adapters/adapter';
import { AdapterRegistry } from './adapters/registry';
import { config } from './core/config';
import { userDataRoots } from './core/paths';
import { Logger } from './core/logger';
import { debounce } from './core/util';
import { Indexer } from './indexer/indexer';
import { ResumeService } from './resume/resumeService';
import { MetadataService } from './services/metadataService';
import { SearchService } from './services/searchService';
import { SessionStore } from './services/sessionStore';
import { migrate } from './storage/migrations';
import { LeaderLock } from './storage/leaderLock';
import { Repository } from './storage/repository';
import { openDatabase, type SqlDriver } from './storage/sqlDriver';
import { activeSession, registerCommands } from './ui/commands';
import { ReaderPanel } from './ui/readerPanel';
import { SearchPanel } from './ui/searchPanel';
import { sourceLabel } from './core/model';
import { SessionsTree } from './ui/sessionsTree';
import { languageChanged, t } from './ui/l10n';

const log = new Logger('main');
let db: SqlDriver | undefined;
let lock: LeaderLock | undefined;
let metaRef: MetadataService | undefined;

export interface ChatTrailApi {
  apiVersion: 1;
  registerAdapter(a: SourceAdapter): vscode.Disposable;
  getSession(id: string): unknown;
  search(query: string): unknown;
  onDidIndexSession: vscode.Event<string>;
}

export async function activate(ctx: vscode.ExtensionContext): Promise<ChatTrailApi> {
  const t0 = Date.now();
  const output = vscode.window.createOutputChannel('ChatTrail');
  Logger.sink = output;
  Logger.level = config.logLevel;
  ctx.subscriptions.push(output);

  const dataDir = config.sharedDataDir || ctx.globalStorageUri.fsPath; // TR-DB-010
  fs.mkdirSync(dataDir, { recursive: true });
  db = await openDatabase(path.join(dataDir, 'cache.db'), { wasmDir: path.join(ctx.extensionPath, 'dist') });
  if (migrate(db) === 'newer') {
    void vscode.window.showWarningMessage(t('The ChatTrail database was created by a newer version. Update the extension.'));
  }
  if (!db.hasFts5) log.warn('FTS5 unavailable: search degraded');
  const repo = new Repository(db);
  const store = new SessionStore(repo);
  // the "no sessions yet" welcome must not appear when a search/filter merely has no matches
  store.on('changed', () => void vscode.commands.executeCommand('setContext', 'chattrail.hasSessions', store.all().length > 0));
  const meta = new MetadataService(repo, dataDir, (id) => store.title(id));
  metaRef = meta;
  meta.load();
  store.reload(); // NFR-PERF-001: view populated from cache immediately

  const registry = new AdapterRegistry();
  const indexer = new Indexer(repo, registry, () => ({
    enabled: (id) => config.enabled && config.sourceEnabled(id),
    options: (id) => ({ pathOverride: config.sourcePath(id) || undefined, maxLineLengthChars: config.maxLineLengthChars }),
    archiveEnabled: config.archiveEnabled,
    chatTitleDirs: chatTitleDirs(ctx),
  }), path.join(dataDir, 'archive'));
  const search = new SearchService(repo, meta, () => store.all());
  const resume = new ResumeService(ctx, repo, meta, indexer);
  const tree = new SessionsTree(ctx, store, meta, search, resume);
  const view = vscode.window.createTreeView('chattrail.sessions', { treeDataProvider: tree, dragAndDropController: tree, canSelectMany: true, showCollapseAll: true });
  tree.view = view;
  ctx.subscriptions.push(view);
  const searchPanel = new SearchPanel(ctx, tree, () => store.all().map((r) => r.source));
  ctx.subscriptions.push(vscode.window.registerWebviewViewProvider(SearchPanel.viewType, searchPanel, { webviewOptions: { retainContextWhenHidden: true } }));
  searchPanel.applyInitial();
  void vscode.commands.executeCommand('setContext', 'chattrail.filtered', !!tree.query);

  // live refresh
  const reloadStore = debounce(() => {
    store.reload();
    tree.refreshData();
  }, 300);
  // never fail silently: tell the user when some session files could not be read (once per distinct count)
  let lastFailureCount = 0;
  indexer.on('failures', (failed: { adapter: string; errors: number; lastError?: string }[]) => {
    const n = failed.reduce((x, f) => x + f.errors, 0);
    if (n === lastFailureCount) return;
    lastFailureCount = n;
    const tools = failed.map((f) => sourceLabel(f.adapter)).join(', ');
    const details = t('Show details');
    void vscode.window.showWarningMessage(t('ChatTrail could not read {0} session files ({1}). The other sessions are indexed normally.', n, tools), details).then((pick) => {
      if (pick === details) output.show(true);
    });
  });
  indexer.on('sessionIndexed', (id: string) => {
    reloadStore();
    ReaderPanel.refreshAll([id]);
  });
  indexer.on('sessionRemoved', reloadStore);
  indexer.on('progress', (p: { done: number; total: number }) => {
    tree.indexingMessage = p.done < p.total ? t('Indexing {0}/{1}…', p.done, p.total) : undefined; // TR-IDX-001
    view.message = tree.indexingMessage ?? tree.scopeMessage;
  });
  meta.on('changed', (ids: string[]) => {
    tree.refreshData();
    ReaderPanel.refreshAll(ids.length ? ids : undefined);
    updateStatusBar();
  });
  ctx.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (!e.affectsConfiguration('chattrail')) return;
      Logger.level = config.logLevel;
      tree.refresh(true);
      if (e.affectsConfiguration('chattrail.language') && languageChanged()) {
        const reload = t('Reload window');
        void vscode.window.showInformationMessage(t('The language of ChatTrail changed. Reload the window to apply it.'), reload).then((a) => a === reload && vscode.commands.executeCommand('workbench.action.reloadWindow'));
      }
      if (e.affectsConfiguration('chattrail.sources') || e.affectsConfiguration('chattrail.enabled')) void reindex();
    }),
    vscode.workspace.onDidChangeWorkspaceFolders(() => tree.refresh(true)),
  );

  // multi-window: one indexer leader, others follow DB changes (TR-DB-011)
  lock = new LeaderLock(path.join(dataDir, 'indexer.lock'), String(ctx.extension.packageJSON.version ?? '0'));
  const reindex = async () => {
    if (!lock!.leader && !lock!.tryAcquire()) {
      store.reload();
      tree.refreshData();
      return;
    }
    if (lock!.preemptedOlder) {
      const old = lock!.preemptedOlder;
      lock!.preemptedOlder = undefined;
      log.warn('took over indexing from a window running an older version', { old });
      void vscode.window.showInformationMessage(
        t('ChatTrail was updated, but another VS Code window still runs version {0}. Reload the other windows (Developer: Reload Window) to finish the update.', old),
      );
    }
    await indexer.runFull();
    store.reload();
    tree.refreshData();
  };
  // Every window (leader included) reloads when ANOTHER window/IDE wrote to the shared DB:
  // PRAGMA data_version only changes for commits made by other connections.
  const dataVersion = () => Number(db?.prepare('PRAGMA data_version').get()?.data_version ?? 0);
  let lastDataVersion = dataVersion(); // baseline now, or edits made before the first tick are missed
  const syncTimer = setInterval(() => {
    const v = dataVersion();
    if (v !== lastDataVersion) {
      meta.reloadFromDb();
      store.reload();
      tree.refreshData();
      ReaderPanel.refreshAll();
      void resume.runPending(); // a resume left for this window by another one
    }
    lastDataVersion = v;
    if (lock && !lock.leader && lock.tryAcquire()) void reindex(); // leader went away
  }, 2000);
  ctx.subscriptions.push({ dispose: () => clearInterval(syncTimer) });

  // watchers (TR-ADP-009: 750 ms debounce, coalesced per file)
  const pending = new Map<string, NodeJS.Timeout>();
  const onFs = (adapterId: string) => (uri: vscode.Uri) => {
    if (!lock?.leader) return;
    const k = uri.fsPath;
    clearTimeout(pending.get(k));
    pending.set(k, setTimeout(() => {
      pending.delete(k);
      void indexer.reindexPath(adapterId, k);
    }, 750));
  };
  const setupWatchers = () => {
    for (const a of registry.all()) {
      if (!config.sourceEnabled(a.id)) continue;
      for (const w of a.watchSpecs({ pathOverride: config.sourcePath(a.id) || undefined, maxLineLengthChars: config.maxLineLengthChars })) {
        const fw = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.file(w.base), w.pattern));
        fw.onDidCreate(onFs(a.id));
        fw.onDidChange(onFs(a.id));
        fw.onDidDelete(onFs(a.id));
        ctx.subscriptions.push(fw);
      }
    }
  };

  const deps = { ctx, repo, store, meta, search, resume, indexer, tree, view, searchPanel, dataDir, output, reindex };
  registerCommands(deps);

  // status bar: tag active session (FR-SES-053)
  const sb = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 50);
  sb.command = 'chattrail.tagActiveSession';
  ctx.subscriptions.push(sb);
  const updateStatusBar = () => {
    const id = activeSession({ store });
    if (!id) return sb.hide();
    const m = meta.get(id);
    sb.text = `$(tag) ${m.tags.length ? m.tags.map((x) => '#' + x).slice(0, 2).join(' ') : t('Tag session')}`;
    sb.tooltip = t('Tag the active AI session: {0}', m.customTitle ?? store.title(id));
    sb.show();
  };
  store.on('changed', updateStatusBar);
  updateStatusBar();

  log.info('activated', { ms: Date.now() - t0, driver: db.name, sessions: store.all().length });

  // background work after activation
  setTimeout(() => {
    setupWatchers();
    void resume.runPending();
    void reindex().then(() => {
      indexer.pruneArchive(config.archiveMaxAgeDays, config.archiveMaxSizeMB);
      resume.cleanupPacks();
      void resume.runPending();
    });
  }, 50);

  const onIndexed = new vscode.EventEmitter<string>();
  indexer.on('sessionIndexed', (id: string) => onIndexed.fire(id));
  return {
    apiVersion: 1,
    registerAdapter: (a) => {
      const d = registry.register(a);
      void reindex();
      return new vscode.Disposable(() => d.dispose());
    },
    getSession: (id) => repo.getSession(id),
    search: (q) => search.search(q),
    onDidIndexSession: onIndexed.event,
    // internals for the integration suite only (never part of the public API contract)
    ...(process.env.CHATTRAIL_TEST === '1' ? { _test: { tree, view, meta, store, repo, indexer, searchPanel, resume, storageDir: ctx.storageUri && path.dirname(ctx.storageUri.fsPath) } } : {}),
  } as ChatTrailApi;
}

export function deactivate(): void {
  try {
    metaRef?.flush();
  } catch {
    /* */
  }
  lock?.release();
  db?.close();
}

/** VS Code <User> folders whose state databases hold chat titles: this window's own (also portable mode or
 *  --user-data-dir) plus the default ones of every VS Code flavor. Tests only look at their isolated profile. */
function chatTitleDirs(ctx: vscode.ExtensionContext): string[] {
  const own = path.dirname(path.dirname(ctx.globalStorageUri.fsPath));
  const all = process.env.CHATTRAIL_TEST ? [own] : [own, ...userDataRoots().map((r) => r.dir)];
  return [...new Set(all.map((d) => path.resolve(d)))].filter((d) => fs.existsSync(d));
}
