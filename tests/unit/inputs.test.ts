import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseEngines, parseInputs, appCredentialState } from '../../src/action/inputs.js';
import { CommitTrustError } from '../../src/errors.js';

function env(values: Record<string, string>): NodeJS.ProcessEnv {
  return values as NodeJS.ProcessEnv;
}

describe('action inputs', () => {
  it('applies defaults without inventing secrets', () => {
    const inputs = parseInputs(env({}));
    assert.equal(inputs.policyFile, '.github/commit-trust.yml');
    assert.equal(inputs.policySource, 'base-ref');
    assert.deepEqual(inputs.engines, ['signature', 'identity', 'domain', 'membership']);
    assert.equal(inputs.reportFormat, 'json');
    assert.equal(inputs.postStatus, false);
    assert.equal(inputs.githubToken, '');
    assert.equal(inputs.maxCommits, null);
  });

  it('rejects non-boolean and out-of-range values', () => {
    assert.throws(() => parseInputs(env({ INPUT_ENFORCEMENT: 'yes' })), CommitTrustError);
    assert.throws(() => parseInputs(env({ INPUT_DEBUG: '1' })), CommitTrustError);
    assert.throws(() => parseInputs(env({ 'INPUT_MAX-COMMITS': '0' })), CommitTrustError);
    assert.throws(() => parseInputs(env({ 'INPUT_MAX-COMMITS': '1001' })), CommitTrustError);
    assert.throws(() => parseInputs(env({ 'INPUT_MAX-COMMITS': '-1' })), CommitTrustError);
    assert.throws(() => parseInputs(env({ 'INPUT_REPORT-FORMAT': 'xml' })), CommitTrustError);
  });

  it('rejects report paths that escape the workspace', () => {
    assert.throws(() => parseInputs(env({ 'INPUT_REPORT-PATH': '../escape' })), CommitTrustError);
    assert.throws(() => parseInputs(env({ 'INPUT_REPORT-PATH': 'C:/tmp' })), CommitTrustError);
    assert.throws(() => parseInputs(env({ 'INPUT_REPORT-PATH': '/tmp' })), CommitTrustError);
  });

  it('parses engine subsets and rejects unknown engines', () => {
    assert.deepEqual(parseEngines('signature,domain'), ['signature', 'domain']);
    assert.deepEqual(parseEngines('all'), ['signature', 'identity', 'domain', 'membership']);
    assert.throws(() => parseEngines('signature,reviewer'), CommitTrustError);
    assert.throws(() => parseEngines(','), CommitTrustError);
  });

  it('reads the token from INPUT or the runner environment', () => {
    assert.equal(parseInputs(env({ 'INPUT_GITHUB-TOKEN': 'abc' })).githubToken, 'abc');
    assert.equal(parseInputs(env({ GITHUB_TOKEN: 'fallback' })).githubToken, 'fallback');
  });

  it('reports exactly which App credentials are missing', () => {
    const state = appCredentialState(parseInputs(env({ 'INPUT_GITHUB-APP-ID': '123' })));
    assert.equal(state.complete, false);
    assert.deepEqual(state.missing, ['github-app-installation-id', 'github-app-private-key']);
  });
});
