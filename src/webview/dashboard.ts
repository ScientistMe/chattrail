// Dashboard webview: overview charts, unfinished chats, recap, similar chats, file history, prompt library.
// Hand-made SVG, no libraries. Colors follow the tool, never its rank; every chart has a table twin.
/* eslint-disable @typescript-eslint/no-explicit-any */
declare function acquireVsCodeApi(): { postMessage(m: unknown): void; getState(): any; setState(s: any): void };
const api = acquireVsCodeApi();
const L: any = (window as any).__L10N__;
const post = (m: unknown) => api.postMessage(m);
const app = document.getElementById('app')!;
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;

type View = 'overview' | 'unfinished' | 'recap' | 'similar' | 'files' | 'prompts';
const VIEWS: View[] = ['overview', 'unfinished', 'recap', 'similar', 'files', 'prompts'];
const saved = api.getState() ?? {};
const S = {
  view: 'overview' as View, days: saved.days ?? 30, source: saved.source ?? '', range: saved.range ?? 'week', sources: [] as { id: string; label: string }[],
  text: '', similarId: undefined as string | undefined, similarTitle: undefined as string | undefined, file: undefined as string | undefined, reason: '', filter: '', open: 0,
};
const persist = () => api.setState({ days: S.days, source: S.source, range: S.range });

// ---------- helpers ----------
const fmt = (s: string, ...a: unknown[]): string => s.replace(/\{(\d)\}/g, (_, i) => String(a[Number(i)] ?? ''));
const nf = new Intl.NumberFormat(L.lang);
/** German nouns keep their capital */
const lower = (s: string): string => (L.lang.startsWith('de') ? s : s.toLowerCase());
const compact = new Intl.NumberFormat(L.lang, { notation: 'compact', maximumFractionDigits: 1 });
const n0 = (v: number): string => (v < 10_000 ? nf.format(Math.round(v)) : compact.format(v));
const date = (k: string, o: Intl.DateTimeFormatOptions): string => new Date(`${k}T12:00:00`).toLocaleDateString(L.lang, o);
const DAYS_LONG = Array.from({ length: 7 }, (_, i) => new Date(2024, 0, 1 + i).toLocaleDateString(L.lang, { weekday: 'long' }));
const DAYS_SHORT = Array.from({ length: 7 }, (_, i) => new Date(2024, 0, 1 + i).toLocaleDateString(L.lang, { weekday: 'short' }));
const label = (id: string): string => S.sources.find((s) => s.id === id)?.label ?? id;
const base = (p: string): string => p.split(/[\\/]/).pop() || p;
const dir = (p: string): string => p.slice(0, Math.max(0, p.length - base(p).length - 1));

type Kid = Node | string | false | undefined | null;
function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', ...kids: Kid[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  e.append(...kids.filter((k): k is Node | string => k !== false && k !== undefined && k !== null));
  return e;
}
function svg(tag: string, attrs: Record<string, string | number> = {}, ...kids: Node[]): SVGElement {
  const e = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  e.append(...kids);
  return e;
}
const PATHS: Record<string, string> = {
  overview: 'M3 13V8M8 13V3M13 13V6', unfinished: 'M8 2a6 6 0 1 0 0 12A6 6 0 0 0 8 2M8 5v3.4l2.2 1.4', recap: 'M3 4h10v9H3zM3 7h10M6 2.5v3M10 2.5v3',
  similar: 'M6 12.5h4M6.5 14.5h3M8 2a4 4 0 0 0-2.4 7.2c.5.4.7.8.7 1.3h3.4c0-.5.2-.9.7-1.3A4 4 0 0 0 8 2', files: 'M4 2h5l3 3v9H4zM9 2v3h3M6 8h4M6 10.7h4',
  prompts: 'M4 2.5h8v11l-4-2.7-4 2.7z', table: 'M2.5 3.5h11v9h-11zM2.5 6.5h11M6.5 3.5v9', chart: 'M3 13V9M8 13V3M13 13V6', close: 'M4 4l8 8M12 4l-8 8', play: 'M5 3l8 5-8 5z', check: 'M3 8.5l3.2 3.2L13 5',
  open: 'M8 4C4.5 4 3 8 3 8s1.5 4 5 4 5-4 5-4-1.500-4-5-4M8 6.500a1.500 1.500 0 1 0 0 3 1.500 1.500 0 0 0 0-3', copy: 'M5.500 5.500h7v8h-7zM3.500 10.500v-8h7', star: 'M8 2.200l1.800 3.700 4 .6-2.900 2.800.7 4L8 11.400l-3.600 1.900.7-4L2.200 6.500l4-.6z',
  plus: 'M8 3v10M3 8h10', edit: 'M3 13l.8-3L10.500 3.300l2.200 2.200L6 12.200zM9 4.800l2.200 2.200', trash: 'M3.500 4.500h9M6 4.500v-2h4v2M4.500 4.500l.6 9h5.800l.6-9', search: 'M7 2.500a4.500 4.500 0 1 0 0 9 4.500 4.500 0 0 0 0-9M10.300 10.300L14 14', flame: 'M8 1.800c.5 2.400 3.700 3.600 3.700 7.200A3.700 3.700 0 0 1 8 13.800 3.700 3.700 0 0 1 4.300 9.500c0-1.600.8-2.500 1.500-3.200.2 1 .7 1.500 1.200 1.700C6.700 5.500 7 3.300 8 1.800', back: 'M9.500 3.500L5 8l4.500 4.500',
  bugfix: 'M5.500 6.500a2.500 2.500 0 0 1 5 0v3.500a2.500 2.500 0 0 1-5 0zM5.500 8.500h5M2.500 6l3 1.200M13.500 6l-3 1.200M2.500 12l3-1.500M13.500 12l-3-1.500M6 4L5 2.500M10 4l1-1.500', feature: 'M8 2.500v11M2.500 8h11', refactor: 'M3 6a5.200 5.200 0 0 1 9.500-1M13 2.500V5.300h-2.800M13 10a5.200 5.200 0 0 1-9.500 1M3 13.500v-2.800h2.800',
  tests: 'M6 2.500h4M7 2.500v4l-3.500 6.200c-.3.600.1.800.500.800h8c.4 0 .8-.2.500-.8L9 6.500v-4M5.300 10h5.400', docs: 'M3 3h4.200c.5 0 .8.4.8.8V13c0-.500-.4-1-1-1H3zM13 3H8.800c-.500 0-.8.4-.8.8V13c0-.500.4-1 1-1h4z', devops: 'M8 2.500l4.800 2.700v5.600L8 13.500l-4.800-2.700V5.200zM3.200 5.200L8 8l4.800-2.800M8 8v5.500',
  review: 'M8 2l5 2v4c0 3-2 5-5 6-3-1-5-3-5-6V4zM5.800 8l1.600 1.600 3-3', question: 'M5.800 6a2.200 2.200 0 1 1 3 2c-.6.300-.8.700-.8 1.500M8 12v.3', other: 'M4 8h.1M8 8h.1M12 8h.1',
};
const icon = (name: string, cls = 'i'): SVGElement => svg('svg', { viewBox: '0 0 16 16', class: cls, 'aria-hidden': 'true' }, svg('path', { d: PATHS[name] ?? PATHS.other! }));
function btn(cls: string, text: string, onclick: () => void, ic?: string, title?: string): HTMLButtonElement {
  const b = el('button', cls, ic ? icon(ic) : undefined, text ? el('span', '', text) : undefined);
  b.type = 'button';
  if (title) {
    b.title = title;
    b.setAttribute('aria-label', title);
  }
  b.onclick = onclick;
  return b;
}
const srcClass = (id: string): string => `src-${/^[a-z-]+$/.test(id) ? id : 'other'}`;

