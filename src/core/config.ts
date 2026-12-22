// Typed access to settings (sez. 11). Prefix `chattrail.`.
import * as vscode from 'vscode';
import type { PackProfile } from '../resume/contextPack';
import type { Recipe } from '../resume/recipes';
import type { LogLevel } from './logger';

export type Strategy = 'native' | 'cli' | 'newChatWithContext' | 'clipboard';

const c = () => vscode.workspace.getConfiguration('chattrail');

export const config = {
  get enabled(): boolean { return c().get('enabled', true); },
  get scope(): 'workspace' | 'all' { return c().get('scope', 'workspace'); },
  /** '' = ask on first use, 'none' = no AI, or '<vendor>/<id>' */
  get llmModel(): string { return c().get('llm.model', ''); },
  sourceEnabled(id: string): boolean { return c().get(`sources.${id}.enabled`, true); },
  sourcePath(id: string): string { return c().get(`sources.${id}.path`, ''); },
  get maxLineLengthChars(): number { return c().get('maxLineLengthChars', 1_000_000); },
  get maxSessions(): number { return c().get('maxSessions', 0); },
  get sessionTooltip(): 'compact' | 'full' | 'off' { return c().get('sessions.tooltip', 'compact'); },
  get oldestSessionDate(): string { return c().get('oldestSessionDate', ''); },
  get sessionRetentionDays(): number { return c().get('sessionRetentionDays', 0); },
  get pageSize(): number { return c().get('sessions.pageSize', 200); },
  get doubleClickAction(): 'reader' | 'resume' { return c().get('sessions.doubleClickAction', 'reader'); },
  get allowMultipleFolders(): boolean { return c().get('folders.allowMultiple', false); },
  get activeSessionWindowMinutes(): number { return c().get('activeSessionWindowMinutes', 120); },
  get workItemPattern(): string { return c().get('workItemPattern', ''); },
  get strategyOrder(): Strategy[] { return c().get('resume.strategyOrder', ['native', 'cli', 'newChatWithContext', 'clipboard']); },
  /** resume targets never offered, e.g. a CLI the company blocks */
  get disabledTargets(): string[] { return c().get('resume.disabledTargets', []); },
  get copilotOpenIn(): 'sidebar' | 'editor' { return c().get('resume.copilotOpenIn', 'sidebar'); },
  get unfinishedMaxAgeDays(): number { return c().get('unfinished.maxAgeDays', 30); },
  get similarNotify(): boolean { return c().get('similar.notify', false); },
  /** per million tokens, by model name (or part of it) */
  get pricing(): Record<string, { input?: number; output?: number }> { return c().get('costs.prices', {}); },
  get currency(): string { return c().get('costs.currency', '$'); },
  get autoSend(): boolean { return c().get('resume.autoSend', false); },
  get previewPack(): 'always' | 'cross-tool' | 'never' { return c().get('resume.previewPack', 'cross-tool'); },
  get packProfile(): PackProfile { return c().get('resume.packProfile', 'balanced'); },
  get packLocation(): 'storage' | 'workspace' | 'temp' { return c().get('resume.packLocation', 'storage'); },
  get attachFiles(): boolean { return c().get('resume.attachFiles', true); },
  get inheritMetadata(): boolean { return c().get('resume.inheritMetadata', true); },
  get recipes(): Record<string, Partial<Recipe>> { return c().get('resume.recipes', {}); },
  get cliPaths(): Record<string, string> { return c().get('resume.cliPaths', {}); },
  get redactionPatterns(): { name: string; re: string }[] { return c().get('redaction.patterns', []); },
  get archiveEnabled(): boolean { return c().get('archive.enabled', true); },
  get archiveMaxAgeDays(): number { return c().get('archive.maxAgeDays', 0); },
  get archiveMaxSizeMB(): number { return c().get('archive.maxSizeMB', 0); },
  get codeLens(): boolean { return c().get('codeLens.enabled', true); },
  get logLevel(): LogLevel { return c().get('logLevel', 'INFO'); },
  get sharedDataDir(): string { return c().get('sharedDataDir', ''); },
};
