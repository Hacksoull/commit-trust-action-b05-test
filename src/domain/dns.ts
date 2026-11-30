import { Resolver } from 'node:dns/promises';

export interface DnsResolver {
  resolveTxt(name: string): Promise<string[][]>;
}

/**
 * Node's Resolver accepts a timeout/tries pair, so a lookup cannot hang the
 * whole Action. Self-hosted runners with unusual resolv.conf are handled by
 * Node itself; failures are classified, never assumed to mean "record absent".
 */
export function createDnsResolver(timeoutMs: number, tries = 2): DnsResolver {
  const resolver = new Resolver({ timeout: timeoutMs, tries });
  return {
    resolveTxt: (name: string) => resolver.resolveTxt(name),
  };
}

export type DnsErrorKind = 'absent' | 'timeout' | 'servfail' | 'refused' | 'unknown';

export function classifyDnsError(error: unknown): DnsErrorKind {
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  switch (code) {
    case 'ENODATA':
    case 'ENOTFOUND':
    case 'ENOTEMPTY':
      return 'absent';
    case 'ETIMEOUT':
    case 'EAI_AGAIN':
      return 'timeout';
    case 'ESERVFAIL':
    case 'EBADRESP':
      return 'servfail';
    case 'ECONNREFUSED':
    case 'ECONNRESET':
    case 'EREFUSED':
      return 'refused';
    default:
      return 'unknown';
  }
}
