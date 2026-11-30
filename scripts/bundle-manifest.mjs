import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

export const MANIFEST_NAME = 'bundle-manifest.json';
export const BUNDLE_FILES = ['index.js', 'cli.js'];
export const NODE_RUNTIME = 'node24';

const SOURCE_FILES = [
  'action.yml',
  'package.json',
  'package-lock.json',
  'tsconfig.json',
  'scripts/build.mjs',
  'scripts/bundle-manifest.mjs',
];
const SOURCE_DIRECTORIES = ['src', 'schema'];

function sha256(data) {
  return createHash('sha256').update(data).digest('hex');
}

function walk(root, relativeDirectory) {
  const files = [];
  const absoluteDirectory = path.join(root, relativeDirectory);
  for (const entry of readdirSync(absoluteDirectory, { withFileTypes: true })) {
    const relative = path.posix.join(relativeDirectory, entry.name);
    if (entry.isDirectory()) files.push(...walk(root, relative));
    else if (entry.isFile()) files.push(relative);
  }
  return files;
}

/**
 * Hash every input that can change the bundle. Paths and file hashes are
 * sorted so the digest is stable across platforms and checkout locations.
 */
export function computeSourceHash(root = process.cwd()) {
  const relativeFiles = [...SOURCE_FILES, ...SOURCE_DIRECTORIES.flatMap((directory) => walk(root, directory))].sort();
  const digest = createHash('sha256');
  for (const relative of relativeFiles) {
    const data = readFileSync(path.join(root, relative));
    digest.update(`${relative}\0${sha256(data)}\n`, 'utf8');
  }
  return digest.digest('hex');
}

export function createManifest(distDirectory = 'dist', root = process.cwd()) {
  const files = {};
  for (const name of [...BUNDLE_FILES].sort()) {
    const data = readFileSync(path.join(root, distDirectory, name));
    files[name] = { sha256: sha256(data), size: statSync(path.join(root, distDirectory, name)).size };
  }
  return {
    format: 1,
    nodeRuntime: NODE_RUNTIME,
    sourceHash: computeSourceHash(root),
    files,
  };
}
