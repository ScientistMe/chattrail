// Reader webview frontend (browser bundle). No remote resources; all HTML sanitized with DOMPurify.
import DOMPurify from 'dompurify';
import MarkdownIt from 'markdown-it';

/* eslint-disable @typescript-eslint/no-explicit-any */
declare const acquireVsCodeApi: () => { postMessage(m: unknown): void; getState(): any; setState(s: any): void };
declare global {
  interface Window {
    __L10N__: Record<string, string>;
  }
}

const vscode = acquireVsCodeApi();
const L: any = window.__L10N__; // localized strings injected by the host
const md = new MarkdownIt({ html: false, linkify: true, breaks: false });
const post = (m: unknown) => vscode.postMessage(m);
const fmt = (s: string, ...a: (string | number)[]) => s.replace(/\{(\d+)\}/g, (_, i) => String(a[Number(i)] ?? ''));

interface Part { kind: string; [k: string]: any }
interface Turn { index: number; label: string; role: string; timestamp?: string; model?: string; parts: Part[] }

const state = {
  header: {} as any,
  meta: {} as any,
  folders: [] as string[],
  links: [] as any[],
  children: [] as any[],
  parent: undefined as any,
  total: 0,
  turns: new Map<number, Turn>(),
  showHidden: false,
  selecting: false,
  selected: new Set<number>(),
  find: { q: '', word: false, regex: false, hits: [] as HTMLElement[], pos: -1 },
};

const app = document.getElementById('app')!;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, any> = {}, ...children: (Node | string | undefined | false)[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'class') e.className = v;
    else e.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of children) if (c !== undefined && c !== false) e.append(c);
  return e;
}

function safeHtml(markdown: string): string {
  return DOMPurify.sanitize(md.render(markdown), { ALLOWED_URI_REGEXP: /^(?:https?|mailto):/i });
}

function button(label: string, onClick: () => void, cls = 'btn', title?: string): HTMLButtonElement {
  return el('button', { class: cls, onclick: (e: Event) => { e.stopPropagation(); onClick(); }, title: title ?? label, 'aria-label': title ?? label }, label);
}

