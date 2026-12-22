// Usage analytics — FR-AN-001/002/004/005. Pure functions over session rows + facts: no chat text leaves the database.
import type { SessionMetadata, SessionRow } from '../core/model';
import { CATEGORIES, type Category, type EndReason, type SessionFacts } from './facts';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

export interface Prices {
  [model: string]: { input?: number; output?: number };
}
export interface DashboardInput {
  rows: SessionRow[];
  facts: Map<string, SessionFacts>;
  meta: (id: string) => SessionMetadata;
  files: { sessionId: string; path: string; edits: number }[];
}
export interface DashboardOptions {
  /** 0 = all time */
  days: number;
  source?: string;
  now?: number;
  prices?: Prices;
}
export interface Named {
  name: string;
  value: number;
  /** second figure for the tooltip/table (sessions) */
  sessions: number;
  key?: string;
}
export interface DashboardData {
  days: number;
  from: string;
  to: string;
  totals: { sessions: number; prompts: number; responses: number; tokensIn: number; tokensOut: number; tokensEstimated: boolean; projects: number; edits: number; files: number; commands: number };
  /** the period before, same length; undefined for all time */
  previous?: { sessions: number; prompts: number; tokens: number };
  gauges: { activeDays: number; periodDays: number; commandsOk: number; commandsTotal: number; closed: number; closable: number };
  streak: { current: number; longest: number };
  /** prompts per bucket (day, or week for long periods) and source */
  activity: { unit: 'day' | 'week'; buckets: { start: string; bySource: Record<string, number>; total: number }[] };
  /** last 53 weeks, whatever the period: local day → prompts */
  calendar: Record<string, number>;
  /** [weekday 0=Monday][hour] prompts */
  punch: number[][];
  categories: (Named & { name: Category })[];
  sources: Named[];
  models: Named[];
  projects: Named[];
  files: Named[];
  costs?: { total: number; byModel: Named[]; unpriced: string[] };
  longest: { id: string; title: string; prompts: number; source: string }[];
  peak?: { weekday: number; hour: number };
}

const pad = (n: number): string => String(n).padStart(2, '0');
/** local calendar day, YYYY-MM-DD */
export const dayKey = (ms: number): string => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
/** calendar arithmetic, safe across daylight-saving changes */
export const addDays = (key: string, n: number): string => {
  const [y, m, d] = key.split('-').map(Number);
  return dayKey(new Date(y!, m! - 1, d! + n, 12).getTime());
};
const startOf = (key: string): number => {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y!, m! - 1, d!).getTime();
};
const weekday = (key: string): number => (new Date(startOf(key)).getDay() + 6) % 7;

const top = (m: Map<string, Named>, n: number): Named[] => [...m.values()].filter((x) => x.value > 0).sort((a, b) => b.value - a.value || a.name.localeCompare(b.name)).slice(0, n);
const bump = (m: Map<string, Named>, key: string, name: string, value: number, session = 1): void => {
  const e = m.get(key) ?? { name, key, value: 0, sessions: 0 };
  e.value += value;
  e.sessions += session;
  m.set(key, e);
};

/** Price of a model: exact name first, then the longest key contained in the name. */
export function priceOf(model: string, prices: Prices): { input: number; output: number } | undefined {
  const name = model.toLowerCase();
  const key = Object.keys(prices).filter((k) => k && name.includes(k.toLowerCase())).sort((a, b) => b.length - a.length)[0];
  const p = key ? prices[key] : undefined;
  return p ? { input: Number(p.input) || 0, output: Number(p.output) || 0 } : undefined;
}

export function streaks(days: Set<string>, today: string): { current: number; longest: number } {
  let longest = 0;
  for (const d of days) {
    if (days.has(addDays(d, -1))) continue;
    let n = 1;
    while (days.has(addDays(d, n))) n++;
    longest = Math.max(longest, n);
  }
  // a day without chats yet does not break the streak until it is over
  let current = 0;
  for (let d = days.has(today) ? today : addDays(today, -1); days.has(d); d = addDays(d, -1)) current++;
  return { current, longest };
}

