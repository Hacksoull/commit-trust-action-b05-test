import { lstatSync, realpathSync } from 'node:fs';
import path from 'node:path';

function comparable(value: string): string {
  const resolved = path.resolve(value);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

export function isPathInside(baseDir: string, candidate: string): boolean {
  const base = path.resolve(baseDir);
  const target = path.resolve(candidate);
  const relative = path.relative(base, target);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

/**
 * Reject symbolic links, junctions and other reparse points in a path before a
 * security-sensitive read or write. The final component may be absent, but
 * every existing component must resolve to a real directory/file under baseDir.
 */
export function assertNoLinkedPath(
  baseDir: string,
  target: string,
  expected: 'file' | 'directory' | 'any',
): void {
  const base = path.resolve(baseDir);
  const resolved = path.resolve(target);
  if (!isPathInside(base, resolved)) {
    throw new Error('path resolves outside the permitted base directory');
  }

  let current = base;
  const remainder = path.relative(base, resolved);
  const segments = remainder === '' ? [] : remainder.split(path.sep).filter(Boolean);

  for (const segment of segments) {
    current = path.join(current, segment);
    let stat;
    try {
      stat = lstatSync(current);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
      throw error;
    }

    if (stat.isSymbolicLink()) {
      throw new Error(`path component is a symbolic link: ${current}`);
    }

    // Windows junctions are not always reported as symbolic links by lstat.
    // A differing real path is therefore also treated as a link/reparse point.
    try {
      if (comparable(realpathSync(current)) !== comparable(current)) {
        throw new Error(`path component resolves through a link: ${current}`);
      }
    } catch (error) {
      if (error instanceof Error && /^path component resolves through a link/.test(error.message)) throw error;
      throw error;
    }

    const isFinal = comparable(current) === comparable(resolved);
    if (!isFinal && !stat.isDirectory()) {
      throw new Error(`path component is not a directory: ${current}`);
    }
    if (isFinal) {
      if (expected === 'file' && !stat.isFile()) {
        throw new Error(`path is not a regular file: ${current}`);
      }
      if (expected === 'directory' && !stat.isDirectory()) {
        throw new Error(`path is not a directory: ${current}`);
      }
    }
  }
}
