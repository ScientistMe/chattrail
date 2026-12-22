// Interface language (NFR-UX-001). vscode-free; src/ui/l10n.ts reads the setting and the bundles.
export const LANGUAGES = ['en', 'it', 'es', 'fr', 'de', 'zh-cn', 'hi'] as const;
export type Language = (typeof LANGUAGES)[number];

/** `auto` follows VS Code; a language ChatTrail does not have falls back to English. */
export function pickLanguage(setting: string, editor: string): Language {
  const l = (setting && setting !== 'auto' ? setting : editor || 'en').toLowerCase();
  const exact = LANGUAGES.find((x) => x === l);
  if (exact) return exact;
  if (l === 'zh' || l.startsWith('zh-hans') || l === 'zh-sg') return 'zh-cn';
  return LANGUAGES.find((x) => x === l.split('-')[0]) ?? 'en'; // zh-tw is another script: English
}

/** Replaces {0}, {1}… and leaves everything else ({{name}}) alone. */
export function fill(message: string, args: readonly unknown[]): string {
  return message.replace(/\{(\d+)\}/g, (all, i: string) => (Number(i) < args.length ? String(args[Number(i)]) : all));
}
