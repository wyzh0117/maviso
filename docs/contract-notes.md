# Integration contracts (implementation reference)

- HTML is canonical for rich documents. Blocks carry sanitized semantic HTML (table rowspan/colspan and nested tables remain HTML, not flattened strings); sources and media use ordinary relative paths and standard links. Stable data IDs are optional editing aids, never a prerequisite for reading content.
- Native editor RPC is `window.maviso.request(method, params)` as installed by native HostBridge; serialized messages `{id,method,params}`, callback receive and event emit. External browser never gets that bridge.
- The worker receives private stdio JSON lines only. Native resolves selected-file tokens and injects ephemeral credentials into worker messages, never into frontend responses. No loopback HTTP command server and no generic shell dispatch.
- Explicit native secure text fields collect/save keys in Keychain. Settings web UI sees connection metadata and credential state only. Key replacement/removal/endpoint-origin change is explicit.
- AppKit maintains browser instances by tab IDs and overlays the active one into frontend-reported bounded right-pane rect. Workspace layout/scroll changes update rect; hiding or switching browser clears quote snapshot, not page history.
- UI-only controlled fault fixtures are labeled test fixtures and not counted as live provider acceptance. Production Node adapter is independently tested against live bounded endpoints; full native→provider gate recorded separately.
