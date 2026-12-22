// Generates a SYNTHETIC demo library (invented conversations, never real chats) for screenshots/GIFs.
// Usage: node scripts/demo/make-demo-data.mjs <outDir>
//   <outDir>/claude/projects/<slug>/<id>.jsonl   (CLAUDE_CONFIG_DIR)
//   <outDir>/codex/sessions/YYYY/MM/DD/rollout-*.jsonl (CODEX_HOME)
// Copilot / Continue / Cline come from test/fixtures (also synthetic).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const out = path.resolve(process.argv[2] ?? 'demo-data');
const root = path.resolve(import.meta.dirname, '..', '..');
fs.rmSync(out, { recursive: true, force: true });

const H = 3_600_000;
const D = 24 * H;
const now = Date.now();
const iso = (ms) => new Date(ms).toISOString();
const uuid = (n) => `d${String(n).padStart(7, '0')}-de70-4a5e-8c1a-${crypto.createHash('md5').update(String(n)).digest('hex').slice(0, 12)}`;

/** @type {{ws:string, branch:string, ago:number, model:string, turns:[string,string][]}[]} */
const claude = [
  {
    ws: '/demo/shop-api', branch: 'feat/rate-limit', ago: 0.4 * H, model: 'claude-opus-4-6', title: 'API rate limiting with Redis',
    turns: [
      ['Add rate limiting to the public API. Anonymous clients should get 60 requests per minute, API keys 600.',
        "I'll use a **token bucket** per client stored in Redis, so limits hold across all API instances.\n\n```ts\nexport async function takeToken(key: string, capacity: number, refillPerSec: number) {\n  const [tokens] = await redis.eval(TOKEN_BUCKET_LUA, 1, key, capacity, refillPerSec, Date.now());\n  return Number(tokens) >= 0;\n}\n```\n\nRequests over the limit get `429 Too Many Requests` with a `Retry-After` header."],
      ['What happens if Redis is down?',
        'The middleware **fails open**: if Redis does not answer within 50 ms we let the request through and log a warning. Rate limiting is protection, not authorization, so availability wins.'],
      ['Add tests for the 429 response and the Retry-After header.',
        "Added `rateLimit.test.ts` with fake timers:\n\n- 60 anonymous requests pass, the 61st returns **429**\n- `Retry-After` is the seconds until the next token\n- API keys use the 600/min bucket\n\nAll 14 tests pass."],
      ['Document the limits in the README.', 'Added a **Rate limits** section with the table of limits, the headers (`X-RateLimit-Remaining`, `Retry-After`) and how to request a higher quota.'],
    ],
  },
  {
    ws: '/demo/web-app', branch: 'fix/flaky-checkout', ago: 20 * H, model: 'claude-sonnet-4-6',
    turns: [
      ['The checkout e2e test fails about once every ten runs in CI. Can you find out why?',
        'The test clicks **Pay** before the shipping quote request finishes, so the total is sometimes stale. It is a race, not a backend bug.\n\n```ts\nawait Promise.all([\n  page.waitForResponse((r) => r.url().includes(\'/api/shipping-quote\') && r.ok()),\n  page.getByLabel(\'Postcode\').fill(\'20121\'),\n]);\n```'],
      ['Should we just add retries in Playwright?', 'Retries would hide the race. Waiting for the response makes the test deterministic; I ran it **200 times** locally with no failure.'],
      ['Great, also check the coupon test.', 'Same pattern there: it now waits for `/api/coupons/validate`. Both specs are stable.'],
    ],
  },
  {
    ws: '/demo/shop-api', branch: 'feat/oauth-pkce', ago: 2.2 * D, model: 'claude-opus-4-6', title: 'OAuth 2.1 PKCE migration',
    turns: [
      ['Migrate our login to OAuth 2.1 with PKCE. The mobile app is a public client.',
        'Plan:\n\n1. Authorization endpoint requires `code_challenge` (S256 only)\n2. Token endpoint verifies `code_verifier`\n3. Refresh tokens rotate on every use\n4. Remove the implicit flow\n\nI will start from the authorization endpoint.'],
      ['Why S256 only?', 'The `plain` method sends the verifier in clear text, which defeats the purpose of PKCE. OAuth 2.1 makes S256 the default and every client we have supports it.'],
      ['Ok, implement refresh token rotation.', "Done. Each refresh token is single-use; reusing an old one **revokes the whole family**, which detects stolen tokens. Tests cover reuse detection and expiry."],
    ],
  },
  {
    ws: '/demo/infra', branch: 'ci/cache', ago: 3.5 * D, model: 'claude-sonnet-4-6',
    turns: [
      ['Our CI takes 18 minutes. Make it faster.', 'Most of the time goes to `npm ci` (4 min) and running all e2e tests on every push (9 min).\n\n- Cache `~/.npm` keyed on the lockfile\n- Split e2e across 4 shards\n- Run e2e only when `apps/web` changes'],
      ['Do it.', 'The pipeline now takes **6 min 40 s** on average over the last 20 runs.'],
    ],
  },
  {
    ws: '/demo/web-app', branch: 'feat/dark-mode', ago: 9 * D, model: 'claude-sonnet-4-6',
    turns: [
      ['Add dark mode to the settings page, following the system preference.', 'I added CSS variables for every color and a `prefers-color-scheme` media query, plus a manual toggle saved in local storage.'],
      ['The charts are unreadable in dark mode.', 'The chart library had hard-coded grid colors. They now read `--chart-grid` and `--chart-label`, which switch with the theme.'],
    ],
  },
  {
    ws: '/demo/shop-api', branch: 'perf/sales-report', ago: 24 * D, model: 'claude-opus-4-6',
    turns: [
      ['The monthly sales report query takes 40 seconds.', '`EXPLAIN ANALYZE` shows a sequential scan on `orders` (12M rows). A composite index fixes it:\n\n```sql\nCREATE INDEX CONCURRENTLY idx_orders_status_created\n  ON orders (status, created_at);\n```\n\nThe query now runs in **180 ms**.'],
    ],
  },
  {
    ws: '/demo/mobile', branch: 'feat/offline-sync', ago: 40 * D, model: 'claude-sonnet-4-6',
    turns: [
      ['How should we resolve conflicts when two devices edit the same note offline?', 'For notes, a **last-writer-wins per field** strategy with hybrid logical clocks is simple and predictable. For the checklist items we can merge sets instead of overwriting them.'],
      ['Write the merge function.', 'Added `mergeNote(a, b)` with property-based tests: merging is commutative and idempotent.'],
    ],
  },
];

