import { Redactor } from './redact.js';

export type LogLevel = 'debug' | 'info' | 'notice' | 'warning' | 'error';

const GH_LEVEL: Record<LogLevel, string> = {
  debug: 'debug',
  info: 'info',
  notice: 'notice',
  warning: 'warning',
  error: 'error',
};

/** Escape data embedded in an Actions workflow command. */
export function escapeWorkflowData(value: string): string {
  return value.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
}

export class Logger {
  constructor(
    private readonly redactor: Redactor,
    private debugEnabled: boolean,
    private readonly writer: (line: string) => void = (line) => {
      process.stdout.write(line);
    },
  ) {}

  setDebug(enabled: boolean): void {
    this.debugEnabled = enabled;
  }

  debug(message: string, fields?: Record<string, unknown>): void {
    if (!this.debugEnabled) return;
    this.emit('debug', message, fields);
  }

  info(message: string, fields?: Record<string, unknown>): void {
    this.emit('info', message, fields);
  }

  notice(message: string, fields?: Record<string, unknown>): void {
    this.emit('notice', message, fields);
  }

  warning(message: string, fields?: Record<string, unknown>): void {
    this.emit('warning', message, fields);
  }

  error(message: string, fields?: Record<string, unknown>): void {
    this.emit('error', message, fields);
  }

  /** Mask a value inside an Actions workflow command argument. */
  static mask(secret: string, writer: (line: string) => void = (line) => process.stdout.write(line)): void {
    if (!secret) return;
    writer(`::add-mask::${escapeWorkflowData(secret)}\n`);
  }

  private emit(level: LogLevel, message: string, fields?: Record<string, unknown>): void {
    const suffix = fields && Object.keys(fields).length > 0 ? ` ${this.redactor.redact(JSON.stringify(this.redactor.redactValue(fields)))}` : '';
    const line = this.redactor.redact(`${message}${suffix}`);
    this.writer(`::${GH_LEVEL[level]}::${escapeWorkflowData(line)}\n`);
  }
}
