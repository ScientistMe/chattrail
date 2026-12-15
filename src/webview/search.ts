// Sidebar search & filter panel (webview side). No framework; VS Code theme variables only.
/* eslint-disable @typescript-eslint/no-explicit-any */
declare function acquireVsCodeApi(): { postMessage(m: unknown): void; getState(): any; setState(s: any): void };
const vscodeApi = acquireVsCodeApi();
const L: any = (window as any).__L10N__;

type State = {
  text: string; sort: string; desc: boolean; group: string; source: string; status: string; period: string; fav: boolean; allWorkspaces: boolean;
};
let state: State | undefined;
let sources: { id: string; label: string }[] = [];

function el<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string | boolean> = {}, ...kids: (Node | string)[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === false) continue;
    if (k === 'class') e.className = String(v);
    else e.setAttribute(k, v === true ? '' : v);
  }
  e.append(...kids);
  return e;
}
function select(id: string, label: string, options: [string, string][], value: string): HTMLSelectElement {
  const s = el('select', { id, 'aria-label': label, title: label });
  for (const [v, l] of options) s.append(el('option', { value: v, selected: v === value }, l));
  return s;
}

/** Wrapper that draws a theme-coloured chevron (the native arrow ignores the theme). */
const wrap = (s: HTMLSelectElement) => el('span', { class: 'select' }, s);

const app = document.getElementById('app')!;
const input = el('input', { type: 'text', id: 'q', placeholder: L.placeholder, 'aria-label': L.placeholder, spellcheck: 'false', autocomplete: 'off' });
const clearBtn = el('button', { class: 'icon', title: L.clear, 'aria-label': L.clear }, '×');
const statusEl = el('div', { class: 'status', role: 'status', 'aria-live': 'polite' });
const controls = el('div', { class: 'controls' });
const filters = el('details', { class: 'filters' });

function dirLabel(s: State): string {
  if (s.sort === 'title' || s.sort === 'workspace') return s.desc ? L.za : L.az;
  if (s.sort === 'length') return s.desc ? L.most : L.least;
  return s.desc ? L.newest : L.oldest;
}

function render(): void {
  if (!state) return;
  const s = state;
  if (document.activeElement !== input) input.value = s.text;
  clearBtn.hidden = !s.text;

  const sortSel = select('sort', L.sortBy, Object.entries(L.sorts) as [string, string][], s.sort);
  const dirBtn = el('button', { class: 'dir', id: 'dir', title: dirLabel(s), 'aria-label': dirLabel(s) }, s.desc ? '↓' : '↑');
  const groupSel = select('group', L.groupBy, Object.entries(L.groups) as [string, string][], s.group);
  sortSel.onchange = () => update({ sort: sortSel.value, desc: sortSel.value === 'title' || sortSel.value === 'workspace' ? false : true });
  dirBtn.onclick = () => update({ desc: !s.desc });
  groupSel.onchange = () => update({ group: groupSel.value });
  controls.replaceChildren(
    el('label', { class: 'row' }, el('span', {}, L.sortBy), wrap(sortSel), dirBtn),
    el('label', { class: 'row' }, el('span', {}, L.groupBy), wrap(groupSel)),
  );

  const active = [s.source, s.status, s.period !== 'any' ? s.period : '', s.fav ? 'fav' : ''].filter(Boolean).length;
  const srcSel = select('source', L.source, [['', L.any], ...sources.map((x) => [x.id, x.label] as [string, string])], s.source);
  const stSel = select('status', L.status, [['', L.any], ...(Object.entries(L.statuses) as [string, string][])], s.status);
  const perSel = select('period', L.period, Object.entries(L.periods) as [string, string][], s.period);
  const fav = el('input', { type: 'checkbox', id: 'fav', checked: s.fav });
  const allWs = el('input', { type: 'checkbox', id: 'allws', checked: s.allWorkspaces });
  const reset = el('button', { class: 'link', id: 'reset', hidden: !active }, L.reset);
  srcSel.onchange = () => update({ source: srcSel.value });
  stSel.onchange = () => update({ status: stSel.value });
  perSel.onchange = () => update({ period: perSel.value });
  fav.onchange = () => update({ fav: fav.checked });
  allWs.onchange = () => update({ allWorkspaces: allWs.checked });
  reset.onclick = () => update({ source: '', status: '', period: 'any', fav: false });
  const open = filters.open;
  filters.replaceChildren(
    el('summary', {}, L.filters + (active ? ` (${active})` : '')),
    // own flex container: Chromium ignores `gap` on <details> itself
    el('div', { class: 'filters-body' },
      el('label', { class: 'row' }, el('span', {}, L.source), wrap(srcSel)),
      el('label', { class: 'row' }, el('span', {}, L.status), wrap(stSel)),
      el('label', { class: 'row' }, el('span', {}, L.period), wrap(perSel)),
      el('label', { class: 'check' }, fav, L.favOnly),
      el('label', { class: 'check' }, allWs, L.allWs),
      reset,
    ),
  );
  filters.open = open || (active > 0 && !filters.dataset.touched);
}

function update(patch: Partial<State>): void {
  if (!state) return;
  state = { ...state, ...patch };
  vscodeApi.setState(state);
  vscodeApi.postMessage({ type: 'state', state });
  render();
}

let timer: ReturnType<typeof setTimeout> | undefined;
input.addEventListener('input', () => {
  clearBtn.hidden = !input.value;
  clearTimeout(timer);
  timer = setTimeout(() => update({ text: input.value }), 180); // live filter while typing
});
input.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && input.value) {
    input.value = '';
    update({ text: '' });
  } else if (e.key === 'Enter') {
    clearTimeout(timer);
    update({ text: input.value });
  }
});
clearBtn.onclick = () => {
  input.value = '';
  update({ text: '' });
  input.focus();
};
filters.addEventListener('toggle', () => (filters.dataset.touched = '1'));

app.append(el('div', { class: 'search' }, input, clearBtn), statusEl, controls, filters);

window.addEventListener('message', (ev) => {
  const m = ev.data;
  if (m.type === 'init') {
    state = m.state;
    sources = m.sources ?? sources;
    if (m.collapseFilters) {
      filters.open = false;
      delete filters.dataset.touched;
    }
    render();
  } else if (m.type === 'status') {
    statusEl.textContent = m.text;
    statusEl.classList.toggle('searching', !!m.searching);
  } else if (m.type === 'focus') {
    input.focus();
    input.select();
  }
});
vscodeApi.postMessage({ type: 'ready' });
