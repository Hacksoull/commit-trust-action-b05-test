# PSA-002 â€” Commit Trust Repository Establishment & Live GitHub Validation

**Status:** Partial completion. The repository baseline and GitHub-hosted validation are established, but PSA-002 is **not** a production-readiness sign-off.

**Report date:** 2026-11-30 UTC
**Source repository:** `https://github.com/Posture-Cybersecurity/commit-trust-action`
**Initial commit:** `0189bd3a97cec1526fdeb4fd227e6059b5d82652`
**Security fix commit:** `3597694759d42309c60f1be84f30eda9f48c5c03`
**Initial commit tree:** `0aaa6f6a479394b54076aad3060854b6c6b8cbb3`
**Author/committer:** `emanet1 <enamejewaemmanuel4719@gmail.com>`
**Commit signature status:** `N` â€” unsigned. No Git signing identity was configured. The commit is not claimed as signed.

---

## 1. Repository establishment

### 1.1 Tracked baseline

The initial commit contains 67 tracked files, including:

- Source under `src/`.
- Release artifacts `dist/index.js`, `dist/cli.js`, and `dist/bundle-manifest.json`.
- `action.yml` using the `node24` runtime and `dist/index.js`.
- `package.json`, `package-lock.json`, `.npmrc`, `tsconfig.json`, and `eslint.config.mjs`.
- Tests under `tests/`.
- CI under `.github/workflows/ci.yml`.
- Policy schema and examples.
- `README.md` and `THIRD_PARTY_NOTICES.md`.

`dist/` is no longer excluded by `.gitignore`. `dist/cli.js` is committed with executable mode `100755`; `dist/index.js` and the manifest are `100644`.

### 1.2 Bundle manifest

Final manifest after the PSA-002 security fix and documentation update:

- Runtime: `node24`
- Source hash: `78ad7e1acbf020fd882361ff397b9c40e20872790e185c22b1c5f0380e279e04`
- `index.js` SHA-256: `28c03f3a8836b95cfda7d3af5ab936225b3d2ac55aea80ed2dd596c871b035f6`
- `cli.js` SHA-256: `107e66a70d7e4b3fe0c9b6a344abf6385aeed022e7259c0633b6019dee1a865e`
- `package-lock.json` SHA-256: `9f8930ad11d015670e148484533b610401d117f582a2c96ac113c42dc979e597`

Bundle verification rejects stale source hashes, modified bundle files, missing or extra dist files, wrong runtime metadata and broad secret patterns. It is a drift/tamper control, **not** a substitute for signed release provenance.

### 1.3 Local and GitHub checks

| Check | Result |
|---|---|
| `npm ci --ignore-scripts` | Passed; lockfile unchanged |
| `npm run check` | Passed |
| Typecheck | Passed |
| Lint | Passed |
| Tests | 132 passing across 31 suites |
| Example policies | 2 validated |
| Bundle build and verification | Passed |
| Full `npm audit` | 0 vulnerabilities |
| Runtime `npm audit --omit=dev` | 0 vulnerabilities |
| Git whitespace check | Passed |
| Secret-pattern scan of staged source | No high-confidence hits |
| Local environment / PEM / log artifacts | None in repository |

The test suite contains deliberately non-secret token-shaped fixtures generated at runtime rather than literal token values. No production credential, private key or local environment file is tracked.

### 1.4 CI workflow review

`.github/workflows/ci.yml`:

- Permissions: `contents: read`.
- No `pull_request_target`.
- No repository secrets.
- No untrusted `${{ github.event.* }}` interpolation into shell commands.
- Third-party Actions pinned by full commit SHA:
  - `actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1`
  - `actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1`
- Installs with `npm ci --ignore-scripts`.
- Runs typecheck, lint, tests, CLI tests, example validation, build, bundle drift detection, runtime audit and built-CLI smoke test.

The initial pinned checkout/setup-node versions emitted Node 20 deprecation warnings. They were updated to Node 24-capable releases before the final org CI run.

### 1.5 Org CI evidence

