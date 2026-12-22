// Reopening a stored Copilot chat in VS Code (FR-RES-001). vscode-free; the window logic is in resumeService.
// Verified 2026-12-22 on VS Code 1.130 (isolated profile, synthetic chat): `vscode.open` on
// `vscode-chat-session://local/<base64url(id)>` opens the stored chat with its title, then
// `workbench.action.chat.openInSidebar` moves it to the chat view. The chat is read from the storage folder of the
// CURRENT workspace, and an unknown id opens an empty chat without an error: both are checked before opening.
// Agent chats (Copilot CLI agent host) use `agent-host-copilotcli:/<vscodeId>`, the address VS Code itself stores in
// `agentSessions.model.cache` — opening it this way is NOT verified yet.
import * as path from 'node:path';
import type { SessionRow } from '../core/model';

export interface ChatAddress {
  scheme: string;
  authority: string;
  path: string;
  /** folder of the VS Code workspace storage that must be the current one, when the chat only loads there */
  storageDir?: string;
  /** chat of a window without a folder */
  emptyWindow?: boolean;
}

export type ChatLookup = { address: ChatAddress } | { problem: 'otherEditor' | 'unknownChat' };

/** @param userDir this editor's <User> folder. @param hostId VS Code's own id, for agent chats. */
export function chatAddress(row: Pick<SessionRow, 'source' | 'sourceFile'>, userDir: string, hostId?: string): ChatLookup {
  if (row.source === 'copilot-agent') {
    return hostId ? { address: { scheme: 'agent-host-copilotcli', authority: '', path: `/${hostId}` } } : { problem: 'unknownChat' };
  }
  const rel = path.relative(userDir, row.sourceFile).split(path.sep);
  // VS Code looks the chat up by file name
  const id = path.basename(row.sourceFile).replace(/\.jsonl?$/, '');
  const address = { scheme: 'vscode-chat-session', authority: 'local', path: '/' + Buffer.from(id).toString('base64url') };
  if (rel[0] === 'workspaceStorage' && rel[2] === 'chatSessions' && rel.length === 4) return { address: { ...address, storageDir: path.join(userDir, rel[0], rel[1]!) } };
  if (rel[0] === 'globalStorage' && rel[1] === 'emptyWindowChatSessions' && rel.length === 3) return { address: { ...address, emptyWindow: true } };
  return { problem: 'otherEditor' };
}
