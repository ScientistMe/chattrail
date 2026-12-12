// In-memory list of session rows (no turns, NFR-PERF-005) refreshed from the cache DB.
import { EventEmitter } from 'node:events';
import type { SessionRow } from '../core/model';
import type { Repository } from '../storage/repository';

export class SessionStore extends EventEmitter {
  private rows: SessionRow[] = [];
  private byId = new Map<string, SessionRow>();

  constructor(private readonly repo: Repository) {
    super();
  }

  reload(): void {
    this.rows = this.repo.listRows();
    this.byId = new Map(this.rows.map((r) => [r.id, r]));
    this.emit('changed');
  }
  all(): SessionRow[] {
    return this.rows;
  }
  get(id: string): SessionRow | undefined {
    return this.byId.get(id);
  }
  title(id: string): string {
    return this.byId.get(id)?.title ?? id;
  }
}