Final org CI run:

- Run: `https://github.com/Posture-Cybersecurity/commit-trust-action/actions/runs/46525290028`
- Commit: `3597694759d42309c60f1be84f30eda9f48c5c03`
- Conclusion: **success**
- Runner Node: **v24.22.3**
- Tests: **132 passing**
- Bundle verification: passed
- Bundle drift: no diff
- Runtime audit: 0 vulnerabilities

The initial baseline CI run was also successful: `https://github.com/Posture-Cybersecurity/commit-trust-action/actions/runs/46523969406` (131 tests before the membership fix). The report commit CI run was successful as well: `https://github.com/Posture-Cybersecurity/commit-trust-action/actions/runs/46527869828`.

---

## 2. GitHub-hosted Action validation

The runtime matrix ran in the org repository on temporary branches, using the locally committed Action via `uses: ./`. Both branches were pushed as `emanet1`. The branches were deleted after evidence capture; the run links and artifacts remain as evidence.

| Branch | Head SHA | Purpose |
|---|---|---|
| `psa-002-validation-unsigned` | `c1e20de98642243c44988a7da0e845795fde3177` | Unsigned commit run |
| `psa-002-validation` | `40a0e79106dd9ca457bb1691bb3bc09352da56dc` | SSH-signed but unregistered-key run |

### 2.1 Unsigned org run

- Run: `https://github.com/Posture-Cybersecurity/commit-trust-action/actions/runs/46526856430`
- Event: `push`
- Runner Node: **v24.22.3**
- Conclusion: **success** (all expected negative assertions passed)
- Jobs: `positive-audit`, `negative-required`, `malformed-policy`, `path-traversal`, `bad-input`, `membership-missing`, `app-auth-failure`, `dns-negative`

Observed outputs:

- Positive policy, unsigned commit, signature/identity checks disabled: `result=passed verified=true failed=false total=1`
- Required-signature policy, unsigned commit: `result=failed verified=false failed=true total=1`
- Report classification: `UNSIGNED`, `githubReason=unsigned`
- SARIF generation: `sarif_ok 2.1.0 1`
- SARIF ingestion: `sarif_upload_outcome=success`, â€œSuccessfully uploaded resultsâ€, â€œAnalysis upload status is complete.â€
- Membership without App credentials: `result=failed verified=false failed=true`
- Invalid App credentials: `result=failed verified=false failed=true`
- Malformed policy: `result=error verified=false failed=true`, `CONFIG_INVALID`
- Malicious report path: `result=error failed=true`, `INPUT_INVALID`
- Unknown engine: `result=error failed=true`, `INPUT_INVALID`
- DNS mismatch: CLI exit `1`, `DNS_RECORD_MISSING`

### 2.2 Signed-but-unverified org run

- Run: `https://github.com/Posture-Cybersecurity/commit-trust-action/actions/runs/46527031669`
- Event: `push`
- Runner Node: **v24.22.3**
- Conclusion: **success** (all expected negative assertions passed)
- Commit had an SSH signature from a deliberately unregistered test key.

Observed outputs:

- Positive policy: `result=passed verified=true failed=false total=1`
- Required-signature policy: `result=failed verified=false failed=true total=1`
- Report classification: `UNKNOWN_SIGNING_KEY`, `githubReason=unknown_key`, `type=ssh`
- Check: `UNKNOWN_SIGNING_KEY` failed; `SIGNATURE_TYPE_ACCEPTED` passed
- SARIF ingestion: `sarif_upload_outcome=success`
- No private-key or token markers were found in the final masked org run logs.

---

## 3. Adversarial test matrix

