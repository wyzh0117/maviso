# Isolated Maviso App Launch Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox syntax for tracking.

**Goal:** Add a narrowly scoped, opt-in app launch mode that proves the shipped Maviso executable can reach its initial UI and exit without touching a user's existing data, preferences, credentials, or documents.

**Architecture:** The normal no-argument app launch remains unchanged. The explicit acceptance flag is validated before AppKit starts and can create only a fresh direct child of the system temporary directory. Acceptance wiring uses volatile theme preferences, an in-memory credential store, temporary app data and worker HOME/TMPDIR, plus a zero-request worker policy and native denial for model operations. An owned-root marker gates cleanup.

**Tech Stack:** Swift 6 / AppKit / XCTest, TypeScript worker acceptance policy, Node test runner, existing native integration harness.

**Spec:** Parent task message for isolated Maviso startup smoke; baseline observations in main.swift, WorkspaceWindowController.swift, NativeHostServices.swift, and WorkerConnection.swift.

## Global Constraints

- Default production launch continues to use standard preferences, Keychain, and the existing Application Support path.
- Acceptance mode requires an explicit absolute, fresh, non-symlink path directly under NSTemporaryDirectory(); any ambiguous or unsafe argument fails before NSApplication.shared.
- Acceptance mode uses no persistent credentials, user documents, model API, or model network requests.
- Only the temporary root created by the acceptance session may be removed, and only after validating its owner marker and canonical path.
- Preserve the existing sanitized app candidate and all original/production app data.

## Review Focus

- Malformed, duplicate, relative, outside-temp, symlink, and already-existing paths must fail closed.
- No acceptance path may construct KeychainVault or read/write UserDefaults.standard.
- Worker and native utility child HOME/TMPDIR must resolve under the fresh root.
- A zero HTTP budget must reject the first provider request before the injected transport runs.
- Normal app termination must stop the owned worker before deleting the owned root; timeout or unknown ownership must preserve the root.

---

### Task 1: Launch mode and owned temporary root

**Files:**
- Create: apps/macos/Sources/MavisoNative/IsolatedAcceptanceLaunch.swift
- Create: apps/macos/Tests/MavisoNativeTests/IsolatedAcceptanceLaunchTests.swift

**Interfaces:**
- Produces: strict argument parsing, an owned root session, in-memory credentials, and volatile theme preferences.
- Consumes: the system temporary directory and explicit app arguments.

- [ ] Write tests for default production selection, accepted fresh root, unsafe argument rejection, environment subdirectories, and owner-checked cleanup.
- [ ] Run the new Swift tests and observe the expected missing-type failures.
- [ ] Implement the smallest root/session/preferences/credential types.
- [ ] Rerun the focused tests.

### Task 2: Route every app-owned dependency and deny model work

**Files:**
- Modify: apps/macos/Sources/MavisoNative/NativeHostServices.swift
- Modify: apps/macos/Sources/MavisoNative/WorkerConnection.swift
- Modify: apps/macos/Sources/MavisoNative/SubprocessEnvironment.swift
- Modify: apps/macos/Sources/MavisoNative/WorkspaceWindowController.swift
- Modify: workers/tasks/src/acceptance-policy.ts
- Modify: tests/worker/acceptance-policy.test.ts
- Modify: apps/macos/Tests/MavisoNativeTests/SubprocessEnvironmentTests.swift

**Interfaces:**
- Acceptance services receive the owned root session and bundled resources.
- Production initializers retain their current defaults.

- [ ] Add focused tests that show zero-budget fetch rejection before transport and native model/task denial.
- [ ] Run them and observe the expected failure.
- [ ] Wire in-memory preferences/credentials, temporary worker directories, and fail-closed model guards.
- [ ] Run focused Swift and Node tests.

### Task 3: Opt-in app delegate and real executable startup smoke

**Files:**
- Modify: apps/macos/Sources/MavisoApp/main.swift
- Modify: apps/macos/Sources/MavisoNative/WorkspaceWindowController.swift
- Modify: apps/macos/Tests/MavisoIntegrationTest/main.swift
- Create: apps/macos/Tests/MavisoIntegrationTest/IsolatedAppLaunchSmoke.swift
- Create: scripts/native-isolated-launch-smoke.sh

**Interfaces:**
- The app accepts --maviso-isolated-acceptance-root <path>; --maviso-isolated-acceptance-autoclose is valid only with that mode.
- The actual candidate executable emits one bounded readiness record and exits through the native lifecycle after the local host-ready handshake.
- The smoke runner uses a unique temporary root, exact candidate executable path, and a bounded child-process watchdog.

- [ ] Write harness tests/entry validation before production launch wiring and observe red.
- [ ] Add the opt-in delegate wiring and auto-close readiness hook.
- [ ] Build to a new isolated output/cache path and verify app/runtime signatures.
- [ ] Run the actual app executable startup/exit smoke in the approved macOS context, then verify root removal.

## Completion Contract

Run focused Swift tests, the worker acceptance-policy test, typecheck/build for affected worker code, a Release app build in a new output directory, and the actual isolated app startup/exit smoke. Report any failure or skipped stage by exact command and preserve the previous sanitized candidate.
