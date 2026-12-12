// NFR-MNT-003: structured logs "[timestamp] [level] [component] message {json}"
export type LogLevel = 'DEBUG' | 'INFO' | 'WARN' | 'ERROR';
const ORDER: Record<LogLevel, number> = { DEBUG: 0, INFO: 1, WARN: 2, ERROR: 3 };

export interface LogSink {
  appendLine(line: string): void;
}

export class Logger {
  static level: LogLevel = 'INFO';
  static sink: LogSink = { appendLine: () => undefined };

  constructor(private readonly component: string) {}

  child(c: string): Logger {
    return new Logger(`${this.component}/${c}`);
  }

  private log(level: LogLevel, msg: string, data?: unknown): void {
    if (ORDER[level] < ORDER[Logger.level]) return;
    let extra = '';
    if (data !== undefined) {
      try {
        extra = ' ' + (data instanceof Error ? JSON.stringify({ error: data.message }) : JSON.stringify(data));
      } catch {
        extra = ' {unserializable}';
      }
    }
    Logger.sink.appendLine(`[${new Date().toISOString()}] [${level}] [${this.component}] ${msg}${extra}`);
  }
  debug(m: string, d?: unknown): void { this.log('DEBUG', m, d); }
  info(m: string, d?: unknown): void { this.log('INFO', m, d); }
  warn(m: string, d?: unknown): void { this.log('WARN', m, d); }
  error(m: string, d?: unknown): void { this.log('ERROR', m, d); }
}
