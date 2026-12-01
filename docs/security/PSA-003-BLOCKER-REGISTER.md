# PSA-003 Blocker Register

Updated after PSA-003 B-04 negative DNS validation.

| ID | Item | Status | Evidence / note |
|---|---|---|---|
| PSA3-B02 | Live GitHub App authentication | Closed | Run 46542320992 |
| PSA3-B03 | Active, pending, and non-member membership states | Closed | Runs 46542320992, 46619344228, 46620188749 |
| PSA3-B04-POS | Positive live DNS ownership | Closed | Run 46625665339 |
| PSA3-B04-N1 | Wrong expected challenge | Closed | Run 46626559438 |
| PSA3-B04-N2 | Missing TXT record | Closed | Run 46626608576 |
| PSA3-B04-N3 | Multiple TXT records exact match | Closed | Run 46629945922 |
| PSA3-B04-N4 | Injected resolver failure classification | Closed | Local test suite |
| PSA3-B04-CLEANUP | Remove B-04 test TXT records | Open | Both values intentionally retained for this test sequence |
| PSA3-B04-REMOVAL | Live removed-record rejection | Deferred limitation | Not executed because the records must remain published |
| PSA3-B04-TIMEOUT | Live public-DNS timeout | Deferred limitation | Nondeterministic without controlled resolver/network; injected tests cover classification |
| PSA3-B04-LOOKALIKE | Live look-alike-domain DNS test | Deferred limitation | Unit/security coverage exists; no live look-alike zone was used |
| PSA3-B04-EXPIRY | Challenge expiration | Open limitation | Not supported by the current policy schema or verifier |
| PSA3-B05 | Live fork-PR security validation | Pending | Inspection complete in `PSA-003-B05-INSPECTION.md`; live scenarios not yet executed |

No release tag exists, and PSA-003 does not claim production readiness.
