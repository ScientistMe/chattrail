import type { SourceAdapter } from './adapter';
import { ClaudeAdapter } from './claude';
import { clineAdapters } from './cline';
import { CodexAdapter } from './codex';
import { ContinueAdapter } from './continue';
import { CopilotAdapter } from './copilot';
import { CopilotAgentAdapter } from './copilotAgent';

export class AdapterRegistry {
  private adapters = new Map<string, SourceAdapter>();

  constructor() {
    for (const a of [new ClaudeAdapter(), new CodexAdapter(), new CopilotAdapter(), new CopilotAgentAdapter(), new ContinueAdapter(), ...clineAdapters()]) this.register(a);
  }

  /** FR-API-001: third-party adapters register here too. */
  register(a: SourceAdapter): { dispose(): void } {
    this.adapters.set(a.id, a);
    return { dispose: () => this.adapters.delete(a.id) };
  }
  get(id: string): SourceAdapter | undefined {
    return this.adapters.get(id);
  }
  all(): SourceAdapter[] {
    return [...this.adapters.values()];
  }
}