// ---------- header ----------
function renderHeader(): HTMLElement {
  const h = state.header;
  const m = state.meta;
  const title = el('h1', { class: 'title', tabindex: 0, title: L.editDescription, role: 'heading' }, h.title);
  title.addEventListener('dblclick', () => editInline(title, h.title, (v) => post({ type: 'setTitle', title: v })));
  title.addEventListener('keydown', (e) => { if ((e as KeyboardEvent).key === 'F2') editInline(title, h.title, (v) => post({ type: 'setTitle', title: v })); });

  const statusChips = el('div', { class: 'chips', role: 'group', 'aria-label': L.status },
    ...(['open', 'resolved', 'revisit'] as const).map((s) => {
      const b = button(L[s] ?? s, () => post({ type: 'setStatus', status: s }), `chip ${m.status === s ? 'on' : ''}`);
      b.setAttribute('aria-pressed', String(m.status === s));
      return b;
    }));
  const tags = el('div', { class: 'chips' },
    ...m.tags.map((tg: string) => el('span', { class: 'chip tag' }, `#${tg}`, button('×', () => post({ type: 'removeTag', tag: tg }), 'x', `remove ${tg}`))),
    button('+ ' + L.addTag, () => post({ type: 'addTag' }), 'chip add'));
  const facts = [
    h.source, h.workspace, h.branch && `⎇ ${h.branch}`, `${h.created} → ${h.updated}`, h.models?.join(', '),
    `${h.messages} ${L.messages}`, h.tokens && `${h.tokens} ${L.tokens}`, h.size,
  ].filter(Boolean).join(' · ');
  const desc = el('div', { class: 'desc' });
  const renderDesc = () => {
    desc.replaceChildren();
    if (m.description) {
      const d = el('div', { class: 'md' });
      d.innerHTML = safeHtml(m.description);
      desc.append(d);
    }
    desc.append(button((m.description ? '✎ ' : '+ ') + L.editDescription, () => {
      const ta = el('textarea', { rows: 5, 'aria-label': L.description }) as HTMLTextAreaElement;
      ta.value = m.description ?? '';
      desc.replaceChildren(ta, button(L.save, () => post({ type: 'setDescription', text: ta.value })), button(L.cancel, renderDesc));
      ta.focus();
    }, 'link'));
  };
  renderDesc();

  const resumeBar = el('div', { class: 'resume-bar' },
    button('▶ ' + (L.resume) + (h.resumeLabel ? ` — ${h.resumeLabel}` : ''), () => post({ type: 'resume' }), 'btn primary'),
    button(L.resumeWith, () => post({ type: 'resumeWith' })),
    button('☑ ' + L.select, () => { state.selecting = !state.selecting; state.selected.clear(); render(); }),
    button('📁 ' + L.folder, () => post({ type: 'moveToFolder' })),
    button('🔗 ' + L.link, () => post({ type: 'link' })),
    button('📂 ' + L.revealFile, () => post({ type: 'revealFile' }), 'btn'),
    m.compact ? undefined : button('✨ ' + L.compact, () => post({ type: 'compact' }), 'btn', L.compactTip));

  const header = el('header', { class: 'header' },
    el('div', { class: 'badge' }, h.source),
    title,
    el('div', { class: 'facts' }, facts),
    state.folders.length ? el('div', { class: 'facts' }, '📁 ' + state.folders.join(', ')) : undefined,
    statusChips, tags, desc,
    renderCompact(),
    h.summary ? el('details', { class: 'summary' }, el('summary', {}, 'Summary'), el('div', {}, h.summary)) : undefined,
    resumeBar);
  if (h.flags?.isArchivedOnly) header.append(el('div', { class: 'banner' }, '🗄 ' + L.archivedBanner));
  if (h.flags?.promptsOnly) header.append(el('div', { class: 'banner' }, '⚠ ' + L.promptsOnlyBanner));
  if (h.flags?.isCompacted) header.append(el('div', { class: 'banner info' }, 'ℹ ' + L.compacted));
  const hiddenN = m.removedTurns?.length ?? 0;
  if (hiddenN) header.append(el('div', { class: 'banner info' }, fmt(L.hidden, hiddenN) + ' — ', button(L.showOriginal, () => { state.showHidden = !state.showHidden; render(); }, 'link')));
  header.append(renderRelations(), renderBookmarks(), renderEntities());
  return header;
}

function renderCompact(): HTMLElement | undefined {
  const c = state.meta.compact;
  if (!c) return undefined;
  const h = state.header;
  const outdated = c.sourceUpdatedAt < h.updatedAt;
  const when = new Date(c.createdAt).toLocaleString(document.documentElement.lang || undefined);
  const head = el('summary', {}, '✨ ' + L.compactSummary,
    el('span', { class: 'muted' }, ` · ${c.mode === 'llm' ? fmt(L.byModel, c.model ?? 'AI') : L.localSummary} · ${when}`),
    outdated ? el('span', { class: 'warn' }, ` · ⚠ ${L.outdated}`) : undefined);
  const body = el('div', { class: 'md' });
  body.innerHTML = safeHtml(c.markdown);
  const bar = el('div', { class: 'resume-bar' },
    button('▶ ' + L.continueFromSummary, () => post({ type: 'continueFromSummary' }), 'btn primary'),
    button('⇪ ' + L.share, () => post({ type: 'shareSummary' })),
    button('✨ ' + L.compactAgain, () => post({ type: 'compact' })));
  const box = el('details', { class: 'compact', open: '' }, head, body, bar);
  return box;
}

function editInline(target: HTMLElement, value: string, save: (v: string) => void): void {
  const inp = el('input', { value, class: 'inline', 'aria-label': 'title' }) as HTMLInputElement;
  target.replaceChildren(inp);
  inp.focus();
  inp.select();
  inp.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') save(inp.value);
    if (e.key === 'Escape') render();
  });
  inp.addEventListener('blur', () => save(inp.value));
}

