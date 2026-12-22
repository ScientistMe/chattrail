import * as vscode from 'vscode';
import { locale } from './l10n';

const lang = () => locale();

/** `16-lug-26 14:32` style (FR-SES-002) */
export function shortDateTime(iso: string): string {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  if (/^(zh|ja|ko|hi)/.test(lang())) return d.toLocaleString(lang(), { dateStyle: 'short', timeStyle: 'short' });
  const day = d.toLocaleDateString(lang(), { day: '2-digit' });
  const mon = d.toLocaleDateString(lang(), { month: 'short' }).replace('.', '');
  const yr = d.toLocaleDateString(lang(), { year: '2-digit' });
  const time = d.toLocaleTimeString(lang(), { hour: '2-digit', minute: '2-digit' });
  return `${day}-${mon}-${yr} ${time}`;
}

export function relative(iso: string): string {
  const diff = Date.now() - Date.parse(iso);
  if (diff > 7 * 86_400_000 || isNaN(diff)) return shortDateTime(iso);
  const rtf = new Intl.RelativeTimeFormat(lang(), { numeric: 'auto' });
  const m = Math.round(diff / 60_000);
  if (m < 60) return rtf.format(-m, 'minute');
  const h = Math.round(m / 60);
  if (h < 24) return rtf.format(-h, 'hour');
  return rtf.format(-Math.round(h / 24), 'day');
}

export function bytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export function num(n: number): string {
  return new Intl.NumberFormat(lang()).format(n);
}

export const SOURCE_ICONS: Record<string, string> = {
  claude: 'sparkle',
  codex: 'terminal',
  copilot: 'copilot',
  'copilot-agent': 'copilot',
  continue: 'debug-continue',
  cline: 'robot',
  roo: 'robot',
  kilo: 'robot',
  import: 'cloud-download',
};

export const COLORS = ['red', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink', 'gray'] as const;
export const COLOR_THEME: Record<string, string> = {
  red: 'charts.red', orange: 'charts.orange', yellow: 'charts.yellow', green: 'charts.green',
  blue: 'charts.blue', purple: 'charts.purple', pink: 'terminal.ansiMagenta', gray: 'disabledForeground',
};
