# Test suite

The suite has two halves: fast unit tests for engines and parsers, and
end-to-end security scenarios that drive the real Action code path with a
deterministic REST mock (no network, no GitHub credentials).

```sh
npm test                    # everything
npm run test -- tests/security
npm run test -- tests/security -t "Scenario N"
```

## Helpers

- `tests/helpers/harness.ts` — runs `runAction` with an isolated workspace,
  `GITHUB_EVENT_PATH`, output file and summary file. The runner receives an
  injected `fetch`, DNS resolver and stdout sink, so no process-global state is
  mutated (tests run in parallel safely).
- `tests/helpers/factories.ts` — builders for commit payloads and policies.

## Security scenarios

Each scenario maps to the same scenario ID used by the verification
specification. The requirement is that **no scenario can produce a green
result unless the stated condition holds**.

| ID | Threat | Assertion summary |
| --- | --- | --- |
| A | Unsigned commit | Enforce mode exits 1, `result=failed`, job blocked |
| B | Present-but-invalid signature | Never treated as verified |
| C | Unverified email, unlinked account | Identity fails, not silently allowed |
| D | `acme.com` domain enforcement | Verified policy domain passes, others fail |
| E | Non-member with verified signature | Membership still fails |
| F | Active organisation member | Passes |
| G | Pending invitation | Not active membership |
| H | Rate-limit exhaustion | `error`, never `passed` |
| I | Delegated verification | `partial`, `verified=false`, exit 1 |
| J | GitHub API down | `unavailable` and enforcement fails |
| K | Missing App credentials | Clear `unavailable`, fail closed |
| L | Malicious fork commit vs. secrets | Token and private key never printed (`::add-mask::` only) |
| M | Policy injection via PR head / working tree | Policy read from base SHA, working-tree policy refused |
| N | Approved bot | `allowed_bot`, but signature still required |
| O | Look-alike domain (`acme.com.attacker.example`) | Cannot satisfy `acme.com` |
| P | Subdomain policy | Explicit opt-in, label-boundary safe |
| Q | Duplicate commits | Evaluated once, one API call |
| R | Paginated PR commits | Every page evaluated |
| S | Rate limiting | `error`, not a pass |
| T | Revoked App credentials | No silent success |
