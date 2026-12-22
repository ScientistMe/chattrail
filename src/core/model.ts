// Normalized data model — sez. 7 dei requisiti.

export type SourceId =
  | 'copilot' | 'copilot-agent' | 'claude' | 'codex' | 'cline' | 'roo' | 'kilo'
  | 'cursor' | 'windsurf' | 'aider' | 'continue' | 'amazonq' | 'gemini-ca'
  | 'gemini-cli' | 'antigravity' | 'zed' | 'tabnine' | 'import'
  | `ext:${string}`;

export type TurnPart =
  | { kind: 'text'; text: string }
  | { kind: 'code'; language?: string; code: string; filePath?: string }
  | { kind: 'thinking'; text: string }
  | { kind: 'toolCall'; tool: string; target?: string; input?: unknown; output?: string; success?: boolean }
  | { kind: 'command'; command: string; cwd?: string; shell?: string; exitCode?: number; outputSummary?: string }
  | { kind: 'fileEdit'; path: string; op: 'create' | 'edit' | 'delete' | 'move' | 'rename'; diff?: string; newPath?: string }
  | { kind: 'attachment'; name: string; mime?: string; path?: string }
  | { kind: 'error'; message: string; stack?: string };

export type Role = 'user' | 'assistant' | 'system' | 'tool';

export interface Turn {
  index: number;
  label: string; // P3 | R3
  role: Role;
  timestamp?: string;
  model?: string;
  parts: TurnPart[];
  sourceTurnId?: string;
  isSidechain?: boolean;
}

export interface SessionFlags {
  isCompacted: boolean;
  isInterrupted: boolean;
  isArchivedOnly: boolean;
  hasWarnings: boolean;
  promptsOnly: boolean;
}

export interface NormalizedSession {
  id: string; // `${source}:${sourceSessionId}`
  source: SourceId;
  sourceSessionId: string;
  sourceFile: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  workspace?: { path: string; name: string };
  git?: { branch?: string; commit?: string; remote?: string };
  models: string[];
  turns: Turn[];
  stats: {
    promptCount: number;
    responseCount: number;
    tokensIn?: number;
    tokensOut?: number;
    tokensEstimated: boolean;
    fileSizeBytes: number;
    durationMs?: number;
  };
  flags: SessionFlags;
  summary?: string; // summary from tool (e.g. compaction)
  parent?: { sessionId: string; fromTurn?: string };
  /** ids the host app uses for this chat, seen in what it sent to the agent, with counts (VS Code title lookup) */
  hostRefs?: Record<string, number>;
}

/** Lightweight row (no turns) used by tree / lists. */
export type SessionRow = Omit<NormalizedSession, 'turns'> & {
  /** opening of the first prompt (one line, ≤ 300 chars), shown next to the title */
  firstPrompt?: string;
};

export interface AgentLogEvent {
  id: string;
  sessionId: string;
  turnIndex: number;
  timestamp?: string;
  kind: 'command' | 'fileOp' | 'diff' | 'toolCall' | 'error' | 'planStep';
  derived: boolean;
  payload: Record<string, unknown>;
}

export type SessionStatus = 'open' | 'resolved' | 'revisit';

export interface ResumeRecord {
  at: string;
  targetId: string;
  strategy: string;
  ok: boolean;
  message?: string;
}

export interface SessionMetadata {
  sessionId: string;
  customTitle?: string;
  description?: string;
  tags: string[];
  folderIds: string[];
  pinned: boolean;
  pinOrder?: number;
  favorite: boolean;
  status: SessionStatus;
  color?: string;
  hidden: boolean;
  bookmarks: { turnIndex: number; note?: string; createdAt: string }[];
  annotations: { id: string; turnIndex: number; text: string; createdAt: string; updatedAt: string }[];
  links: { sessionId: string; note?: string }[];
  removedTurns: number[];
  manualOrder?: number;
  lastResumedAt?: string;
  resumeHistory: ResumeRecord[];
  parent?: { sessionId: string; fromTurn?: string };
  /** compact summary made by ChatTrail (never written to the tool's files) */
  compact?: CompactSummary;
  updatedAt: string;
}

export interface CompactSummary {
  markdown: string;
  mode: 'llm' | 'heuristic';
  model?: string;
  createdAt: string;
  /** session.updatedAt when the summary was made: a newer session means the summary is outdated */
  sourceUpdatedAt: string;
  turns: number;
  tokens: number;
  /** model calls made */
  calls?: number;
  redactions?: number;
}

/** A reusable prompt saved by the user. `{{name}}` placeholders are asked for when it is used. */
export interface SavedPrompt {
  id: string;
  title: string;
  text: string;
  tags: string[];
  favorite: boolean;
  uses: number;
  lastUsedAt?: string;
  /** session it was saved from */
  sessionId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface SmartFolderQuery {
  query: string; // quick-filter syntax
}

export interface Folder {
  id: string;
  name: string;
  parentId?: string;
  color?: string;
  icon?: string;
  order: number;
  createdAt: string;
  kind: 'user' | 'auto';
  smart?: SmartFolderQuery;
}

export function emptyMetadata(sessionId: string): SessionMetadata {
  return {
    sessionId,
    tags: [],
    folderIds: [],
    pinned: false,
    favorite: false,
    status: 'open',
    hidden: false,
    bookmarks: [],
    annotations: [],
    links: [],
    removedTurns: [],
    resumeHistory: [],
    updatedAt: new Date(0).toISOString(),
  };
}

export const SOURCE_LABELS: Record<string, string> = {
  claude: 'Claude Code',
  codex: 'Codex',
  copilot: 'Copilot Chat',
  'copilot-agent': 'Copilot CLI',
  cline: 'Cline',
  roo: 'Roo Code',
  kilo: 'Kilo Code',
  continue: 'Continue',
  cursor: 'Cursor',
  windsurf: 'Windsurf',
  aider: 'Aider',
  import: 'Import',
};

export function sourceLabel(id: string): string {
  return SOURCE_LABELS[id] ?? id;
}