function renderRelations(): HTMLElement {
  const box = el('div', { class: 'relations' });
  const link = (s: any, suffix = '') => button(`${s.title}${suffix}`, () => post({ type: 'openSession', id: s.id }), 'link');
  if (state.parent) box.append(el('div', {}, `${L.parent}: `, link(state.parent, state.parent.fromTurn ? ` (${state.parent.fromTurn})` : '')));
  if (state.links.length) box.append(el('div', {}, `${L.linked}: `, ...state.links.map((l) => link(l))));
  if (state.children.length) box.append(el('div', {}, `${L.derived}: `, ...state.children.map((c) => link(c, c.fromTurn ? ` (${c.fromTurn})` : ''))));
  return box;
}

function renderBookmarks(): HTMLElement {
  const bms = state.meta.bookmarks ?? [];
  if (!bms.length) return el('div');
  return el('div', { class: 'bookmarks' }, `★ ${L.bookmarks}: `,
    ...bms.map((b: any) => button(`${labelOf(b.turnIndex)}${b.note ? ' — ' + b.note : ''}`, () => focusTurn(b.turnIndex), 'link')));
}

function labelOf(i: number): string {
  return state.turns.get(i)?.label ?? `#${i}`;
}

// FR-RDR-010: entity dropdowns (regex-extracted from loaded turns)
function renderEntities(): HTMLElement {
  const ents: Record<string, Map<string, number>> = { [L.files]: new Map(), [L.commands]: new Map(), [L.errors]: new Map(), [L.urls]: new Map() };
  for (const t of state.turns.values()) {
    for (const p of t.parts) {
      if (p.kind === 'fileEdit' && !ents[L.files]!.has(p.path)) ents[L.files]!.set(p.path, t.index);
      if (p.kind === 'command' && !ents[L.commands]!.has(p.command)) ents[L.commands]!.set(String(p.command).slice(0, 80), t.index);
      if (p.kind === 'error') ents[L.errors]!.set(String(p.message).slice(0, 80), t.index);
      if (p.kind === 'text') for (const u of String(p.text).match(/https?:\/\/[^\s)>\]]+/g) ?? []) if (!ents[L.urls]!.has(u)) ents[L.urls]!.set(u, t.index);
    }
  }
  const types = Object.keys(ents).filter((k) => ents[k]!.size);
  if (!types.length) return el('div');
  const typeSel = el('select', { 'aria-label': L.entities }) as HTMLSelectElement;
  const valSel = el('select', { 'aria-label': L.entities }) as HTMLSelectElement;
  const fill = () => {
    valSel.replaceChildren(el('option', { value: '' }, '—'), ...[...ents[typeSel.value]!.entries()].map(([v, i]) => el('option', { value: String(i) }, v)));
  };
  typeSel.append(...types.map((x) => el('option', { value: x }, `${x} (${ents[x]!.size})`)));
  typeSel.addEventListener('change', fill);
  valSel.addEventListener('change', () => valSel.value && focusTurn(Number(valSel.value)));
  fill();
  return el('div', { class: 'entities' }, `${L.entities}: `, typeSel, valSel);
}