| ID | Scenario | Environment | Expected | Actual | Evidence | Status |
|---|---|---|---|---|---|---|
| 1 | Unsigned commit | Org GitHub runner | Fail | `UNSIGNED`, result `failed` | Run 46526856430, `negative-required` | Pass |
| 2 | Invalid/unregistered signature | Org GitHub runner | Fail | `UNKNOWN_SIGNING_KEY` | Run 46527031669, report artifact | Pass (unknown-key, not malformed-signature) |
| 3 | Unverified signer | Org GitHub runner | Fail | `UNKNOWN_SIGNING_KEY`, verified false | Run 46527031669 | Pass |
| 4 | Unauthorized organization member | Unit harness only | Fail | Unit test passes | `tests/security/scenarios.test.ts` | Not run on GitHub |
| 5 | Pending invitation | Unit harness only | Not a member | Unit test passes | `tests/security/scenarios.test.ts` | Not run on GitHub |
| 6 | Expired/invalid App credentials | Org GitHub runner | Fail closed | Auth rejected; membership unavailable; result failed | Run 46526856430, `app-auth-failure` | Partial: simulated 401, not real expiry |
| 7 | Revoked installation | Unit harness only | Fail closed | Unit test passes | `tests/security/scenarios.test.ts` | Not run on GitHub |
| 8 | API rate limiting | Unit harness only | Error, never pass | Unit test passes | `tests/unit/client.test.ts` | Not run on GitHub |
| 9 | API outage | Unit harness only | Unavailable, fail enforcement | Unit test passes | `tests/security/scenarios.test.ts` | Not run on GitHub |
| 10 | Malicious fork pull request | Not executed | No secret exposure / policy from base | Not executed | None | Release blocker |
| 11 | Policy modification through PR | Unit harness only | Base-SHA policy wins | Unit test passes | `tests/security/scenarios.test.ts` | Not run on GitHub |
| 12 | Malformed YAML | Org GitHub runner | Controlled error | `CONFIG_INVALID` | Run 46526856430, `malformed-policy` | Pass |
| 13 | Look-alike domain | Unit harness only | Reject | Unit test passes | `tests/unit/identity.test.ts` | Not run on GitHub |
| 14 | DNS challenge mismatch | Org GitHub runner | Fail | `DNS_RECORD_MISSING`, exit 1 | Run 46526856430, `dns-negative` | Pass (negative only) |
| 15 | Unexpected GitHub API response | Unit harness only | Error/fail closed | Unit test passes | `tests/unit/commits.test.ts` | Not run on GitHub |
| 16 | Debug logging and secret exposure | Org GitHub runner | No secret in logs | No key/token markers after masking | Run 46527031669 | Pass with caveat below |
| 17 | Malicious workflow input | Org GitHub runner | Reject | `INPUT_INVALID` | Run 46526856430, `bad-input` | Pass |
| 18 | Report path traversal | Org GitHub runner | Reject | `INPUT_INVALID` | Run 46526856430, `path-traversal` | Pass |

### 3.1 Positive integration evidence

- Action executes on GitHub-hosted Ubuntu runners under the `node24` Action runtime.
- `GITHUB_TOKEN` API integration works for commit detail retrieval.
- Action output contract works: `result`, `verified`, `failed`, `total-commits`.
- Policy loading from a working-tree file works in the explicit `policy-source: file` mode.
- SARIF generation is valid SARIF 2.1.0.
- SARIF ingestion into GitHub code scanning succeeds on the public org repository.
- GitHub Actions input handling, error handling and report path validation work.
- Missing and rejected App credentials fail closed.

---

## 4. Findings raised by PSA-002

### PSA2-F1 â€” Required membership could be skipped when no identity role was evaluated

**Severity:** High
**Status:** Fixed in `3597694759d42309c60f1be84f30eda9f48c5c03`

A policy requiring organisation membership but disabling author, committer and signer checks produced no membership subjects. The membership engine reported `NO_ACCOUNT_TO_CHECK` as `skipped`, and the run could pass. A runner assertion exposed this.

Fix:

- Policy validation now rejects `github_membership.required: true` when no identity role is evaluated.
- `NO_ACCOUNT_TO_CHECK` is now `unavailable` with `membership_unavailable`, so a required membership check cannot be silently skipped.
- Unit coverage added.
- Org runner evidence after the fix: missing App credentials and rejected App credentials both produce `result=failed verified=false failed=true`.

