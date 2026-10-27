# Document subsystem implementation plan

Goal: implement the assigned import/standard-format interface without modifying contracts or native integration.
Architecture: original OOXML structure is authoritative; binary DOC uses bounded CFB inventory plus a separate hardened converter; standard HTML is readable without private state.
Stack: installed adm-zip, fast-xml-parser, sanitize-html, linkedom, marked; Node 24.
Spec: ../../docs/document-pipeline-research.md and supplied development specification.

- [x] Add failing tests for sanitization, HTML/Markdown structure roundtrip and auxiliary-attribute removal; implement `standard.ts`.
- [x] Add failing complex/original DOCX and malformed ZIP/XML tests; implement `xml.ts`, `ooxml.ts`.
- [x] Add failing genuine DOC, encrypted/invalid CFB and cancellation tests; implement `cfb.ts`, `convert.ts`.
- [x] Implement staged `importDocument` orchestration in `index.ts`, read-only originals, provenance/issues/coverage and cleanup tests.
- [x] Run targeted tests, full npm test and typecheck; document actual failures and native/package boundaries. No commits.

Review focus: no script/external-file activation; no missing nested table/image/note; no silent unknown object loss; no overwrite or unrelated cleanup; no claimed sandbox/Word compatibility from a Linux converter pass.

Verification and limitations are recorded in README.md. Native AppKit integration, stable-runtime packaging, signing and OS-sandbox acceptance remain separate parent-owned gates.