// ---------- transcript ----------
function renderPart(p: Part, t: Turn): HTMLElement | undefined {
  switch (p.kind) {
    case 'text': {
      const d = el('div', { class: 'md' });
      d.innerHTML = safeHtml(p.text);
      return d;
    }
    case 'code': {
      const pre = el('pre', { class: 'code' }, el('code', { class: p.language ? `language-${p.language}` : '' }, p.code));
      return el('div', { class: 'codeblock' },
        el('div', { class: 'code-actions' }, el('span', { class: 'lang' }, p.language ?? ''),
          button(L.copy, () => post({ type: 'copy', text: p.code }), 'mini'),
          button(L.insert, () => post({ type: 'insertCode', code: p.code }), 'mini'),
          button(L.newFile, () => post({ type: 'newFile', code: p.code, language: p.language }), 'mini')),
        pre);
    }
    case 'thinking':
      return el('details', { class: 'chip-detail thinking' }, el('summary', {}, `💭 ${L.thinking}`), el('div', { class: 'pre' }, p.text));
    case 'command': {
      const failed = p.exitCode !== undefined && p.exitCode !== 0;
      return el('details', { class: `chip-detail cmd ${failed ? 'fail' : ''}` },
        el('summary', {}, `$ ${String(p.command).split('\n')[0]!.slice(0, 160)}`, p.exitCode !== undefined ? el('span', { class: 'exit' }, ` ${L.exit} ${p.exitCode}`) : ''),
        el('pre', { class: 'code' }, p.command),
        p.outputSummary ? el('pre', { class: 'code out' }, p.outputSummary) : undefined,
        button(L.copy, () => post({ type: 'copy', text: p.command }), 'mini'));
    }
    case 'fileEdit':
      return el('details', { class: 'chip-detail edit' }, el('summary', {}, `✎ ${p.op} ${p.path}`),
        p.diff ? el('pre', { class: 'code diff' }, p.diff) : undefined,
        p.diff ? button(L.openDiff, () => post({ type: 'openDiff', path: p.path, diff: p.diff }), 'mini') : undefined);
    case 'toolCall':
      return el('details', { class: 'chip-detail tool' }, el('summary', {}, `⚙ ${p.tool}${p.target ? ` [${String(p.target).slice(0, 120)}]` : ''}${p.success === false ? ' ✗' : ''}`),
        p.input !== undefined ? el('pre', { class: 'code' }, JSON.stringify(p.input, null, 2).slice(0, 20000)) : undefined,
        p.output ? el('pre', { class: 'code out' }, String(p.output)) : undefined);
    case 'attachment': return el('div', { class: 'attachment' }, `📎 ${p.name}`);
    case 'error': return el('div', { class: 'error' }, `⚠ ${p.message}`);
  }
  void t;
  return undefined;
}

function turnText(t: Turn): string {
  return t.parts.map((p) => (p.kind === 'text' ? p.text : p.kind === 'code' ? '```' + (p.language ?? '') + '\n' + p.code + '\n```' : p.kind === 'command' ? '$ ' + p.command : '')).filter(Boolean).join('\n\n');
}

function renderTurn(t: Turn): HTMLElement {
  const m = state.meta;
  const hidden = m.removedTurns?.includes(t.index);
  const bm = m.bookmarks?.some((b: any) => b.turnIndex === t.index);
  const name = t.role === 'user' ? L.you : state.header.assistantName;
  const head = el('div', { class: 'turn-head' },
    state.selecting ? (() => {
      const cb = el('input', { type: 'checkbox', 'aria-label': t.label }) as HTMLInputElement;
      cb.checked = state.selected.has(t.index);
      cb.addEventListener('change', () => { cb.checked ? state.selected.add(t.index) : state.selected.delete(t.index); renderSelectionBar(); });
      return cb;
    })() : undefined,
    el('span', { class: 'label' }, t.label), el('span', { class: 'who' }, name),
    t.timestamp ? el('span', { class: 'ts' }, new Date(t.timestamp).toLocaleString(document.documentElement.lang || undefined)) : undefined,
    t.model ? el('span', { class: 'ts' }, t.model) : undefined,
    bm ? el('span', { class: 'star' }, '★') : undefined,
    el('span', { class: 'turn-actions' },
      button('★', () => post({ type: 'bookmark', turnIndex: t.index }), 'mini', L.bookmark),
      ...(t.role === 'user' ? [button('💾', () => post({ type: 'savePrompt', text: turnText(t) }), 'mini', L.savePrompt)] : []),
      button('📝', () => post({ type: 'annotate', turnIndex: t.index }), 'mini', L.annotate),
      button('⧉', () => post({ type: 'copy', text: t.label }), 'mini', L.copyRef),
      button('📋', () => post({ type: 'copy', text: `[Session: ${state.header.title}] ${t.label} · ${name}\n\n${turnText(t)}` }), 'mini', L.copyTurn),
      button('⊗', () => post({ type: 'hideTurns', indices: [t.index] }), 'mini', L.hide),
      button('↪', () => post({ type: 'resumeFrom', turnIndex: t.index }), 'mini', L.resumeFromHere)));
  const body = el('div', { class: 'turn-body' }, ...t.parts.map((p) => renderPart(p, t)).filter((x): x is HTMLElement => !!x));
  const notes = (m.annotations ?? []).filter((a: any) => a.turnIndex === t.index).map((a: any) =>
    el('div', { class: 'annotation' }, '📝 ', a.text, ' ',
      button('✎', () => post({ type: 'annotate', turnIndex: t.index, id: a.id }), 'mini', L.annotate),
      button('🗑', () => post({ type: 'deleteAnnotation', id: a.id }), 'mini', 'delete')));
  return el('article', { class: `turn ${t.role} ${hidden ? 'hidden-turn' : ''}`, id: `turn-${t.index}`, tabindex: 0, 'aria-label': `${t.label} ${name}` }, head, body, ...notes);
}