const codex = [
  {
    ws: '/demo/infra', branch: 'main', ago: 2 * H, model: 'gpt-5.1-codex-max',
    turns: [
      ['Terraform plan fails on the staging bucket with AccessDenied.', 'The CI role lost `s3:GetBucketPolicy` when the policy was split. I added the permission back to `ci-deployer` and the plan succeeds.'],
      ['Add a check so this does not happen again.', 'Added a policy test that simulates `terraform plan` permissions with the IAM policy simulator in CI.'],
    ],
  },
  {
    ws: '/demo/web-app', branch: 'chore/router-v7', ago: 4 * D, model: 'gpt-5.1-codex-max',
    turns: [
      ['Upgrade React Router to v7.', 'Updated 23 route files to the new data APIs. Loaders replace the `useEffect` fetches, and the type-safe route params caught two typos.'],
    ],
  },
];

// A year of invented short chats, so the dashboard has a realistic shape. Deterministic pseudo-random numbers.
const copilot = [];
let seed = 42;
const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const pick = (xs) => xs[Math.floor(rnd() * xs.length)];
const TOPICS = [
  ['/demo/shop-api', 'src/orders/total.ts', ['Fix the rounding bug in the order total', 'Add an endpoint to cancel an order', 'Write unit tests for the discount rules', 'Refactor the order service, it is too long', 'Why does this query lock the table?']],
  ['/demo/shop-api', 'src/middleware/rateLimit.ts', ['Add a burst allowance to the rate limiter', 'The rate limiter returns a wrong Retry-After, fix it']],
  ['/demo/web-app', 'src/pages/Checkout.tsx', ['Add Apple Pay to the checkout page', 'Fix the crash when the cart is empty', 'Simplify the checkout form state', 'Test the coupon field with playwright']],
  ['/demo/web-app', 'src/theme/colors.css', ['Add a high contrast theme', 'How does color-mix work in CSS?', 'Review this palette for accessibility']],
  ['/demo/infra', '.github/workflows/ci.yml', ['Cache the docker layers in the CI pipeline', 'The deploy workflow fails on main, fix it', 'Publish the release notes automatically']],
  ['/demo/mobile', 'lib/sync/merge.dart', ['Add retry to the sync queue', 'Explain hybrid logical clocks', 'Document the sync protocol in the README']],
];
const ENDS = ['Done, all tests pass.', 'Done. The change is small and covered by a test.', 'Fixed: the value was read before it was updated.', 'Here is the explanation, with a short example.'];
for (let day = 1; day < 360; day++) {
  const date = new Date(now - day * D);
  const weekend = [0, 6].includes(date.getDay());
  const busy = (weekend ? 0.15 : 0.8) * (0.55 + 0.45 * Math.sin(day / 23)) + (day < 45 ? 0.35 : 0);
  for (let k = 0; k < 4; k++) {
    if (rnd() > busy * (1 - k * 0.2)) continue;
    const [ws, file, asks] = pick(TOPICS);
    const at = new Date(date);
    at.setHours(pick([9, 9, 10, 10, 10, 11, 11, 14, 14, 15, 15, 15, 16, 17, 21]), Math.floor(rnd() * 60), 0, 0);
    const turns = Array.from({ length: 1 + Math.floor(rnd() * 6) }, () => [pick(asks), pick(ENDS)]);
    if (day < 28 && rnd() < 0.25) turns[turns.length - 1][1] = pick(['The API part is ready. Do you want me to update the mobile client too?', 'The API part is done.\n\n- [x] Endpoint\n- [ ] Migrate the old rows', 'First half done.\n\n- [x] Happy path\n- [ ] Cover the empty state with a test', 'Ready to try.\n\n- [x] Code\n- [ ] Update the README', 'I stopped before the cleanup.\n\n- [x] New version\n- [ ] Remove the old helper']);
    const s = { ws, file, branch: 'main', ago: now - at.getTime(), auto: true, turns, model: pick(['claude-opus-4-6', 'claude-sonnet-4-6', 'claude-sonnet-4-6']) };
    const tool = rnd();
    if (tool < 0.22) codex.push({ ...s, model: 'gpt-5.1-codex-max' });
    else if (tool < 0.5) copilot.push(s);
    else claude.push(s);
  }
}

