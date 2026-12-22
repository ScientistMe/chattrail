import * as fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { fill, LANGUAGES, pickLanguage } from '../../src/core/language';

const read = (f: string): Record<string, string> => JSON.parse(fs.readFileSync(f, 'utf8'));
// what a translation must keep: {0}, {{…}}, $(icon), `code`, command links, setting names
const marks = (s: string) => [...s.matchAll(/\{\d+\}|\{\{|\$\([\w-]+\)|`[^`]*`|\]\(command:[^)]*\)|chattrail\.[\w.]+|\n/g)].map((m) => m[0]).sort();

describe('translations (NFR-UX-001)', () => {
  const src = new Set<string>();
  for (const f of fs.readdirSync('src', { recursive: true }) as string[]) {
    if (!f.endsWith('.ts') || f.includes('webview')) continue;
    for (const m of fs.readFileSync(`src/${f}`, 'utf8').matchAll(/\bt\(\s*'((?:\\'|[^'])*)'/g)) src.add(m[1]!.replace(/\\'/g, "'").replace(/\\n/g, '\n'));
  }
  const nls = read('package.nls.json');
  for (const l of LANGUAGES.filter((x) => x !== 'en')) {
    it(`${l}: complete, with the same placeholders`, () => {
      const b = read(`l10n/bundle.l10n.${l}.json`);
      expect([...src].filter((k) => !b[k]?.trim())).toEqual([]);
      expect(Object.keys(b).filter((k) => !src.has(k))).toEqual([]);
      for (const [k, v] of Object.entries(b)) expect(marks(v), k).toEqual(marks(k));
      const n = read(`package.nls.${l}.json`);
      expect(Object.keys(n).sort()).toEqual(Object.keys(nls).sort());
      for (const [k, v] of Object.entries(n)) if (!k.startsWith('cfg.')) expect(marks(v), k).toEqual(marks(nls[k]!));
        else for (const c of marks(nls[k]!)) expect(v, k).toContain(c);
    });
  }
  it('picks the language', () => {
    expect(pickLanguage('auto', 'it')).toBe('it');
    expect(pickLanguage('auto', 'es-MX')).toBe('es');
    expect(pickLanguage('auto', 'zh-cn')).toBe('zh-cn');
    expect(pickLanguage('auto', 'zh-Hans')).toBe('zh-cn');
    expect(pickLanguage('auto', 'zh-tw')).toBe('en');
    expect(pickLanguage('auto', 'ja')).toBe('en');
    expect(pickLanguage('hi', 'it')).toBe('hi');
  });
  it('fills arguments only', () => {
    expect(fill('{1} of {0}, {{name}} {2}', ['a', 0])).toBe('0 of a, {{name}} {2}');
  });
});