let transcript: HTMLElement;
let selectionBar: HTMLElement;

function renderSelectionBar(): void {
  if (!selectionBar) return;
  selectionBar.replaceChildren();
  if (!state.selecting) return;
  const sel = () => [...state.selected].sort((a, b) => a - b);
  selectionBar.append(
    el('span', {}, `${state.selected.size} ✓`),
    button(L.copySelected, () => post({ type: 'copy', text: sel().map((i) => state.turns.get(i)).filter(Boolean).map((t) => `${t!.label}\n${turnText(t!)}`).join('\n\n---\n\n') })),
    button(L.hideSelected, () => post({ type: 'hideTurns', indices: sel() })),
    button(L.exportSelected, () => post({ type: 'exportSelected', indices: sel() })),
    button(L.packSelected, () => post({ type: 'packSelected', indices: sel() })),
    button(L.resumeSelected, () => post({ type: 'resumeSelected', indices: sel() }), 'btn primary'),
    button(L.cancel, () => { state.selecting = false; render(); }));
}

function renderTranscript(): void {
  transcript.replaceChildren();
  const sorted = [...state.turns.values()].sort((a, b) => a.index - b.index);
  const hidden = new Set<number>(state.meta.removedTurns ?? []);
  for (const t of sorted) if (state.showHidden || !hidden.has(t.index)) transcript.append(renderTurn(t));
  if (!sorted.length) transcript.append(el('p', { class: 'empty' }, L.noTurns));
  const loaded = sorted.length;
  if (loaded < state.total) {
    transcript.append(el('div', { class: 'more' },
      button(`${L.loadMore} (20)`, () => post({ type: 'loadMore', from: loaded, count: 20 })),
      button(`${L.loadAll} (${state.total - loaded})`, () => { transcript.append(el('span', { class: 'spinner', role: 'status' }, '…')); post({ type: 'loadMore', from: loaded, count: state.total }); })));
  }
}

function render(): void {
  const scroll = window.scrollY;
  app.replaceChildren();
  selectionBar = el('div', { class: 'selection-bar', role: 'toolbar' });
  transcript = el('section', { class: 'transcript', 'aria-label': 'transcript' });
  app.append(renderHeader(), selectionBar, transcript, findBar);
  renderSelectionBar();
  renderTranscript();
  window.scrollTo(0, scroll);
}

function focusTurn(i: number): void {
  if (!state.turns.has(i)) {
    pendingFocus = i;
    post({ type: 'loadMore', from: state.turns.size, count: Math.max(i - state.turns.size + 10, 20) });
    return;
  }
  const e = document.getElementById(`turn-${i}`);
  e?.scrollIntoView({ block: 'center' });
  e?.classList.add('flash');
  e?.focus();
  setTimeout(() => e?.classList.remove('flash'), 1500);
}
let pendingFocus: number | undefined;
let pendingFind: string | undefined;

/** Pre-fill the find bar (opened from a sidebar search hit) and highlight every occurrence. */
function openFind(q: string): void {
  pendingFind = undefined;
  findBar.hidden = false;
  findInput.value = q;
  rxCb.checked = false;
  runFind();
}

// ---------- find (FR-RDR-005) ----------
const findInput = el('input', { type: 'search', placeholder: L.find, 'aria-label': L.find }) as HTMLInputElement;
const findCount = el('span', { class: 'count', role: 'status' });
const wordCb = el('input', { type: 'checkbox', id: 'fw' }) as HTMLInputElement;
const rxCb = el('input', { type: 'checkbox', id: 'fr' }) as HTMLInputElement;
const findBar = el('div', { class: 'findbar', hidden: true },
  findInput, findCount,
  button('▲', () => step(-1), 'mini', 'prev'), button('▼', () => step(1), 'mini', 'next'),
  el('label', {}, wordCb, L.wholeWord), el('label', {}, rxCb, L.regex),
  button('×', () => closeFind(), 'mini', 'close'));

