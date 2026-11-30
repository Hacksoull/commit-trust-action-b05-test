/**
 * Central redaction. Every log line and every report passes through a Redactor
 * so that a credential can never be emitted by accident, even via an error
 * message from an HTTP library.
 */
export class Redactor {
  private readonly secrets = new Set<string>();
  private static readonly PATTERNS: Array<[RegExp, string]> = [
    [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, '[REDACTED_PRIVATE_KEY]'],
    [/\bgh[pousr]_[A-Za-z0-9]{20,}\b/g, '[REDACTED_GITHUB_TOKEN]'],
    [/\bgithub_pat_[A-Za-z0-9_]{20,}\b/g, '[REDACTED_GITHUB_TOKEN]'],
    [/\bghs_[A-Za-z0-9]{20,}\b/g, '[REDACTED_GITHUB_TOKEN]'],
    [/(authorization\s*:\s*(?:bearer|token|basic)\s+)[^\s"']+/gi, '$1[REDACTED]'],
    [/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, '[REDACTED_JWT]'],
  ];

  register(secret: string | undefined | null): void {
    if (!secret) return;
    const value = secret.trim();
    // Short values cause unreadable, over-redacted output and are never secrets.
    if (value.length < 8) return;
    this.secrets.add(value);
    // PEM keys are frequently line-wrapped in logs; register the body too.
    const body = value
      .replace(/-----(BEGIN|END)[^-]+-----/g, '')
      .replace(/\s+/g, '');
    if (body.length >= 32) this.secrets.add(body);
  }

  redact(input: string): string {
    let output = input;
    for (const secret of this.secrets) {
      output = output.split(secret).join('[REDACTED]');
    }
    for (const [pattern, replacement] of Redactor.PATTERNS) {
      output = output.replace(pattern, replacement);
    }
    return output;
  }

  redactValue<T>(value: T): T {
    return this.walk(value) as T;
  }

  private walk(value: unknown, depth = 0): unknown {
    if (depth > 12) return '[TRUNCATED]';
    if (typeof value === 'string') return this.redact(value);
    if (Array.isArray(value)) return value.map((item) => this.walk(item, depth + 1));
    if (value && typeof value === 'object') {
      const output: Record<string, unknown> = {};
      for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
        if (/private[-_]?key|token|secret|password|authorization/i.test(key)) {
          output[key] = '[REDACTED]';
        } else {
          output[key] = this.walk(item, depth + 1);
        }
      }
      return output;
    }
    return value;
  }
}
