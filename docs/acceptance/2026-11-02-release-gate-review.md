# Release gate review — read-only proposal, NOT APPLIED

Automatic approval rejected changing the actual verifier's 16-budget/Keychain proof to two-request/session-memory proof and adding prerelease flags. The rejected operation did not execute and has not been retried. Main branch migration is separate and already explicitly authorized. Active tests retain the original substantive gate; proposed tests are archived as text, with their red log preserved.

## Exact old contract and meaning

- `scripts/release-verify.mjs:19` requires `liveModelGate.status === passed` and `maximum === 16`.
- Lines 20–21 require HTTP ledger length **greater than zero and at most 16**, sequential counters 1..N, each entry maximum16, accepted official methods/paths. **16 is a ceiling, not exactly16 paid calls and not a count of scenarios.**
- Lines 17–18 additionally require every native check passed and at least five actual screenshots. Line23 reads `keychainCleanup.trim() === true`; CLI line33 loads `artifacts/native-integration/keychain-cleanup.txt`.
- In authoritative `edf8bd4` history, `LiveModelGate.swift:88–223` uses a unique temporary Keychain service; lines90–96 write its identifier and remove only its items, reporting deletion success (success/item-not-found). The matching old shell cleanup at lines38–43 confirms the exact test service has no matching item. This proves creation/read/use/deletion through real Keychain for that owned service, not absence of every user's credential.
- That old live gate covers capability checks (authentication/text/structured output/image), actual UI chat, Search/Fetch discovery, an explicitly imported synthetic image, Brief-based generation and native export, an invalid-model provider failure and a corrected retry. It records a sequential ledger under a maximum16 budget. Its case outcomes still matter even though the verifier itself does not derive a scenario count from16.

## Current narrower producer

Current `apps/macos/Tests/MavisoIntegrationTest/main.swift:123–125,272` and `LiveModelGate.swift:105–118` enforce maximum2 and exactly a model-directory request plus synthetic chat. They use `SessionMemoryCredentialStore`, not the shipped Keychain-backed configuration backend. `scripts/native-integration-test.sh:45–57` writes `session-credential-cleanup.txt` after confirming memory cleanup metadata and removal of its temporary public configuration directory; it does not generate the old Keychain cleanup proof. This is a smaller smoke contract, not full replacement coverage.

Ordinary persistent-credential UI still needs proof of actual Keychain write/read/update/delete, connection/origin binding and accessibility/error behavior, duplicate operations and cancellation without orphaned items, and safe cleanup of an explicitly owned test entry. Memory-store tests cannot claim these operations passed. User's old maximum100 API permission does not authorize new persistent Keychain access or retrieving destroyed credentials.

## Exact rejected change, not applied

The proposal would have changed the verifier destructured input from `keychainCleanup` to `sessionCleanup`, maximum16 to2, ledger from 1..16 allowed calls to exactly GET models then POST chat (both maximum2), added explicit in-memory/not-used/cleared metadata assertions, changed CLI input to `session-credential-cleanup.txt`, and added `--prerelease --latest=false` to `gh release create`. It would have retained trusted successful main/workflow/commit/private-repo/native checks/screenshots/scan/archive predicates. **It would nevertheless substitute narrower coverage for the historical formal live/Keychain gate. That substitution is withdrawn as a way to satisfy the formal gate.** No user relaxation request is inferred.

## Next acceptable directions for coordinator review

1. Keep formal Release verifier intact and restore/complete applicable broad end-to-end cases, with fresh specifically authorized credential/persistence operations when needed. Preserve current two-request smoke as separately labelled evidence. No secret retrieval or API request occurs in this preparation.
2. If the user chooses a private development prerelease with disclosed gaps, design a separate evidence schema and human-reviewed policy; do not rename an incomplete formal result to passed. Proposed fields: `kind: private-development-preview`, `formalReleaseGatePassed: false`, exact source/ZIP digests, per-scenario pass/fail/not-run with evidence and owned-process cleanup, no-secret/private-path/source-license disposition, `realModelCoverage: catalog+chat only historical`, explicit unverified ordinary persistent UI/full provider generation. This is a **design only**; no alternative publishing code or workflow has been added.

The existing build/release scripts do **not** require a paid Apple Developer account, notarization or full Microsoft Office certification. `scripts/native-build.sh:43,52,60–67` uses local ad-hoc signatures and labels not notarized. Existing release notes disclose this. The current publisher lacks a prerelease metadata flag, but it was included in the rejected combined operation and remains unchanged pending coordinator review. Formal gate coverage gaps, not buying Apple membership, are the present issue.

Supporting local files: `approval-block.json`, `session-proof-red.log`, `session-proof-proposed-tests.ts.txt`. Do not execute proposal text as a patch.
