// Markdown export — FR-EXP-001 (single, excerpt, folder). HTML/Obsidian/Notion: Fase 9.
import { type NormalizedSession, type SessionMetadata, sourceLabel } from '../core/model';
import type { MetadataService } from './metadataService';

export interface ExportOptions {
  turns?: number[];
  includeThinking?: boolean;
  includeTools?: boolean;
}

export function exportMarkdown(s: NormalizedSession, m: SessionMetadata, meta: Pick<MetadataService, 'folderPath'>, o: ExportOptions): string {
  const removed = new Set(m.removedTurns);
  const sel = o.turns ? new Set(o.turns) : undefined;
  const out: string[] = [];
  out.push(`# ${m.customTitle ?? s.title}`);
  const facts = [
    `**Source:** ${sourceLabel(s.source)}`,
    s.models.length ? `**Model:** ${s.models.join(', ')}` : '',
    `**Date:** ${s.createdAt} → ${s.updatedAt}`,
    s.workspace ? `**Workspace:** ${s.workspace.path}` : '',
    s.git?.branch ? `**Branch:** ${s.git.branch}` : '',
    m.tags.length ? `**Tags:** ${m.tags.map((x) => '#' + x).join(' ')}` : '',
    m.folderIds.length ? `**Folders:** ${m.folderIds.map((f) => meta.folderPath(f)).join(', ')}` : '',
    `**Session:** \`${s.id}\``,
  ].filter(Boolean);
  out.push(facts.join('  \n'));
  if (m.description) out.push(`> ${m.description.replace(/\n/g, '\n> ')}`);
  for (const t of s.turns) {
    if (removed.has(t.index) || (sel && !sel.has(t.index))) continue;
    out.push(t.role === 'user' ? `## ${t.label} · You` : `### ${t.label} · ${sourceLabel(s.source)}`);
    for (const p of t.parts) {
      switch (p.kind) {
        case 'text': out.push(p.text.trim()); break;
        case 'code': out.push('```' + (p.language ?? '') + '\n' + p.code.trimEnd() + '\n```'); break;
        case 'thinking': if (o.includeThinking) out.push(`<details><summary>Thinking</summary>\n\n${p.text}\n\n</details>`); break;
        case 'command': if (o.includeTools !== false) out.push('```sh\n$ ' + p.command + (p.exitCode !== undefined ? `\n# exit ${p.exitCode}` : '') + '\n```'); break;
        case 'fileEdit': if (o.includeTools !== false) out.push(`_✎ ${p.op} \`${p.path}\`_`); break;
        case 'toolCall': if (o.includeTools) out.push(`_⚙ ${p.tool}${p.target ? ' ' + p.target : ''}_`); break;
        case 'error': out.push(`> **Error:** ${p.message}`); break;
        case 'attachment': out.push(`_📎 ${p.name}_`); break;
      }
    }
    for (const a of m.annotations.filter((x) => x.turnIndex === t.index)) out.push(`> 📝 ${a.text}`);
  }
  return out.join('\n\n') + '\n';
}
