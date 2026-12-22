// Translated strings. Not vscode.l10n: VS Code has no Hindi, and the language can differ from the editor's (chattrail.language).
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { fill, pickLanguage, type Language } from '../core/language';

let current: { lang: Language; locale: string; strings: Record<string, string> } | undefined;

function load() {
  const setting = vscode.workspace.getConfiguration('chattrail').get('language', 'auto');
  const lang = pickLanguage(setting, vscode.env.language);
  let strings: Record<string, string> = {};
  if (lang !== 'en') {
    try {
      strings = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'l10n', `bundle.l10n.${lang}.json`), 'utf8'));
    } catch {
      /* English source strings */
    }
  }
  return { lang, locale: setting === 'auto' ? vscode.env.language || 'en' : lang, strings };
}
const get = () => (current ??= load());

/** The English text is the key; read once per window. */
export function t(message: string, ...args: (string | number | boolean)[]): string {
  return fill(get().strings[message] ?? message, args);
}
/** for Intl: dates and numbers */
export const locale = (): string => get().locale;

/** True when the setting now asks for another language than the one in use. */
export function languageChanged(): boolean {
  return load().lang !== get().lang;
}
