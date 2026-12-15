// TR-DB-011: cooperative lock electing one "indexer leader" among windows/IDEs sharing the data dir.
import * as fs from 'node:fs';

const STALE_MS = 30_000;

interface LockData {
  pid: number;
  at: number;
  /** extension version of the holder; missing = 0.1.x */
  version?: string;
}

/** -1 / 0 / 1; a missing version counts as the oldest. */
export function compareVersions(a: string | undefined, b: string | undefined): number {
  const p = (v?: string) => (v ?? '0').split(/[.-]/).map((x) => parseInt(x, 10) || 0);
  const x = p(a);
  const y = p(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d) return d < 0 ? -1 : 1;
  }
  return 0;
}

export class LeaderLock {
  private timer: NodeJS.Timeout | undefined;
  leader = false;
  /** set when this window took over from a live window running an older version (that window must be reloaded) */
  preemptedOlder?: string;

  constructor(private readonly file: string, private readonly version = '0') {}

  private read(): LockData | undefined {
    try {
      return JSON.parse(fs.readFileSync(this.file, 'utf8')) as LockData;
    } catch {
      return undefined;
    }
  }

  private write(): void {
    fs.writeFileSync(this.file, JSON.stringify({ pid: process.pid, at: Date.now(), version: this.version } satisfies LockData));
  }

  tryAcquire(): boolean {
    const cur = this.read();
    const alive = !!cur && Date.now() - cur.at < STALE_MS && cur.pid !== process.pid && pidAlive(cur.pid);
    if (alive) {
      // After an update, windows not yet reloaded still run the old extension. A newer version must index,
      // or the new adapters never run (seen in 0.1.2: an old window kept the lock and nothing new was indexed).
      if (compareVersions(cur.version, this.version) >= 0) return (this.leader = false);
      this.preemptedOlder = cur.version ?? '0.1.x';
    }
    this.write();
    this.leader = true;
    this.timer = setInterval(() => {
      try {
        const now = this.read();
        // step down if a live newer version took over
        if (now && now.pid !== process.pid && pidAlive(now.pid) && compareVersions(now.version, this.version) > 0) {
          if (this.timer) clearInterval(this.timer);
          this.leader = false;
          return;
        }
        this.write();
      } catch {
        /* */
      }
    }, 10_000);
    return true;
  }

  release(): void {
    if (this.timer) clearInterval(this.timer);
    if (!this.leader) return;
    try {
      const cur = JSON.parse(fs.readFileSync(this.file, 'utf8')) as { pid: number };
      if (cur.pid === process.pid) fs.unlinkSync(this.file);
    } catch {
      /* */
    }
    this.leader = false;
  }
}

function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM';
  }
}
