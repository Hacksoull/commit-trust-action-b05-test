import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { main } from '../../src/cli.js';

function capture() {
  let stdout = '';
  let stderr = '';
  return {
    deps: { stdout: (text: string) => (stdout += text), stderr: (text: string) => (stderr += text) },
    get stdout() {
      return stdout;
    },
    get stderr() {
      return stderr;
    },
  };
}

describe('cli', () => {
  it('prints a version without touching the network', async () => {
    const output = capture();
    assert.equal(await main(['--version'], output.deps), 0);
    assert.match(output.stdout, /^commit-trust \d+\.\d+\.\d+\n$/);
    assert.equal(output.stderr, '');
  });

  it('returns usage and a nonzero exit for unknown commands', async () => {
    const output = capture();
    assert.equal(await main(['not-a-command'], output.deps), 2);
    assert.match(output.stderr, /Unknown command/);
  });

  it('validates a policy file as JSON', async () => {
    const directory = mkdtempSync(path.join(tmpdir(), 'commit-trust-cli-'));
    try {
      const file = path.join(directory, 'policy.yml');
      writeFileSync(file, 'version: 1\npolicy:\n  enforcement: enforce\n', 'utf8');
      const output = capture();
      assert.equal(await main(['policy', 'validate', file, '--json'], output.deps), 0);
      const report = JSON.parse(output.stdout) as { valid: boolean; policy: { enforcement: string } };
      assert.equal(report.valid, true);
      assert.equal(report.policy.enforcement, 'enforce');
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('rejects an invalid policy without crashing', async () => {
    const directory = mkdtempSync(path.join(tmpdir(), 'commit-trust-cli-'));
    try {
      const file = path.join(directory, 'policy.yml');
      writeFileSync(file, 'version: 1\nunknown_property: true\n', 'utf8');
      const output = capture();
      assert.equal(await main(['policy', 'validate', file], output.deps), 2);
      assert.match(output.stderr, /Error: /);
      assert.equal(output.stdout, '');
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('generates a domain challenge as JSON', async () => {
    const output = capture();
    assert.equal(await main(['domain', 'setup', 'acme.example', '--json'], output.deps), 0);
    const report = JSON.parse(output.stdout) as { domain: string; token: string; recordName: string };
    assert.equal(report.domain, 'acme.example');
    assert.match(report.token, /^[A-Za-z0-9_-]{43}$/);
    assert.match(report.recordName, /^_commit-trust\.acme\.example$/);
  });
});
