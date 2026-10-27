# Native host integration plan

Approved boundary: `docs/native-integration-api.md`, parent worker JSONL protocol, Task 0 successful native proof run 40470707781. No old Workbench code, no public release, no real secrets in tests.

1. Write Swift behavioral tests for scoped grants, safe media asset resolution, model-origin binding and JSONL framing; retain Task 0 regressions. Linux cannot run Swift; CI must establish red/green and native interactions.
2. Add native PDFKit renderer CLI (`MavisoRenderPDF input.pdf outputDirectory`) with all-page PNG output and fail-closed staging; build artifact bundled under Helpers.
3. Add private worker transport: bundled Node + Worker/worker.cjs, bounded 24 MiB JSONL, request IDs, event forwarding, cancellation/death errors, no shell or local control server.
4. Add native file grants/pickers, origin-bound public model configuration and Keychain-only secrets. Native secure input is the only key entry path. Long user operations have native cancelable lifetime and no 15-second false-success/late-write race.
5. Wire exact document/media/task/output methods into trusted host only. Cache verified worker-owned document roots for media-only `maviso-file` resources; no HTML/JS/PDF execution through that scheme.
6. Add browser tab registry preserving history, active overlay/frame and tab-scoped events/quotes. Keep all untrusted views without privileged bridge.
7. Bundle full workspace, worker and successful runtime only; preserve LibreOffice upstream signature, sign only our executable/outer app without recursive force, preserve runnable app metadata in ZIP.
8. Run Swift tests + existing real AppKit proof + integrated real workspace/worker smoke tests. Inspect actual screenshots, retain any failure evidence, and report unverified signing/user-paid API gates honestly.
