// Adapter framework — sez. 6. Adapters are vscode-free so they can be unit-tested on fixtures.
import * as fs from 'node:fs';
import * as path from 'node:path';
import type { AgentLogEvent, NormalizedSession, SourceId } from '../core/model';

export interface DiscoveredFile {
  path: string;
  mtimeMs: number;
  size: number;
  sourceKey: string;
}

export interface ParseWarning {
  file: string;
  line?: number;
  message: string;
}

export interface ParseResult {
  sessions: NormalizedSession[];
  logEvents: AgentLogEvent[];
  warnings: ParseWarning[];
}

export interface AdapterOptions {
  /** user override of the default root (FR-SRC-004) */
  pathOverride?: string;
  maxLineLengthChars: number;
}

export interface WatchSpec {
  base: string;
  pattern: string;
}

export interface SourceAdapter {
  readonly id: SourceId;
  readonly displayName: string;
  /** bump when parsing changes so files are re-parsed (TR-ADP-004) */
  readonly version: string;
  /** root directories that exist on this machine */
  roots(opts: AdapterOptions): string[];
  /** every folder that is looked at, existing or not (diagnostics) — defaults to roots() */
  candidates?(opts: AdapterOptions): string[];
  discover(opts: AdapterOptions, signal?: AbortSignal): AsyncIterable<DiscoveredFile>;
  parse(file: DiscoveredFile, opts: AdapterOptions, signal?: AbortSignal): Promise<ParseResult>;
  watchSpecs(opts: AdapterOptions): WatchSpec[];
  /** archive copies keep only the JSONL lines this returns true for (drop noise the parser ignores anyway) */
  archiveKeep?(line: string): boolean;
}

export function statFile(p: string, sourceKey = p): DiscoveredFile | undefined {
  try {
    const st = fs.statSync(p);
    if (!st.isFile()) return undefined;
    return { path: p, mtimeMs: Math.floor(st.mtimeMs), size: st.size, sourceKey };
  } catch {
    return undefined;
  }
}

/** Existing directories, once each (a symlinked alias such as ~/.config/claude → ~/.claude is not scanned twice). */
export function existingDirs(dirs: string[]): string[] {
  const seen = new Set<string>();
  return dirs.filter((d) => {
    try {
      if (!fs.statSync(d).isDirectory()) return false;
      const real = fs.realpathSync(d);
      if (seen.has(real)) return false;
      seen.add(real);
      return true;
    } catch {
      return false;
    }
  });
}

/** Recursive async walk yielding files matching a predicate (bounded depth). */
export async function* walk(dir: string, match: (name: string, full: string) => boolean, depth = 6, signal?: AbortSignal): AsyncIterable<string> {
  if (depth < 0 || signal?.aborted) return;
  let entries: fs.Dirent[];
  try {
    entries = await fs.promises.readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) yield* walk(full, match, depth - 1, signal);
    else if (e.isFile() && match(e.name, full)) yield full;
  }
}

/** Read a JSONL file tolerating bad lines (TR-ADP-003). */
export async function readJsonl(
  file: string,
  maxLine: number,
  onWarning: (w: ParseWarning) => void,
): Promise<unknown[]> {
  const text = await fs.promises.readFile(file, 'utf8');
  const out: unknown[] = [];
  let lineNo = 0;
  let start = 0;
  while (start <= text.length) {
    let end = text.indexOf('\n', start);
    if (end === -1) end = text.length;
    lineNo++;
    const line = text.slice(start, end).trim();
    start = end + 1;
    if (!line) {
      if (end === text.length) break;
      continue;
    }
    if (line.length > maxLine) {
      onWarning({ file, line: lineNo, message: `line longer than ${maxLine} chars replaced by placeholder` });
      out.push({ __placeholder: true });
      continue;
    }
    try {
      out.push(JSON.parse(line));
    } catch (e) {
      onWarning({ file, line: lineNo, message: `malformed JSON: ${(e as Error).message}` });
    }
    if (lineNo % 2000 === 0) await new Promise((r) => setImmediate(r));
  }
  return out;
}