// ---------- tooltip ----------
const tip = el('div', 'tip');
tip.setAttribute('role', 'tooltip');
document.body.append(tip);
function showTip(x: number, y: number, ...kids: Kid[]): void {
  tip.replaceChildren(...kids.filter((k): k is Node | string => !!k));
  tip.classList.add('on');
  const r = tip.getBoundingClientRect();
  tip.style.left = `${Math.max(8, Math.min(x - r.width / 2, innerWidth - r.width - 8))}px`;
  tip.style.top = `${y - r.height - 12 < 8 ? y + 16 : y - r.height - 12}px`;
}
const hideTip = () => tip.classList.remove('on');
/** hover and keyboard focus show the same tooltip */
function withTip(e: Element, make: () => Kid[]): void {
  const at = () => { const r = e.getBoundingClientRect(); showTip(r.left + r.width / 2, r.top, ...make()); };
  e.addEventListener('pointerenter', at);
  e.addEventListener('focus', at);
  e.addEventListener('pointerleave', hideTip);
  e.addEventListener('blur', hideTip);
}
const tipRow = (cls: string, name: string, value: string): HTMLElement => el('div', 'tip-row', cls ? el('i', `dot ${cls}`) : undefined, el('span', '', name), el('b', '', value));
addEventListener('scroll', hideTip, true);

// ---------- cards ----------
interface Table { head: string[]; rows: (string | number)[][] }
function card(cls: string, title: string, sub: string, body: Kid[], table?: Table): HTMLElement {
  const content = el('div', 'card-body', ...body);
  const c = el('section', `card ${cls}`);
  const head = el('header', '', el('div', '', el('h2', '', title), sub ? el('p', '', sub) : undefined));
  if (table) {
    let on = false;
    const b = btn('ghost icon-only', '', () => {
      on = !on;
      b.replaceChildren(icon(on ? 'chart' : 'table'));
      b.title = on ? L.chart : L.table;
      b.setAttribute('aria-label', b.title);
      content.hidden = on;
      tbl.hidden = !on;
    }, 'table', L.table);
    const tbl = el('div', 'table-wrap', tableOf(table));
    tbl.hidden = true;
    head.append(b);
    c.append(head, content, tbl);
  } else c.append(head, content);
  c.setAttribute('aria-label', title);
  return c;
}
function tableOf(t: Table): HTMLElement {
  const row = (tag: 'th' | 'td', xs: (string | number)[]) => el('tr', '', ...xs.map((x, i) => { const c = el(tag, i ? 'num' : '', typeof x === 'number' ? nf.format(Math.round(x * 100) / 100) : x); return c; }));
  return el('table', '', el('thead', '', row('th', t.head)), el('tbody', '', ...t.rows.map((r) => row('td', r))));
}
const empty = (ic: string, title: string, sub: string, ...extra: Kid[]): HTMLElement => el('div', 'empty', el('div', 'empty-icon', icon(ic)), el('h3', '', title), el('p', '', sub), ...extra);

/** SVG drawn at the real width of its box, again on resize. */
/** plots being built, and those on the page: painting retires only the latter */
let fresh: ResizeObserver[] = [];
let live: ResizeObserver[] = [];
function sized(cls: string, draw: (w: number, first: boolean) => SVGElement): HTMLElement {
  const box = el('div', `plot ${cls}`);
  let last = 0;
  const o = new ResizeObserver(() => {
    const w = Math.floor(box.clientWidth);
    if (!w || w === last) return;
    const first = !last;
    last = w;
    box.replaceChildren(draw(w, first && !calm && animate));
  });
  o.observe(box);
  fresh.push(o);
  return box;
}
let animate = true;