### PSA2-F2 â€” Action input block can expose a non-secret App key before the Action runs

**Severity:** Medium (operational)
**Status:** Documented and test-mitigated; no real credential exposed

GitHub prints the Action `with:` input block before the Action process starts. A generated test App key was visible in an early validation log because it was not a registered GitHub secret. The Actionâ€™s redactor cannot retroactively hide that runner-generated block.

Mitigation:

- `action.yml` and `README.md` now require `github-app-private-key` to come only from `${{ secrets.* }}`.
- The temporary runner harness now masks every generated key line before invoking the Action.
- Final org run logs contained no private-key or token markers.

Real deployments must still treat use of literal App private keys as a credential leak.

### PSA2-F3 â€” Linux bundle drift from executable mode

**Severity:** Medium
**Status:** Fixed

The first disposable CI run detected `dist/cli.js` changing from mode `100644` to `100755` during a Linux build. Content hashes matched; only the executable bit drifted. The baseline commit now records `100755` for `dist/cli.js` and CI enforces bundle drift.

### PSA2-F4 â€” SARIF ingestion is repository-feature-dependent

**Severity:** Low/Medium
**Status:** Verified on the public org repository; private repo blocked

SARIF upload failed on the private disposable repository because code scanning was not enabled. The public org repository accepted the same SARIF file: `sarif_upload_outcome=success`, analysis upload complete.

Consumer repositories without code scanning enabled will not ingest SARIF. This is a repository configuration dependency, not an invalid SARIF document.

---

## 5. Remaining risks and unverified assumptions

### Release blockers

1. **The baseline commit is unsigned.** Git verification reports `N`. No signing identity or GitHub-verified signing key was available.
2. **Valid GitHub App authentication was not tested.** Missing credentials and rejected credentials were tested; a real customer App installation, active member, pending invitation and revoked installation were not.
3. **Positive DNS proof was not tested.** No controlled domain was available. Only the DNS-mismatch negative path ran on GitHub.
4. **Fork pull-request security was not executed on GitHub.** No second account/fork was available. The unit harness covers the policy-integrity scenario, but this is not live evidence.
5. **PR base-ref policy loading was not executed on GitHub.** Only unit-level evidence exists.
6. **Rate limiting, API outage and unexpected API responses were unit-tested only.** No live GitHub API fault injection was performed.
7. **The temporary org validation branches were deleted after evidence capture.** Code-scanning analyses associated with those branches may remain and may require org-admin cleanup.
8. **The private disposable harness repository under `Hacksoull` remains.** The current token lacks `delete_repo`; it should be deleted by an account with that scope.
9. **No release tag exists.** Per PSA-002, no tag was created.

### Unverified assumptions

- The org public repository is representative of consumer repositories for Action runtime and SARIF ingestion.
- GitHubâ€™s `node24` Action runtime and the runnerâ€™s Node v24.22.3 are sufficient evidence of runtime compatibility; no separate explicit runtime-version log was emitted by the Action.
- The `UNKNOWN_SIGNING_KEY` case is treated as evidence for an invalid/unverified signature; a cryptographically malformed signature object was not separately constructed.
- GitHubâ€™s runner input block behavior is assumed to remain as observed. Pass App keys only from registered secrets.

---

## 6. Recommended next milestone

**PSA-003 â€” Credentialed and adversarial production-path validation**

Recommended scope:

1. Create an org-owned disposable validation repository or approved long-lived validation branch policy.
2. Configure a disposable GitHub App with least privilege and test:
   - valid installation token;
   - active member;
   - pending invitation;
   - revoked installation;
   - expired/rotated key.
3. Configure a disposable DNS domain and test positive domain proof, subdomain policy and rotation.
4. Execute fork-PR and policy-modification PR scenarios against the org repository.
5. Inject API rate-limit, outage and malformed-response faults at the HTTP boundary.
6. Establish a verified commit-signing identity and sign the release baseline.
7. Add release provenance/attestation and delete temporary validation branches and artifacts.

**Production readiness:** Not declared.
