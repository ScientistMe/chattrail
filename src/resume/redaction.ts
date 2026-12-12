// FR-RES-055 secret redaction (regex + entropy). Pattern set is extensible via `chattrail.redaction.patterns`.
export interface RedactionResult {
  text: string;
  count: number;
  kinds: Record<string, number>;
}

export const DEFAULT_PATTERNS: { name: string; re: string }[] = [
  { name: 'private-key', re: '-----BEGIN [A-Z ]*PRIVATE KEY-----[\\s\\S]*?-----END [A-Z ]*PRIVATE KEY-----' },
  { name: 'anthropic-key', re: 'sk-ant-[A-Za-z0-9_-]{20,}' },
  { name: 'openai-key', re: 'sk-(?:proj-)?[A-Za-z0-9_-]{20,}' },
  { name: 'github-token', re: '(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,}' },
  { name: 'aws-access-key', re: '\\b(?:AKIA|ASIA)[0-9A-Z]{16}\\b' },
  { name: 'google-api-key', re: '\\bAIza[0-9A-Za-z_-]{35}\\b' },
  { name: 'slack-token', re: '\\bxox[abposr]-[A-Za-z0-9-]{10,}' },
  { name: 'stripe-key', re: '\\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{20,}' },
  { name: 'jwt', re: '\\beyJ[A-Za-z0-9_-]{10,}\\.eyJ[A-Za-z0-9_-]{10,}\\.[A-Za-z0-9_-]{10,}' },
  { name: 'connection-string', re: '\\b[a-z][a-z0-9+.-]*://[^\\s:/@]+:[^\\s@/]{3,}@[^\\s]+' },
  {
    name: 'assignment',
    re: '(?:password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key|client[_-]?secret)["\']?\\s*[:=]\\s*["\']?([^\\s"\'`,;]{6,})',
  },
];

const MASK = '***REDACTED***';

function entropy(s: string): number {
  const f = new Map<string, number>();
  for (const c of s) f.set(c, (f.get(c) ?? 0) + 1);
  let e = 0;
  for (const n of f.values()) {
    const p = n / s.length;
    e -= p * Math.log2(p);
  }
  return e;
}

export function redactSecrets(text: string, extra: { name: string; re: string }[] = []): RedactionResult {
  const kinds: Record<string, number> = {};
  let out = text;
  for (const p of [...DEFAULT_PATTERNS, ...extra]) {
    let re: RegExp;
    try {
      re = new RegExp(p.re, 'gi');
    } catch {
      continue;
    }
    out = out.replace(re, (m: string, g1?: unknown) => {
      kinds[p.name] = (kinds[p.name] ?? 0) + 1;
      if (p.name === 'assignment' && typeof g1 === 'string') return m.replace(g1, MASK);
      return MASK;
    });
  }
  // high-entropy tokens (mixed case + digits, >= 32 chars), skipping hex hashes and UUIDs
  out = out.replace(/\b[A-Za-z0-9+/_=-]{32,}\b/g, (m) => {
    if (/^[0-9a-f-]+$/i.test(m) || !/[a-z]/.test(m) || !/[A-Z]/.test(m) || !/\d/.test(m) || m.includes(MASK)) return m;
    if (entropy(m) < 4.5) return m;
    kinds['high-entropy'] = (kinds['high-entropy'] ?? 0) + 1;
    return MASK;
  });
  const count = Object.values(kinds).reduce((a, b) => a + b, 0);
  return { text: out, count, kinds };
}