function countUp(e: HTMLElement, to: number, f: (v: number) => string): HTMLElement {
  e.textContent = f(to);
  if (calm || !animate || to < 2) return e;
  const t0 = performance.now();
  const step = (t: number) => {
    const p = Math.min(1, (t - t0) / 700);
    e.textContent = f(to * (1 - (1 - p) ** 3));
    if (p < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
  return e;
}

// ---------- charts ----------
/** 270° gauge: a share of a whole, with the figures it comes from. */
function gauge(name: string, part: number, whole: number, detail: string, cls: string): HTMLElement {
  const R = 46;
  const C = 2 * Math.PI * R;
  const arc = C * 0.75;
  const share = whole ? part / whole : 0;
  const ring = (c: string, len: number) => svg('circle', { cx: 60, cy: 60, r: R, class: c, 'stroke-dasharray': `${len} ${C}`, transform: 'rotate(135 60 60)' });
  const val = ring('val', arc * share);
  if (share && !calm && animate) val.animate([{ strokeDasharray: `0 ${C}` }, { strokeDasharray: `${arc * share} ${C}` }], { duration: 900, easing: 'cubic-bezier(.2,.8,.2,1)' });
  const pic = svg('svg', { viewBox: '0 0 120 108', 'aria-hidden': 'true' }, ring('track', arc), ...(share ? [val] : []));
  const num = el('div', 'gauge-num', whole ? countUp(el('b'), share * 100, (v) => String(Math.round(v))) : el('b', '', '–'), whole ? el('small', '', '%') : undefined);
  return el('div', `gauge ${cls}`, el('div', 'gauge-pic', pic, num), el('strong', '', name), el('span', 'muted', whole ? detail : L.noData));
}

function spark(values: number[]): HTMLElement {
  return sized('spark', (w) => {
    const h = 64;
    const max = Math.max(1, ...values);
    const x = (i: number) => (values.length < 2 ? w : (i / (values.length - 1)) * (w - 10) + 2);
    const y = (v: number) => h - 6 - (v / max) * (h - 14);
    const pts = values.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`);
    return svg('svg', { width: w, height: h, 'aria-hidden': 'true' },
      svg('path', { d: `M${pts[0]} L${pts.join(' ')} L${x(values.length - 1)},${h} L${x(0)},${h}Z`, class: 'area' }),
      svg('polyline', { points: pts.join(' '), class: 'line' }),
      svg('circle', { cx: x(values.length - 1), cy: y(values[values.length - 1]!), r: 4, class: 'end' }));
  });
}

const niceMax = (v: number): number => {
  const p = 10 ** Math.floor(Math.log10(Math.max(v, 1)));
  return Math.max(4, [1, 2, 4, 5, 8, 10].map((k) => k * p).find((k) => k >= v)!);
};
/** fixed stacking order: the validated order of the palette */
const ORDER = ['copilot', 'claude', 'codex', 'cline', 'continue', 'roo', 'copilot-agent', 'kilo'];
const bySlot = (a: string, b: string): number => (ORDER.indexOf(a) + 1 || 99) - (ORDER.indexOf(b) + 1 || 99);

function activity(a: any): HTMLElement {
  const week = a.unit === 'week';
  const when = (k: string) => (week ? fmt(L.week, date(k, { day: 'numeric', month: 'short', year: 'numeric' })) : date(k, { weekday: 'long', day: 'numeric', month: 'long' }));
  const ids = [...new Set<string>(a.buckets.flatMap((b: any) => Object.keys(b.bySource)))].sort(bySlot);
  const plot = sized('activity', (w, first) => {
    const H = 210;
    const left = 34;
    const bottom = H - 24;
    const top = 10;
    const max = niceMax(Math.max(...a.buckets.map((b: any) => b.total)));
    const band = (w - left) / a.buckets.length;
    const bw = Math.max(2, Math.min(24, band * 0.68));
    const y = (v: number) => bottom - (v / max) * (bottom - top);
    const g = svg('svg', { width: w, height: H, role: 'group', 'aria-label': L.activity });
    for (const f of [0, 0.5, 1]) {
      const v = max * f;
      g.append(svg('line', { x1: left, x2: w, y1: y(v), y2: y(v), class: f ? 'grid' : 'axis' }));
      const t = svg('text', { x: left - 8, y: y(v) + 4, class: 'tick', 'text-anchor': 'end' });
      t.textContent = n0(v);
      g.append(t);
    }
    const every = Math.max(1, Math.ceil(64 / band));
    a.buckets.forEach((b: any, i: number) => {
      const cx = left + band * (i + 0.5);
      const col = svg('g', { class: 'col' + (b.total ? ' click' : ''), ...(b.total ? { tabindex: 0, role: 'button', 'aria-label': `${when(b.start)}: ${b.total}` } : {}) });
      col.append(svg('rect', { x: cx - band / 2, y: top, width: band, height: bottom - top, class: 'hit' }));
      let acc = 0;
      const used = ids.filter((s) => b.bySource[s]);
      used.forEach((s, k) => {
        const v = b.bySource[s];
        const y1 = y(acc);
        acc += v;
        const y2 = y(acc) + (k < used.length - 1 && y1 - y(acc) > 4 ? 2 : 0); // surface gap between tools
        const h = Math.max(1, y1 - y2);
        const r = k === used.length - 1 ? Math.min(4, bw / 2, h) : 0;
        col.append(svg('path', { d: `M${cx - bw / 2},${y1}v${-(h - r)}q0,${-r} ${r},${-r}h${bw - 2 * r}q${r},0 ${r},${r}v${h - r}z`, class: `bar ${srcClass(s)}` }));
      });
      if (b.total) {
        const go = () => slice(week ? 'week' : 'day', b.start, when(b.start));
        col.addEventListener('click', go);
        col.addEventListener('keydown', (e) => { if ((e as KeyboardEvent).key === 'Enter') go(); });
        const bar = col;
        withTip(bar, () => [el('div', 'tip-head', when(b.start)), ...used.map((s) => tipRow(srcClass(s), label(s), nf.format(b.bySource[s]))).reverse(), used.length > 1 && tipRow('', L.total, nf.format(b.total))]);
        if (first) bar.animate([{ transform: 'scaleY(0)' }, { transform: 'scaleY(1)' }], { duration: 500, delay: Math.min(400, i * 12), easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'backwards' });
      }
      g.append(col);
      if ((a.buckets.length - 1 - i) % every === 0 && cx > left + 14) {
        const t = svg('text', { x: Math.min(cx, w - 18), y: H - 6, class: 'tick', 'text-anchor': 'middle' });
        t.textContent = date(b.start, { day: 'numeric', month: 'short' });
        g.append(t);
      }
    });
    return g;
  });
  const legend = ids.length > 1 ? el('div', 'legend', ...ids.map((s) => el('span', '', el('i', `dot ${srcClass(s)}`), label(s)))) : undefined;
  return card('wide', L.activity, week ? L.perWeek : L.perDay, [legend, plot], {
    head: [L.day, ...ids.map(label), L.total],
    rows: a.buckets.filter((b: any) => b.total).reverse().map((b: any) => [date(b.start, { day: 'numeric', month: 'short', year: 'numeric' }), ...ids.map((s) => b.bySource[s] ?? 0), b.total]),
  });
}

const addDays = (k: string, n: number): string => {
  const [y, m, d] = k.split('-').map(Number);
  const x = new Date(y!, m! - 1, d! + n, 12);
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
};
/** 0 = none, 1–4 by quartile of the busiest cells */
function levels(values: number[]): (v: number) => number {
  const xs = values.filter((v) => v > 0).sort((a, b) => a - b);
  const q = (p: number) => xs[Math.floor(p * (xs.length - 1))] ?? 1;
  const cut = [q(0.3), q(0.6), q(0.88)];
  return (v) => (v <= 0 ? 0 : 1 + cut.filter((c) => v > c).length);
}
const scale = (cls: string): HTMLElement => el('div', 'scale', el('span', '', L.less), ...[0, 1, 2, 3, 4].map((i) => el('i', `${cls} l${i}`)), el('span', '', L.more));

function calendar(cal: Record<string, number>, today: string): HTMLElement {
  const wd = (new Date(`${today}T12:00:00`).getDay() + 6) % 7;
  const start = addDays(today, -52 * 7 - wd);
  const lv = levels(Object.values(cal));
  const plot = sized('calendar', (w, first) => {
    const left = 30;
    // whole weeks that fit at a readable size, ending today
    const weeks = Math.min(53, Math.floor((w - left) / 11));
    const step = Math.min(23, (w - left) / weeks);
    const size = step - 3;
    const g = svg('svg', { width: w, height: 18 + step * 7, role: 'group', 'aria-label': L.calendar });
    [0, 2, 4].forEach((d) => {
      const t = svg('text', { x: 0, y: 18 + d * step + size * 0.8, class: 'tick' });
      t.textContent = DAYS_SHORT[d]!;
      g.append(t);
    });
    let month = '';
    let lastLabel = -99;
    for (let k = 0; k < weeks; k++) {
      const monday = addDays(start, (53 - weeks + k) * 7);
      const mon = monday.slice(0, 7);
      if (mon !== month) {
        month = mon;
        if (k - lastLabel >= 3 && k < weeks - 1) {
          const t = svg('text', { x: left + k * step, y: 10, class: 'tick' });
          t.textContent = date(monday, { month: 'short' });
          g.append(t);
          lastLabel = k;
        }
      }
      for (let d = 0; d < 7; d++) {
        const day = addDays(monday, d);
        if (day > today) break;
        const v = cal[day] ?? 0;
        const c = svg('rect', { x: left + k * step, y: 18 + d * step, width: size, height: size, rx: 3, class: `cell blue l${lv(v)}` });
        const name = date(day, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
        withTip(c, () => [el('div', 'tip-head', name), tipRow('', L.prompts, nf.format(v))]);
        if (v) {
          c.classList.add('click');
          c.addEventListener('click', () => slice('day', day, name));
        }
        if (first) c.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 300, delay: k * 8, fill: 'backwards' });
        g.append(c);
      }
    }
    return g;
  });
  return card('wide', L.calendar, L.calendarSub, [plot, scale('blue')], { head: [L.day, L.prompts], rows: Object.entries(cal).sort((a, b) => b[0].localeCompare(a[0])).map(([d, v]) => [date(d, { day: 'numeric', month: 'short', year: 'numeric' }), v]) });
}

function punch(p: number[][], peak?: { weekday: number; hour: number }): HTMLElement {
  const lv = levels(p.flat());
  const hh = (h: number) => new Date(2024, 0, 1, h).toLocaleTimeString(L.lang, { hour: '2-digit', minute: '2-digit' });
  const plot = sized('punch', (w, first) => {
    const left = 34;
    const step = (w - left) / 24;
    const row = Math.min(24, Math.max(16, step));
    const g = svg('svg', { width: w, height: row * 7 + 20, role: 'group', 'aria-label': L.punch });
    p.forEach((hs, d) => {
      const t = svg('text', { x: 0, y: d * row + row * 0.66, class: 'tick' });
      t.textContent = DAYS_SHORT[d]!;
      g.append(t);
      hs.forEach((v, h) => {
        const c = svg('rect', { x: left + h * step, y: d * row, width: Math.max(2, step - 3), height: row - 3, rx: 3, class: `cell orange l${lv(v)}` });
        withTip(c, () => [el('div', 'tip-head', `${DAYS_LONG[d]} ${hh(h)}`), tipRow('', L.prompts, nf.format(v))]);
        if (first) c.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 300, delay: h * 14, fill: 'backwards' });
        g.append(c);
      });
    });
    for (const h of [0, 6, 12, 18]) {
      const t = svg('text', { x: left + h * step, y: row * 7 + 14, class: 'tick' });
      t.textContent = hh(h);
      g.append(t);
    }
    return g;
  });
  return card('half', L.punch, peak ? fmt(L.peak, DAYS_LONG[peak.weekday], hh(peak.hour)) : L.punchSub, [plot, scale('orange')], { head: [L.day, ...Array.from({ length: 24 }, (_, h) => String(h))], rows: p.map((r, d) => [DAYS_LONG[d]!, ...r]) });
}

interface Bar { name: string; hint?: string; value: number; sessions: number; ic?: string; onclick?: () => void }
function bars(cls: string, title: string, sub: string, xs: Bar[], f: (v: number) => string = n0, extra?: Kid): HTMLElement {
  const max = Math.max(...xs.map((x) => x.value));
  const list = el('div', 'bars', ...xs.map((x, i) => {
    const fill = el('i', 'fill');
    fill.style.width = `${Math.max(1, (x.value / max) * 100)}%`;
    if (!calm && animate) fill.animate([{ width: '0%' }, { width: fill.style.width }], { duration: 600, delay: i * 40, easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'backwards' });
    const r = el(x.onclick ? 'button' : 'div', `bar-row${x.ic ? ' with-icon' : ''}`, x.ic ? icon(x.ic) : undefined, el('span', 'bar-name', x.name), el('span', 'bar-value', f(x.value)), el('span', 'bar-track', fill));
    if (x.onclick) (r as HTMLButtonElement).onclick = x.onclick;
    withTip(r, () => [el('div', 'tip-head', x.hint ?? x.name), tipRow('', sub, f(x.value)), tipRow('', L.sessions, nf.format(x.sessions))]);
    return r;
  }));
  return card(cls, title, sub, [xs.length ? list : el('p', 'muted none', L.noData), extra], xs.length ? { head: [L.name, L.value, L.sessions], rows: xs.map((x) => [x.hint ?? x.name, x.value, x.sessions]) } : undefined);
}

function tools(xs: any[]): HTMLElement {
  const total = xs.reduce((a, x) => a + x.value, 0);
  const parts = [...xs].sort((a, b) => bySlot(a.name, b.name));
  const pct = (v: number) => `${Math.round((v / total) * 100)}%`;
  const bar = el('div', 'seg', ...parts.map((x) => {
    const s = el('button', `seg-part ${srcClass(x.name)}`, x.value / total > 0.09 ? el('span', '', pct(x.value)) : undefined);
    s.style.flexGrow = String(x.value);
    s.setAttribute('aria-label', `${label(x.name)} ${pct(x.value)}`);
    s.onclick = () => slice('source', x.name, label(x.name));
    withTip(s, () => [tipRow(srcClass(x.name), label(x.name), pct(x.value)), tipRow('', L.prompts, nf.format(x.value)), tipRow('', L.sessions, nf.format(x.sessions))]);
    return s;
  }));
  return card('half', L.byTool, L.byToolSub, [bar, el('div', 'legend', ...parts.map((x) => el('span', '', el('i', `dot ${srcClass(x.name)}`), label(x.name), x.value / total > 0.09 ? undefined : el('em', '', pct(x.value)))))], { head: [L.name, L.prompts, L.sessions], rows: xs.map((x) => [label(x.name), x.value, x.sessions]) });
}

function tile(name: string, v: number, sub: Kid, ic?: string): HTMLElement {
  return el('div', 'tile', el('span', 'tile-name', ic ? icon(ic) : undefined, name), countUp(el('b', 'tile-num'), v, n0), el('span', 'muted', sub || '\u00a0'));
}
function delta(now: number, before: number | undefined): Kid {
  if (before === undefined) return undefined;
  if (!before) return el('span', 'muted', L.noPrevious);
  const d = Math.round(((now - before) / before) * 100);
  return el('span', 'delta', el('b', '', `${d > 0 ? '▲' : d < 0 ? '▼' : '='} ${Math.abs(d)}%`), ` ${L.vsPrevious}`);
}

// ---------- shell ----------
const main = el('main');
const nav = el('nav');
const heading = el('div', 'heading');
const actions = el('div', 'actions');
const drawer = el('aside', 'drawer');
drawer.setAttribute('aria-hidden', 'true');
drawer.inert = true;
const scrim = el('div', 'scrim');
scrim.onclick = () => closeDrawer();
app.append(el('div', 'top', el('div', 'brand', el('span', 'logo', icon('overview')), el('span', '', 'ChatTrail')), nav), el('div', 'title-row', heading, actions), main, scrim, drawer);

function renderShell(): void {
  nav.replaceChildren(...VIEWS.map((v) => {
    const b = btn(`tab${v === S.view ? ' on' : ''}`, L.views[v], () => go(v), v);
    if (v === S.view) b.setAttribute('aria-current', 'page');
    if (v === 'unfinished' && S.open) b.append(el('span', 'badge', String(S.open)));
    return b;
  }));
  heading.replaceChildren(el('h1', '', L.views[S.view]), el('p', '', L.subtitles[S.view]));
  actions.replaceChildren();
  if (S.view === 'overview') {
    const tool = el('select', '', ...[['', L.allTools], ...S.sources.map((s) => [s.id, s.label])].map(([v, l]) => { const o = el('option', '', l!); o.value = v!; o.selected = v === S.source; return o; }));
    tool.setAttribute('aria-label', L.tool);
    tool.onchange = () => { S.source = tool.value; persist(); request(); };
    actions.append(segmented(['7', '30', '90', '365', '0'].map((d) => [d, L.periods[d]]), String(S.days), (d) => { S.days = Number(d); persist(); renderShell(); request(); }, L.period), tool);
  } else if (S.view === 'recap') {
    actions.append(segmented(Object.entries(L.ranges), S.range, (r) => { S.range = r; persist(); renderShell(); request(); }, L.period));
  } else if (S.view === 'prompts') actions.append(btn('primary', L.newPrompt, () => editPrompt(), 'plus'));
}
function segmented(opts: [string, string][], value: string, on: (v: string) => void, name: string): HTMLElement {
  const g = el('div', 'segmented', ...opts.map(([v, l]) => { const b = btn(v === value ? 'on' : '', l, () => on(v)); b.setAttribute('aria-pressed', String(v === value)); return b; }));
  g.setAttribute('role', 'group');
  g.setAttribute('aria-label', name);
  return g;
}
function request(): void {
  main.classList.add('busy'); // the previous figures stay, dimmed, until the new ones arrive
  if (S.view === 'overview') post({ type: 'overview', days: S.days, source: S.source });
  else if (S.view === 'recap') post({ type: 'recap', range: S.range });
  else if (S.view === 'files') post({ type: 'files', file: S.file });
  else if (S.view === 'similar') {
    if (S.text || S.similarId) post({ type: 'similar', text: S.text, sessionId: S.similarId });
    else renderSimilar(undefined);
  } else post({ type: S.view });
}
function go(v: View): void {
  if (v !== S.view) main.replaceChildren();
  S.view = v;
  if (v === 'files') S.file = undefined;
  S.filter = '';
  animate = true;
  closeDrawer();
  hideTip();
  renderShell();
  request();
  scrollTo(0, 0);
}
function paint(...kids: Kid[]): void {
  live.forEach((o) => o.disconnect());
  live = fresh;
  fresh = [];
  hideTip();
  main.replaceChildren(...kids.filter((k): k is Node | string => !!k));
  main.classList.remove('busy');
}

// ---------- session cards ----------
function sessionCard(x: any, o: { lead?: Kid; quote?: string; badges?: Kid[]; acts?: Kid[] } = {}): HTMLElement {
  const open = () => post({ type: 'open', id: x.id, turn: x.turn });
  const title = btn('session-title', x.title, open);
  return el('article', 'session', o.lead, el('div', 'session-main', title,
    o.quote ? el('blockquote', '', o.quote) : x.opening ? el('p', 'opening', x.opening) : undefined,
    el('div', 'meta', el('span', '', el('i', `dot ${srcClass(x.source)}`), x.sourceLabel), x.workspace && el('span', '', x.workspace), el('span', '', x.when), el('span', '', L.categories[x.category]), ...(o.badges ?? []))),
  el('div', 'session-acts', ...(o.acts ?? []), btn('ghost icon-only', '', open, 'open', L.openChat), btn('ghost', L.resume, () => post({ type: 'resume', id: x.id }), 'play')));
}

let drawerTitle = '';
let returnTo: HTMLElement | null = null;
function slice(kind: string, value: string, title: string): void {
  drawerTitle = title;
  returnTo = document.activeElement as HTMLElement | null;
  post({ type: 'slice', days: S.days, source: S.source, kind, value });
}
function closeDrawer(): void {
  if (!drawer.classList.contains('on')) return;
  drawer.classList.remove('on');
  scrim.classList.remove('on');
  drawer.setAttribute('aria-hidden', 'true');
  drawer.inert = true;
  returnTo?.focus?.();
}
addEventListener('keydown', (e) => e.key === 'Escape' && closeDrawer());
function openDrawer(m: any): void {
  hideTip();
  const x = btn('ghost icon-only', '', closeDrawer, 'close', L.close);
  drawer.replaceChildren(el('header', '', el('div', '', el('h2', '', drawerTitle), el('p', '', m.total === 1 ? L.chats1 : fmt(L.chatsN, nf.format(m.total)))), x), el('div', 'list', ...m.items.map((i: any) => sessionCard(i))), m.total > m.items.length && el('p', 'muted', fmt(L.more100, m.items.length, nf.format(m.total))) || '');
  drawer.classList.add('on');
  scrim.classList.add('on');
  drawer.setAttribute('aria-hidden', 'false');
  drawer.inert = false;
  x.focus();
}

// ---------- views ----------
function renderOverview(m: any): void {
  const d = m.data;
  S.open = m.open;
  renderShell();
  if (!d.totals.prompts) return paint(m.pending ? el('p', 'note', fmt(L.computing, nf.format(m.pending))) : undefined, empty('overview', L.emptyPeriod, L.emptyPeriodSub), Object.keys(d.calendar).length ? calendar(d.calendar, d.to) : undefined);
  const tokens = d.totals.tokensIn + d.totals.tokensOut;
  const g = d.gauges;
  const hero = el('section', 'card hero', el('div', 'hero-text', el('span', 'eyebrow', L.promptsSent), countUp(el('div', 'hero-num'), d.totals.prompts, n0), delta(d.totals.prompts, d.previous?.prompts)), spark(d.activity.buckets.map((b: any) => b.total)));
  const gauges = el('section', 'card gauges', gauge(L.activeDays, g.activeDays, g.periodDays, fmt(L.ofDays, nf.format(g.activeDays), nf.format(g.periodDays)), 'g1'), gauge(L.closed, g.closed, g.closable, fmt(L.ofChats, nf.format(g.closed), nf.format(g.closable)), 'g2'), gauge(L.commandsOk, g.commandsOk, g.commandsTotal, fmt(L.ofCommands, nf.format(g.commandsOk), nf.format(g.commandsTotal)), 'g3'));
  const tiles = el('section', 'tiles',
    tile(L.sessions, d.totals.sessions, delta(d.totals.sessions, d.previous?.sessions), 'similar'),
    tile(L.tokens, tokens, tokens ? `${fmt(L.inOut, n0(d.totals.tokensIn), n0(d.totals.tokensOut))}${d.totals.tokensEstimated ? ` · ${L.estimated}` : ''}` : L.noData, 'devops'),
    tile(L.projects, d.totals.projects, d.projects[0] && fmt(L.mostly, d.projects[0].name), 'docs'),
    tile(L.filesEdited, d.totals.files, fmt(L.edits, nf.format(d.totals.edits)), 'edit'),
    tile(L.streak, d.streak.current, fmt(L.best, nf.format(d.streak.longest)), 'flame'));
  const money = (v: number) => m.currency + nf.format(Math.round(v * 100) / 100);
  const costs = d.costs
    ? bars('wide', `${L.costs}: ${money(d.costs.total)}`, L.costsSub, d.costs.byModel, money, d.costs.unpriced.length ? el('p', 'muted small', fmt(L.unpriced, d.costs.unpriced.join(', '))) : undefined)
    : undefined;
  paint(
    m.pending ? el('p', 'note', fmt(L.computing, nf.format(m.pending))) : undefined,
    el('div', 'grid',
      hero, gauges, tiles,
      m.open ? el('section', 'banner', icon('unfinished'), el('span', '', m.open === 1 ? L.openCount1 : fmt(L.openCount, nf.format(m.open))), btn('ghost', L.see, () => go('unfinished'))) : undefined,
      activity(d.activity),
      bars('half', L.typeOfWork, L.typeSub, d.categories.map((c: any) => ({ ...c, name: L.categories[c.name], ic: c.name, onclick: () => slice('category', c.name, L.categories[c.name]) }))),
      el('div', 'half stack', punch(d.punch, d.peak), tools(d.sources)),
      calendar(d.calendar, d.to),
      bars('half', L.models, L.modelsSub, d.models.map((x: any) => ({ ...x, onclick: () => slice('model', x.name, x.name) }))),
      bars('half', L.topProjects, L.topProjectsSub, d.projects.map((x: any) => ({ ...x, hint: x.key, onclick: () => slice('project', x.key, x.name) }))),
      bars('half', L.topFiles, L.topFilesSub, d.files.map((x: any) => ({ ...x, name: base(x.name), hint: x.name, onclick: () => { go('files'); S.file = x.key; request(); } }))),
      bars('half', L.longest, L.longestSub, d.longest.map((x: any) => ({ name: x.title, value: x.prompts, sessions: 1, onclick: () => post({ type: 'open', id: x.id }) }))),
      costs),
    costs ? undefined : el('p', 'foot', btn('link', L.setPrices, () => post({ type: 'settings', query: 'chattrail.costs' }))));
  animate = false; // live refreshes do not replay the entrance
}

let lastUnfinished: any;
function renderUnfinished(m: any): void {
  lastUnfinished = m;
  S.open = m.total;
  renderShell();
  if (!m.items.length) return paint(empty('check', L.noUnfinished, fmt(L.noUnfinishedSub, m.days), btn('ghost', L.changeDays, () => post({ type: 'settings', query: 'chattrail.unfinished' }))));
  const counts = new Map<string, number>();
  for (const x of m.items) for (const r of x.reasons) counts.set(r, (counts.get(r) ?? 0) + 1);
  if (S.reason && !counts.has(S.reason)) S.reason = '';
  const chip = (v: string, text: string, n: number) => { const b = btn(`chip${S.reason === v ? ' on' : ''}`, text, () => { S.reason = v; renderUnfinished(lastUnfinished); }); b.append(el('em', '', String(n))); b.setAttribute('aria-pressed', String(S.reason === v)); return b; };
  paint(el('div', 'chips', chip('', L.all, m.items.length), ...[...counts].sort((a, b) => b[1] - a[1]).map(([r, n]) => chip(r, L.reasons[r], n))),
    el('div', 'list', ...m.items.filter((x: any) => !S.reason || x.reasons.includes(S.reason)).map((x: any) => sessionCard(x, {
      quote: x.snippet, badges: x.reasons.map((r: string) => el('span', `reason r-${r}`, L.reasons[r])), acts: [btn('ghost', L.done, () => post({ type: 'resolve', id: x.id }), 'check')],
    }))),
    m.total > m.items.length && el('p', 'muted', fmt(L.more100, m.items.length, nf.format(m.total))));
}

function renderRecap(m: any): void {
  const r = m.data;
  if (!r.sessions) return paint(empty('recap', L.recapEmpty, L.recapEmptySub));
  const span = r.from === r.to ? date(r.from, { weekday: 'long', day: 'numeric', month: 'long' }) : `${date(r.from, { day: 'numeric', month: 'long' })} – ${date(r.to, { day: 'numeric', month: 'long' })}`;
  paint(el('section', 'card recap-head', el('div', '', el('span', 'eyebrow', L.ranges[m.range]), el('h2', 'big', span)),
    el('div', 'recap-nums', ...[[r.sessions, L.chats], [r.prompts, lower(L.prompts)], [r.files, lower(L.filesEdited)]].map(([v, l]) => el('div', '', el('b', '', n0(v as number)), el('span', 'muted', l as string)))),
    el('div', 'recap-acts', btn('primary', L.copy, () => post({ type: 'recapAction', action: 'copy', range: m.range }), 'copy'), btn('ghost', L.openMd, () => post({ type: 'recapAction', action: 'open', range: m.range }), 'files'))),
  ...r.projects.map((p: any) => el('section', 'card recap-project', el('header', '', el('h2', '', p.name || L.noProject), el('span', 'muted', `${nf.format(p.prompts)} ${lower(L.prompts)}`)),
    el('ul', '', ...p.items.map((i: any) => el('li', '', el('span', 'cat', icon(i.category)), el('div', '', btn('session-title', i.title, () => post({ type: 'open', id: i.id })), i.note && el('p', 'opening', i.note),
      el('div', 'meta', el('span', '', el('i', `dot ${srcClass(i.source)}`), label(i.source)), el('span', '', L.categories[i.category]), ...i.files.slice(0, 3).map((f: string) => el('code', '', base(f))), i.files.length > 3 && el('span', '', `+${i.files.length - 3}`), i.unfinished && el('span', 'reason', L.stillOpen)))))))));
}

function ring(score: number): HTMLElement {
  const R = 18;
  const C = 2 * Math.PI * R;
  const e = el('div', 'ring', svg('svg', { viewBox: '0 0 44 44', 'aria-hidden': 'true' }, svg('circle', { cx: 22, cy: 22, r: R, class: 'track' }), svg('circle', { cx: 22, cy: 22, r: R, class: 'val', 'stroke-dasharray': `${(C * score) / 100} ${C}`, transform: 'rotate(-90 22 22)' })), el('b', '', `${score}%`));
  e.title = `${score}% ${L.match}`;
  return e;
}
function mark(text: string, terms: string[]): DocumentFragment {
  const f = document.createDocumentFragment();
  const re = new RegExp(`(${terms.map((t) => t.slice(0, Math.max(4, t.length - 2)).replace(/[^\p{L}\p{N}_]/gu, '')).filter(Boolean).map((t) => `${t}[\\p{L}\\p{N}_]*`).join('|') || '$^'})`, 'giu');
  text.split(re).forEach((s, i) => f.append(i % 2 ? el('mark', '', s) : s));
  return f;
}
function renderSimilar(m: any): void {
  const input = el('textarea');
  input.rows = 2;
  input.placeholder = L.similarPlaceholder;
  input.setAttribute('aria-label', L.similarPlaceholder);
  input.value = S.text;
  const run = () => { S.text = input.value.trim(); S.similarId = undefined; request(); };
  input.onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); run(); } };
  paint(el('form', 'ask card', input, btn('primary', L.search, run, 'search')),
    m && S.similarId && el('p', 'result-title', fmt(L.similarTo, S.similarTitle ?? '')),
    !m ? empty('similar', L.similarIntro, L.similarIntroSub)
      : !m.items.length ? empty('feature', L.noSimilar, L.noSimilarSub)
        : el('div', 'list', ...m.items.map((x: any) => {
          const c = sessionCard(x, { lead: ring(x.score), quote: ' ' });
          c.querySelector('blockquote')!.replaceChildren(mark(x.snippet, x.terms));
          return c;
        })));
  if (!m || !S.similarId) input.focus();
}

function renderFiles(m: any): void {
  if (!m.items.length) return paint(empty('files', L.noFiles, L.noFilesSub));
  const list = el('div', 'file-list card');
  const draw = () => {
    const q = S.filter.toLowerCase();
    const xs = m.items.filter((f: any) => !q || f.path.toLowerCase().includes(q)).slice(0, 200);
    list.replaceChildren(...xs.map((f: any) => {
      const b = btn('file-row', '', () => { S.file = f.path; request(); });
      b.append(icon('files'), el('span', 'file-name', el('b', '', base(f.path)), el('span', 'muted', dir(f.path))), el('span', 'num', f.sessions === 1 ? L.chats1 : fmt(L.chatsN, nf.format(f.sessions))), el('span', 'num muted', f.edits === 1 ? L.edits1 : fmt(L.edits, nf.format(f.edits))));
      b.title = f.path;
      return b;
    }));
  };
  const input = searchBox(L.filterFiles, (v) => { S.filter = v; draw(); });
  draw();
  paint(el('div', 'toolbar', input, el('span', 'muted', fmt(L.filesCount, nf.format(m.total)))), list);
}
function searchBox(ph: string, on: (v: string) => void): HTMLElement {
  const i = el('input');
  i.type = 'search';
  i.placeholder = ph;
  i.setAttribute('aria-label', ph);
  i.value = S.filter;
  i.oninput = () => on(i.value.trim());
  return el('label', 'searchbox', icon('search'), i);
}
function renderFile(m: any): void {
  const total = m.items.reduce((a: number, x: any) => a + x.edits, 0);
  paint(btn('link back', L.allFiles, () => { S.file = undefined; request(); }, 'back'),
    el('section', 'card file-head', el('span', 'cat', icon('files')), el('div', '', el('h2', 'big', base(m.file)), el('p', 'muted', dir(m.file))), el('div', 'recap-nums', el('div', '', el('b', '', n0(m.items.length)), el('span', 'muted', L.chats)), el('div', '', el('b', '', n0(total)), el('span', 'muted', L.editsWord))), btn('ghost', L.openFile, () => post({ type: 'openFile', path: m.file }), 'open')),
    m.items.length ? el('div', 'timeline', ...m.items.map((x: any) => sessionCard(x, { lead: el('i', `node ${srcClass(x.source)}`), badges: [el('span', 'pill', x.edits === 1 ? L.edits1 : fmt(L.edits, nf.format(x.edits)))] }))) : empty('files', L.fileNoChats, L.fileNoChatsSub));
}

let lastPrompts: any = { items: [], suggestions: [] };
let editing: { id?: string } | undefined;
function editPrompt(p?: any, text = ''): void {
  const title = el('input');
  title.placeholder = title.ariaLabel = L.promptTitle;
  title.value = p?.title ?? '';
  const body = el('textarea');
  body.rows = 7;
  body.placeholder = body.ariaLabel = L.promptText;
  body.value = p?.text ?? text;
  const tags = el('input');
  tags.placeholder = tags.ariaLabel = L.promptTags;
  tags.value = p?.tags?.join(', ') ?? '';
  editing = { id: p?.id };
  const close = () => { editing = undefined; renderPrompts(lastPrompts); };
  const save = () => {
    if (!body.value.trim()) return body.focus();
    editing = undefined;
    post({ type: 'promptSave', id: p?.id, title: title.value.trim().slice(0, 200), text: body.value, tags: tags.value.split(',').map((x) => x.trim()).filter(Boolean).slice(0, 20) });
  };
  paint(el('section', 'card editor', title, body, tags, el('div', 'row', btn('primary', L.save, save, 'check'), btn('ghost', L.cancel, close))));
  (p ? body : title).focus();
}
function promptText(text: string): DocumentFragment {
  const f = document.createDocumentFragment();
  text.split(/(\{\{[^{}]+\}\})/).forEach((s, i) => f.append(i % 2 ? el('span', 'var', s.slice(2, -2).trim()) : s));
  return f;
}
function renderPrompts(m: any): void {
  lastPrompts = m;
  if (editing) return; // never discard what is being typed
  const grid = el('div', 'prompt-grid');
  const draw = () => {
    const q = S.filter.toLowerCase();
    grid.replaceChildren(...m.items.filter((p: any) => !q || `${p.title} ${p.text} ${p.tags.join(' ')}`.toLowerCase().includes(q)).map((p: any) => {
      const body = el('pre');
      body.append(promptText(p.text));
      const fav = btn(`ghost icon-only fav${p.favorite ? ' on' : ''}`, '', () => post({ type: 'promptFavorite', id: p.id }), 'star', L.favorite);
      fav.setAttribute('aria-pressed', String(p.favorite));
      return el('article', 'card prompt', el('header', '', el('h2', '', p.title), fav), body, el('div', 'meta', ...p.tags.map((t: string) => el('span', 'pill', `#${t}`)), p.uses > 0 && el('span', '', p.uses === 1 ? L.used1 : fmt(L.used, nf.format(p.uses)))),
        el('div', 'row', btn('primary', L.use, () => post({ type: 'promptUse', id: p.id }), 'play'), btn('ghost icon-only', '', () => editPrompt(p), 'edit', L.edit), btn('ghost icon-only', '', () => post({ type: 'promptDelete', id: p.id }), 'trash', L.del)));
    }));
  };
  draw();
  paint(m.items.length ? el('div', 'toolbar', searchBox(L.filterPrompts, (v) => { S.filter = v; draw(); }), el('span', 'muted', m.items.length === 1 ? L.prompts1 : fmt(L.promptsN, nf.format(m.items.length)))) : empty('prompts', L.noPrompts, L.noPromptsSub), grid,
    m.suggestions.length > 0 && el('section', 'suggest', el('h2', '', L.suggestions), el('p', 'muted', L.suggestionsSub), el('div', 'list', ...m.suggestions.map((s: any) => el('article', 'session', el('div', 'session-main', el('p', 'prompt-line', s.text), el('div', 'meta', el('span', '', fmt(L.usedSessions, nf.format(s.sessions))))), el('div', 'session-acts', btn('ghost', L.saveIt, () => editPrompt(undefined, s.text), 'plus')))))));
}