export function dashboard(input: DashboardInput, o: DashboardOptions): DashboardData {
  const now = o.now ?? Date.now();
  const today = dayKey(now);
  const rows = input.rows.filter((r) => !input.meta(r.id).hidden && (!o.source || r.source === o.source));
  const fact = (id: string) => input.facts.get(id);
  let first = today;
  for (const r of rows) {
    const h = fact(r.id)?.hours[0]?.[0];
    if (h !== undefined && dayKey(h * HOUR) < first) first = dayKey(h * HOUR);
  }
  const from = o.days ? addDays(today, 1 - o.days) : first;
  const periodDays = Math.round((startOf(today) - startOf(from)) / DAY) + 1;
  const start = startOf(from);
  const prevStart = startOf(addDays(from, -periodDays));
  const unit: 'day' | 'week' = periodDays > 100 ? 'week' : 'day';
  const bucketOf = (day: string): string => (unit === 'day' ? day : addDays(day, -weekday(day)));

  const t = { sessions: 0, prompts: 0, responses: 0, tokensIn: 0, tokensOut: 0, tokensEstimated: false, projects: 0, edits: 0, files: 0, commands: 0 };
  const prev = { sessions: 0, prompts: 0, tokens: 0 };
  const g = { activeDays: 0, periodDays, commandsOk: 0, commandsTotal: 0, closed: 0, closable: 0 };
  const buckets = new Map<string, { start: string; bySource: Record<string, number>; total: number }>();
  for (let d = bucketOf(from); d <= today; d = addDays(d, unit === 'day' ? 1 : 7)) buckets.set(d, { start: d, bySource: {}, total: 0 });
  const calendar: Record<string, number> = {};
  const calFrom = addDays(today, -52 * 7 - weekday(today));
  const punch = Array.from({ length: 7 }, () => new Array<number>(24).fill(0));
  const allDays = new Set<string>();
  const periodDaysSet = new Set<string>();
  const maps = { cat: new Map<string, Named>(), src: new Map<string, Named>(), mod: new Map<string, Named>(), prj: new Map<string, Named>(), cost: new Map<string, Named>() };
  const unpriced = new Set<string>();
  const inPeriod = new Set<string>();
  const longest: DashboardData['longest'] = [];

  for (const r of rows) {
    const f = fact(r.id);
    if (!f) continue;
    let n = 0;
    let before = 0;
    let all = 0;
    for (const [h, c] of f.hours) {
      const ms = h * HOUR;
      const day = dayKey(ms);
      all += c;
      allDays.add(day);
      if (day >= calFrom) calendar[day] = (calendar[day] ?? 0) + c;
      if (ms >= prevStart && ms < start) before += c;
      if (ms < start) continue;
      n += c;
      periodDaysSet.add(day);
      punch[weekday(day)]![new Date(ms).getHours()]! += c;
      const b = buckets.get(bucketOf(day));
      if (b) {
        b.total += c;
        b.bySource[r.source] = (b.bySource[r.source] ?? 0) + c;
      }
    }
    // a long session spans periods: its tokens and edits are shared out by prompts
    const tin = r.stats.tokensIn ?? 0;
    const tout = r.stats.tokensOut ?? 0;
    if (before) {
      prev.sessions++;
      prev.prompts += before;
      prev.tokens += ((tin + tout) * before) / all;
    }
    if (!n) continue;
    const share = n / all;
    inPeriod.add(r.id);
    t.sessions++;
    t.prompts += n;
    t.responses += Math.round(r.stats.responseCount * share);
    t.tokensIn += tin * share;
    t.tokensOut += tout * share;
    if (r.stats.tokensEstimated && tin + tout > 0) t.tokensEstimated = true;
    t.edits += Math.round(f.edits * share);
    t.commands += Math.round(f.commands * share);
    g.commandsTotal += f.commandsDone;
    g.commandsOk += f.commandsDone - f.commandsFailed;
    g.closable++;
    if (!isUnfinished(f, input.meta(r.id))) g.closed++;
    bump(maps.cat, f.category, f.category, n);
    bump(maps.src, r.source, r.source, n);
    if (r.workspace) bump(maps.prj, r.workspace.path, r.workspace.name, n);
    const answers = Object.values(f.models).reduce((a, b) => a + b, 0);
    for (const [m, c] of Object.entries(f.models)) {
      const ms = c / answers;
      bump(maps.mod, m, m, Math.max(1, Math.round(c * share)));
      if (!tin && !tout) continue;
      const p = o.prices && priceOf(m, o.prices);
      if (p) bump(maps.cost, m, m, ((tin * p.input + tout * p.output) / 1e6) * ms * share);
      else unpriced.add(m);
    }
    longest.push({ id: r.id, title: input.meta(r.id).customTitle ?? r.title, prompts: n, source: r.source });
  }
  t.tokensIn = Math.round(t.tokensIn);
  t.tokensOut = Math.round(t.tokensOut);
  t.projects = maps.prj.size;
  g.activeDays = periodDaysSet.size;

  const files = new Map<string, Named>();
  for (const e of input.files) if (inPeriod.has(e.sessionId)) bump(files, e.path, e.path, e.edits);
  t.files = files.size;

  let peak: DashboardData['peak'];
  let max = 0;
  punch.forEach((hs, w) => hs.forEach((v, h) => { if (v > max) [max, peak] = [v, { weekday: w, hour: h }]; }));

  return {
    days: o.days,
    from,
    to: today,
    totals: t,
    previous: o.days ? { ...prev, tokens: Math.round(prev.tokens) } : undefined,
    gauges: g,
    streak: streaks(allDays, today),
    activity: { unit, buckets: [...buckets.values()] },
    calendar,
    punch,
    categories: top(maps.cat, CATEGORIES.length) as DashboardData['categories'],
    sources: top(maps.src, 20),
    models: top(maps.mod, 8),
    projects: top(maps.prj, 8),
    files: top(files, 10),
    costs: maps.cost.size ? { total: [...maps.cost.values()].reduce((a, c) => a + c.value, 0), byModel: top(maps.cost, 8), unpriced: [...unpriced] } : undefined,
    longest: longest.sort((a, b) => b.prompts - a.prompts).slice(0, 5),
    peak,
  };
}

