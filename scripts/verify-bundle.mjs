import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { BUNDLE_FILES, computeSourceHash, MANIFEST_NAME, NODE_RUNTIME } from './bundle-manifest.mjs';

const failures = [];
const main = 'dist/index.js';
const cli = 'dist/cli.js';
const distDirectory = 'dist';

function fail(message) {
  failures.push(message);
}

function sha256(data) {
  return createHash('sha256').update(data).digest('hex');
}

for (const file of [main, cli, `${distDirectory}/${MANIFEST_NAME}`]) {
  if (!existsSync(file)) fail(`${file} does not exist`);
}

let manifest;
try {
  manifest = JSON.parse(readFileSync(`${distDirectory}/${MANIFEST_NAME}`, 'utf8'));
} catch (error) {
  fail(`${MANIFEST_NAME} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`);
}

const expectedFiles = new Set([...BUNDLE_FILES, MANIFEST_NAME]);
if (existsSync(distDirectory)) {
  for (const entry of readdirSync(distDirectory, { withFileTypes: true })) {
    if (!entry.isFile() || !expectedFiles.has(entry.name)) fail(`unexpected file in dist: ${entry.name}`);
  }
}

const secretPatterns = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, 'a private key marker'],
  [/\bgh[pousr]_[A-Za-z0-9]{20,}\b/, 'a GitHub token pattern'],
  [/\bgithub_pat_[A-Za-z0-9_]{20,}\b/, 'a fine-grained GitHub token pattern'],
  [/\bAKIA[0-9A-Z]{16}\b/, 'an AWS access key pattern'],
  [/\bxox[baprs]-[A-Za-z0-9-]{10,}\b/, 'a Slack token pattern'],
  [/\bsk-[A-Za-z0-9]{20,}\b/, 'an API key pattern'],
  [/\bAIza[0-9A-Za-z_-]{35}\b/, 'a Google API key pattern'],
];

for (const file of BUNDLE_FILES) {
  const absolute = path.join(distDirectory, file);
  if (!existsSync(absolute)) continue;
  const text = readFileSync(absolute, 'utf8');
  const stat = statSync(absolute);
  if (stat.size < 50_000) fail(`${absolute} is suspiciously small (${stat.size} bytes)`);
  if (text.includes('sourceMappingURL')) fail(`${absolute} contains a source map reference`);
  for (const [pattern, description] of secretPatterns) {
    if (pattern.test(text)) fail(`${absolute} contains ${description}`);
  }
  if (manifest?.files?.[file]) {
    if (manifest.files[file].sha256 !== sha256(text)) fail(`${absolute} does not match ${MANIFEST_NAME}`);
    if (manifest.files[file].size !== stat.size) fail(`${absolute} size does not match ${MANIFEST_NAME}`);
  }
}

const indexText = existsSync(main) ? readFileSync(main, 'utf8') : '';
if (indexText && !indexText.includes('commit-trust.yml')) fail(`${main} does not contain the policy loader strings`);
const cliText = existsSync(cli) ? readFileSync(cli, 'utf8') : '';
if (cliText && !cliText.startsWith('#!/usr/bin/env node')) fail(`${cli} does not start with a Node shebang`);

if (manifest) {
  if (manifest.format !== 1) fail(`${MANIFEST_NAME} has an unsupported format`);
  if (manifest.nodeRuntime !== NODE_RUNTIME) fail(`${MANIFEST_NAME} does not describe the ${NODE_RUNTIME} runtime`);
  let actualSourceHash = '';
  try {
    actualSourceHash = computeSourceHash();
  } catch (error) {
    fail(`could not hash bundle sources: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (actualSourceHash && manifest.sourceHash !== actualSourceHash) {
    fail(`${MANIFEST_NAME} is stale: dist was not built from the current sources`);
  }
  const names = Object.keys(manifest.files ?? {}).sort();
  if (names.join(',') !== [...BUNDLE_FILES].sort().join(',')) fail(`${MANIFEST_NAME} does not list exactly ${BUNDLE_FILES.join(' and ')}`);
}

const action = readFileSync('action.yml', 'utf8');
const mainMatch = /^\s*main:\s*'([^']+)'/m.exec(action);
if (!mainMatch) fail('action.yml has no runs.main');
else if (mainMatch[1] !== main) fail(`action.yml runs.main is ${mainMatch[1]}, expected ${main}`);
if (!new RegExp(`using:\\s*'${NODE_RUNTIME}'`).test(action)) fail(`action.yml must use the ${NODE_RUNTIME} runtime`);

for (const output of ['result', 'verified', 'failed', 'total-commits', 'verified-commits', 'failed-commits', 'skipped-checks', 'report-path']) {
  if (!new RegExp(`^\\s{2}${output}:`, 'm').test(action)) fail(`action.yml is missing output ${output}`);
}

if (failures.length > 0) {
  console.error('Bundle verification failed:');
  for (const failure of failures) console.error(`  - ${failure}`);
  process.exit(1);
}
console.log(`Bundle verified: ${main} and ${cli} match ${MANIFEST_NAME}, action.yml metadata and source provenance.`);