function clearMarks(): void {
  for (const m of document.querySelectorAll('mark.hit')) m.replaceWith(document.createTextNode(m.textContent ?? ''));
  transcript?.normalize();
}

function runFind(): void {
  clearMarks();
  state.find.hits = [];
  state.find.pos = -1;
  const q = findInput.value;
  if (!q) return void (findCount.textContent = '');
  if (state.turns.size < state.total) {
    post({ type: 'loadMore', from: state.turns.size, count: state.total });
    findCount.textContent = '…';
    return;
  }
  let re: RegExp;
  try {
    const src = rxCb.checked ? q : q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    re = new RegExp(wordCb.checked ? `\\b${src}\\b` : src, 'gi');
  } catch {
    findCount.textContent = '!';
    return;
  }
  const walker = document.createTreeWalker(transcript, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  while (walker.nextNode()) nodes.push(walker.currentNode as Text);
  for (const n of nodes) {
    const text = n.textContent ?? '';
    re.lastIndex = 0;
    if (!re.test(text)) continue;
    re.lastIndex = 0;
    const frag = document.createDocumentFragment();
    let last = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) && m[0].length) {
      frag.append(text.slice(last, m.index));
      const mark = el('mark', { class: 'hit' }, m[0]);
      state.find.hits.push(mark);
      frag.append(mark);
      last = m.index + m[0].length;
    }
    frag.append(text.slice(last));
    n.replaceWith(frag);
    n.parentElement?.closest('details')?.setAttribute('open', '');
  }
  step(1);
}

function step(d: number): void {
  const hits = state.find.hits;
  if (!hits.length) return void (findCount.textContent = fmt(L.results, 0, 0));
  hits[state.find.pos]?.classList.remove('current');
  state.find.pos = (state.find.pos + d + hits.length) % hits.length;
  const h = hits[state.find.pos]!;
  h.classList.add('current');
  h.closest('details')?.setAttribute('open', '');
  h.scrollIntoView({ block: 'center' });
  findCount.textContent = fmt(L.results, state.find.pos + 1, hits.length);
}

function closeFind(): void {
  clearMarks();
  findInput.value = '';
  findBar.hidden = true;
}

findInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { e.preventDefault(); state.find.hits.length ? step(e.shiftKey ? -1 : 1) : runFind(); }
  if (e.key === 'Escape') closeFind();
});
findInput.addEventListener('input', () => { clearTimeout((findInput as any)._t); (findInput as any)._t = setTimeout(runFind, 250); });
wordCb.addEventListener('change', runFind);
rxCb.addEventListener('change', runFind);
window.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
    e.preventDefault();
    findBar.hidden = false;
    findInput.focus();
    findInput.select();
  }
});

// ---------- messages ----------
window.addEventListener('message', (ev) => {
  const m = ev.data;
  if (m.type === 'init') {
    Object.assign(state, { header: m.header, meta: m.meta, folders: m.folders, links: m.links, children: m.children, parent: m.parent, total: m.total });
    if (m.focusTurn !== undefined) pendingFocus = m.focusTurn;
    if (m.find) pendingFind = m.find;
    render();
  } else if (m.type === 'turns') {
    for (const t of m.turns as Turn[]) state.turns.set(t.index, t);
    state.total = m.total;
    render();
    if (pendingFind) openFind(pendingFind);
    else if (findInput.value && !findBar.hidden) runFind();
    if (pendingFocus !== undefined && state.turns.has(pendingFocus)) {
      const f = pendingFocus;
      pendingFocus = undefined;
      requestAnimationFrame(() => focusTurn(f));
    }
  } else if (m.type === 'focus') {
    if (m.find) openFind(m.find);
    focusTurn(m.turnIndex);
  }
});

post({ type: 'ready' });