// ---------- messages ----------
addEventListener('message', (e) => {
  const m = e.data;
  switch (m.type) {
    case 'init': S.sources = m.sources; if (S.source && !S.sources.some((s) => s.id === S.source)) S.source = ''; renderShell(); break;
    case 'show': {
      const p = m.params ?? {};
      editing = undefined;
      go(m.view);
      if (p.range) S.range = p.range;
      if (m.view === 'files') S.file = p.file;
      if (m.view === 'similar') { S.text = p.text ?? ''; S.similarId = p.sessionId; S.similarTitle = p.title; }
      renderShell();
      request();
      break;
    }
    case 'refresh':
      // these two hold what the user is typing
      if (S.view === 'overview' || S.view === 'unfinished' || S.view === 'recap') request();
      break;
    case 'demoScroll': scrollTo({ top: m.y, behavior: 'smooth' }); break; // recorded demos
    case 'overview': if (S.view === 'overview') renderOverview(m); break;
    case 'slice': openDrawer(m); break;
    case 'unfinished': if (S.view === 'unfinished') renderUnfinished(m); break;
    case 'recap': if (S.view === 'recap' && m.range === S.range) renderRecap(m); break;
    case 'similar': if (S.view === 'similar') renderSimilar(m); break;
    case 'files': if (S.view === 'files' && !S.file) renderFiles(m); break;
    case 'file': if (S.view === 'files' && S.file === m.file) renderFile(m); break;
    case 'prompts': if (S.view === 'prompts') renderPrompts(m); break;
  }
});
renderShell();
post({ type: 'ready' });
export {};