let n = 0;
for (const s of claude) {
  const id = uuid(++n);
  const dir = path.join(out, 'claude', 'projects', s.ws.replace(/[^A-Za-z0-9]/g, '-'));
  fs.mkdirSync(dir, { recursive: true });
  let t = now - s.ago - s.turns.length * 6 * 60_000;
  let parent = null;
  const lines = [];
  s.turns.forEach(([q, a], i) => {
    const u = `u${i}`;
    lines.push({ parentUuid: parent, isSidechain: false, type: 'user', message: { role: 'user', content: q }, uuid: u, timestamp: iso(t), cwd: s.ws, gitBranch: s.branch, sessionId: id });
    t += 60_000;
    const r = `a${i}`;
    const usage = { input_tokens: s.auto ? 9000 + i * 5200 : 900 + i * 300, output_tokens: s.auto ? 1400 : 250 };
    const say = (uuid, parentUuid, content, use) => lines.push({ parentUuid, isSidechain: false, type: 'assistant', message: { model: s.model, role: 'assistant', content, ...(use ? { usage } : {}) }, uuid, timestamp: iso(t), cwd: s.ws, gitBranch: s.branch, sessionId: id });
    if (s.file) {
      say(`c${i}`, u, [
        { type: 'tool_use', id: `t${i}`, name: 'Edit', input: { file_path: `${s.ws}/${s.file}`, old_string: 'a', new_string: 'b' } },
        { type: 'tool_use', id: `b${i}`, name: 'Bash', input: { command: 'npm test' } },
      ]);
      const failed = (n * 7 + i * 3) % 11 === 0;
      lines.push({ parentUuid: `c${i}`, isSidechain: false, type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: `t${i}`, content: 'ok' }, { type: 'tool_result', tool_use_id: `b${i}`, is_error: failed, content: failed ? 'Exit code 1' : '14 passed' }] }, uuid: `x${i}`, timestamp: iso(t), cwd: s.ws, gitBranch: s.branch, sessionId: id });
      say(r, `x${i}`, [{ type: 'text', text: a }], true);
    } else say(r, u, [{ type: 'text', text: a }], true);
    t += 5 * 60_000;
    parent = r;
  });
  if (s.title) lines.push({ type: 'ai-title', aiTitle: s.title, sessionId: id }); // as Claude Code writes it
  fs.writeFileSync(path.join(dir, `${id}.jsonl`), lines.map((x) => JSON.stringify(x)).join('\n') + '\n');
}

