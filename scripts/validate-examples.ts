import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { normalizePolicy } from '../src/config/policy.js';
import { parsePolicyYaml } from '../src/config/load.js';

function walk(directory: string): string[] {
  const output: string[] = [];
  for (const entry of readdirSync(directory)) {
    const full = path.join(directory, entry);
    if (statSync(full).isDirectory()) output.push(...walk(full));
    else if (/\.ya?ml$/.test(entry)) output.push(full);
  }
  return output;
}

const root = path.resolve('examples/policies');
const files = walk(root).sort();
let failures = 0;
for (const file of files) {
  try {
    const policy = normalizePolicy(parsePolicyYaml(readFileSync(file, 'utf8'), file));
    console.log(`ok   ${path.relative('.', file)} (mode=${policy.policy.enforcement}, membership=${policy.githubMembership.required})`);
  } catch (error) {
    failures += 1;
    console.error(`FAIL ${path.relative('.', file)}: ${(error as Error).message}`);
  }
}

if (files.length === 0) {
  console.error('No example policies found under examples/policies');
  process.exit(1);
}
if (failures > 0) {
  console.error(`\n${failures} example(s) failed validation`);
  process.exit(1);
}
console.log(`\n${files.length} example policies validated against schema version 1.`);
