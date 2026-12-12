// TR-DB-011: cooperative lock electing one "indexer leader" among windows/IDEs sharing the data dir.
import * as fs from 'node:fs';

const STALE_MS = 30_000;

export class LeaderLock {
  private timer: NodeJS.Timeout | undefined;
  leader = false;

  constructor(private readonly file: string) {}

  tryAcquire(): boolean {
    try {
      const cur = JSON.parse(fs.readFileSync(this.file, 'utf8')) as { pid: number; at: number };
      const alive = Date.now() - cur.at < STALE_MS && cur.pid !== process.pid && pidAlive(cur.pid);
      if (alive) return (this.leader = false);
    } catch {
      /* no lock or unreadable */
    }
    fs.writeFileSync(this.file, JSON.stringify({ pid: process.pid, at: Date.now() }));
    this.leader = true;
    this.timer = setInterval(() => {
      try {
        fs.writeFileSync(this.file, JSON.stringify({ pid: process.pid, at: Date.now() }));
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