for (const s of codex) {
  const id = `019c${String(++n).padStart(4, '0')}-0000-7000-8000-00000000d${String(n).padStart(3, '0')}`;
  const start = now - s.ago - s.turns.length * 5 * 60_000;
  const d = new Date(start);
  const dir = path.join(out, 'codex', 'sessions', String(d.getUTCFullYear()), String(d.getUTCMonth() + 1).padStart(2, '0'), String(d.getUTCDate()).padStart(2, '0'));
  fs.mkdirSync(dir, { recursive: true });
  let t = start;
  const lines = [
    { timestamp: iso(t), type: 'session_meta', payload: { id, timestamp: iso(t), cwd: s.ws, originator: 'codex_cli_rs', cli_version: '0.131.0', git: { branch: s.branch } } },
    { timestamp: iso(t), type: 'turn_context', payload: { cwd: s.ws, model: s.model } },
  ];
  for (const [q, a] of s.turns) {
    t += 60_000;
    lines.push({ timestamp: iso(t), type: 'event_msg', payload: { type: 'user_message', message: q } });
    t += 120_000;
    lines.push({ timestamp: iso(t), type: 'event_msg', payload: { type: 'agent_message', message: a } });
  }
  const stamp = iso(start).slice(0, 19).replace(/:/g, '-');
  fs.writeFileSync(path.join(dir, `rollout-${stamp}-${id}.jsonl`), lines.map((x) => JSON.stringify(x)).join('\n') + '\n');
}

// other sources from the synthetic test fixtures
for (const [src, dst] of [['copilot', 'copilot'], ['continue', 'continue'], ['cline', 'cline']]) {
  fs.cpSync(path.join(root, 'test', 'fixtures', src), path.join(out, dst), { recursive: true });
}
copilot.forEach((s, i) => {
  const dir = path.join(out, 'copilot', path.basename(s.ws));
  fs.mkdirSync(path.join(dir, 'chatSessions'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'workspace.json'), JSON.stringify({ folder: `file://${s.ws}` }));
  const id = `c0b11070-0000-4000-8000-${String(i).padStart(12, '0')}`;
  const start = now - s.ago;
  fs.writeFileSync(path.join(dir, 'chatSessions', `${id}.json`), JSON.stringify({
    version: 3, sessionId: id, creationDate: start,
    requests: s.turns.map(([q, a], k) => ({ requestId: `r${k}`, timestamp: start + k * 240_000, modelId: 'copilot/gpt-5.1', message: { text: q }, response: [{ kind: 'textEditGroup', uri: { fsPath: `${s.ws}/${s.file}`, path: `${s.ws}/${s.file}` }, edits: [] }, { value: a }] })),
  }));
});
console.log(`demo data: ${claude.length} Claude + ${codex.length} Codex sessions (+ fixtures) in ${out}`);