// ---------- drill-down ----------
export type Slice = { kind: 'day' | 'week' | 'category' | 'source' | 'project' | 'model'; value: string };

/** Sessions behind a mark of the dashboard, newest first. */
export function sessionsIn(input: DashboardInput, o: DashboardOptions, s: Slice): SessionRow[] {
  const now = o.now ?? Date.now();
  const inDays = s.kind === 'day' || s.kind === 'week';
  const from = inDays ? s.value : o.days ? addDays(dayKey(now), 1 - o.days) : '';
  const to = s.kind === 'day' ? s.value : s.kind === 'week' ? addDays(s.value, 6) : '9';
  return input.rows
    .filter((r) => {
      const f = input.facts.get(r.id);
      if (!f || input.meta(r.id).hidden || (o.source && r.source !== o.source)) return false;
      if (s.kind === 'category' && f.category !== s.value) return false;
      if (s.kind === 'source' && r.source !== s.value) return false;
      if (s.kind === 'project' && r.workspace?.path !== s.value) return false;
      if (s.kind === 'model' && !f.models[s.value]) return false;
      return f.hours.some(([h]) => { const d = dayKey(h * HOUR); return d >= from && d <= to; });
    })
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

// ---------- unfinished chats ----------
export function isUnfinished(f: SessionFacts | undefined, m: SessionMetadata): boolean {
  if (m.hidden || m.status === 'resolved') return false;
  return m.status === 'revisit' || !!f?.end;
}

export interface Unfinished {
  row: SessionRow;
  reasons: (EndReason | 'revisit')[];
  snippet: string;
  turn?: number;
}

export function unfinished(input: Pick<DashboardInput, 'rows' | 'facts' | 'meta'>, o: { maxAgeDays: number; now?: number }): Unfinished[] {
  const since = o.maxAgeDays ? new Date((o.now ?? Date.now()) - o.maxAgeDays * DAY).toISOString() : '';
  return input.rows
    .filter((r) => isUnfinished(input.facts.get(r.id), input.meta(r.id)) && (r.updatedAt >= since || input.meta(r.id).status === 'revisit'))
    .map((row) => {
      const end = input.facts.get(row.id)?.end;
      const revisit = input.meta(row.id).status === 'revisit';
      return { row, reasons: [...(revisit ? (['revisit'] as const) : []), ...(end?.reasons ?? [])], snippet: end?.snippet ?? '', turn: end?.turn };
    })
    .sort((a, b) => b.row.updatedAt.localeCompare(a.row.updatedAt));
}

// ---------- recap ----------
export type RecapRange = 'today' | 'yesterday' | 'week' | 'lastWeek' | 'last30';

export function recapDays(range: RecapRange, now = Date.now()): { from: string; to: string } {
  const today = dayKey(now);
  const monday = addDays(today, -weekday(today));
  switch (range) {
    case 'today': return { from: today, to: today };
    case 'yesterday': return { from: addDays(today, -1), to: addDays(today, -1) };
    case 'week': return { from: monday, to: today };
    case 'lastWeek': return { from: addDays(monday, -7), to: addDays(monday, -1) };
    case 'last30': return { from: addDays(today, -29), to: today };
  }
}

export interface RecapItem {
  id: string;
  title: string;
  source: string;
  category: Category;
  prompts: number;
  files: string[];
  unfinished: boolean;
  note?: string;
}
export interface Recap {
  from: string;
  to: string;
  sessions: number;
  prompts: number;
  files: number;
  projects: { name: string; path?: string; prompts: number; items: RecapItem[] }[];
}

export function recap(input: DashboardInput, range: RecapRange, now = Date.now()): Recap {
  const { from, to } = recapDays(range, now);
  const files = new Map<string, string[]>();
  for (const e of input.files) files.set(e.sessionId, [...(files.get(e.sessionId) ?? []), e.path]);
  const projects = new Map<string, Recap['projects'][number]>();
  const touched = new Set<string>();
  let sessions = 0;
  let prompts = 0;
  for (const r of input.rows) {
    const f = input.facts.get(r.id);
    const m = input.meta(r.id);
    if (!f || m.hidden) continue;
    const n = f.hours.reduce((a, [h, c]) => { const d = dayKey(h * HOUR); return d >= from && d <= to ? a + c : a; }, 0);
    if (!n) continue;
    sessions++;
    prompts += n;
    const fs = files.get(r.id) ?? [];
    fs.forEach((x) => touched.add(x));
    const key = r.workspace?.path ?? '';
    const p = projects.get(key) ?? { name: r.workspace?.name ?? '', path: r.workspace?.path, prompts: 0, items: [] };
    p.prompts += n;
    p.items.push({ id: r.id, title: m.customTitle ?? r.title, source: r.source, category: f.category, prompts: n, files: fs, unfinished: isUnfinished(f, m), note: m.description?.split('\n')[0] });
    projects.set(key, p);
  }
  const list = [...projects.values()].sort((a, b) => b.prompts - a.prompts);
  list.forEach((p) => p.items.sort((a, b) => b.prompts - a.prompts));
  return { from, to, sessions, prompts, files: touched.size, projects: list };
}

export interface RecapStrings {
  title: string;
  totals: string;
  noProject: string;
  open: string;
  files: (n: number) => string;
  category: (c: Category) => string;
}

export function recapMarkdown(r: Recap, s: RecapStrings): string {
  const base = (p: string) => p.split(/[\\/]/).pop()!;
  const out = [`# ${s.title}`, '', s.totals, ''];
  for (const p of r.projects) {
    out.push(`## ${p.name || s.noProject}`, '');
    for (const i of p.items) {
      out.push(`- **${i.title.replace(/([*_`[\]])/g, '\\$1')}** (${s.category(i.category)})${i.unfinished ? ` — _${s.open}_` : ''}`);
      if (i.note) out.push(`  - ${i.note}`);
      if (i.files.length) out.push(`  - ${s.files(i.files.length)}: ${i.files.slice(0, 5).map((x) => '`' + base(x) + '`').join(', ')}${i.files.length > 5 ? '…' : ''}`);
    }
    out.push('');
  }
  return out.join('\n').trimEnd() + '\n';
}
