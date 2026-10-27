# Maviso native host — Task 0

This is a **new** AppKit + WKWebView implementation, not a wrapper around the previous Workbench. It targets **macOS 26+**. There is intentionally no earlier-system compatibility promise.

## Build and run

```sh
# macOS 26, Xcode 26+ selected; no third-party Swift dependencies
bash scripts/native-build.sh
open dist/Maviso.app
```

The app bundle is ad-hoc signed for local development, **not** Developer ID signed or notarized. No paid membership or publication channel has been selected. `apps/workspace/dist` is copied as the trusted workspace when present; otherwise the fresh Task 0 editable validation workspace is used. The fallback explicitly says edits are not persisted and later product capabilities are unavailable.

## Actual native verification

```sh
DEVELOPER_DIR=/Applications/Xcode_26.6.app/Contents/Developer bash scripts/native-ci.sh
```

The path is the current hosted-runner candidate, not an assertion about the actual toolchain. `artifacts/native/toolchain.txt` records Xcode, SDK, OS, architecture and Swift versions. The script runs XCTest boundary tests, creates a real NSApplication + NSWindow and both WKWebViews, performs runtime checks, and captures the **native window** with macOS `screencapture -l`. If this fails, the test fails; it does not substitute a CSS/browser screenshot.

Outputs:

- `results.json`: pass/fail checks, OS and screenshot provenance.
- `light-<actual-width>x<actual-height>.png`, `dark-<actual-width>x<actual-height>.png`, and `dark-resized-<actual-width>x<actual-height>.png`. The harness requests a suitable public CoreGraphics display mode, records the actual dimensions, checks the 1440×900 content baseline, and restores the original display mode.
- `browser-failure-<actual-width>x<actual-height>.png`, `browser-recovered-<actual-width>x<actual-height>.png`.
- `reduced-transparency/results.json` and `reduced-transparency-<actual-width>x<actual-height>.png`: separate process reading the real system accessibility preference. CI explicitly disables that preference for the baseline, then enables it for the accessibility run, and restores its original value via a shell trap.
- `swift-tests.log`, `runtime.log`, `toolchain.txt`; only public synthetic document and webpage text is used.

The real application controls contain an `NSGlassEffectView`, and their view is assigned to its `contentView`. They are not painted as an opaque sibling over hidden glass. Native AppKit is responsible for the material's system accessibility adaptation. Human inspection of the actual screenshots is still required to certify visual clarity and visible glass; a passing class-name check alone does not prove the material looks correct.

## Bridge contract

Trusted origin: `maviso://app/`, only the main frame at `/` or `/index.html`. Navigation outside that explicit document allowlist is canceled. Subframes cannot load or use the privileged bridge. The bundle scheme handler rejects traversal, symlink escape, missing or unrecognized asset types. Workspace CSP blocks external script, connection, frame, object and form actions.

```js
window.webkit.messageHandlers.mavisoHost.postMessage({id:'1',method:'host.ready',params:{}})
// Native response: window.maviso.receive({id:'1',result:{...}})
// Native error:    window.maviso.receive({id:'1',error:{code:'HOST_REJECTED',message:'...'}})
// Native event:    window.maviso.emit({type:'browser.state',payload:{...}})
```

The injected bridge additionally offers `window.maviso.request(method, params)` and `window.maviso.on(type, callback)`. Each request has a timeout; responses are encoded with JSONSerialization rather than interpolating arbitrary text into code.

| Method | Parameters / purpose |
| --- | --- |
| `host.ready`, `host.capabilities` | `{}`; actual capability flags (file/task/Keychain currently false) |
| `theme.set` | `{theme:'light' \| 'dark'}`; no automatic third theme |
| `browser.setFrame` | `{x,y,width,height,visible}` in trusted workspace viewport CSS pixels; native clips to view bounds and accounts for page zoom |
| `browser.navigate` | `{url}`; HTTP/HTTPS only, no credentials in URL |
| `browser.back`, `browser.forward`, `browser.reload` | `{}` |
| `browser.quoteSelection` | `{}`; native-validated current selected-text snapshot only |

Events: `theme.changed`, `host.loaded`, `host.resize`, `browser.state`, `browser.failed`, `browser.blocked`, `browser.quote`, `host.error`.

The workspace must update `browser.setFrame` on ResizeObserver, active tab changes and collapse/expand. Hiding a browser must send `visible:false`. Switching away does not reload its page. Task 0 supplies one browser instance; multiple browser tabs belong to Task 4.

## Browser isolation and quoting

The external browser has a different configuration and nonpersistent website data store, and **no `mavisoHost` handler**. Its selection observer runs only in `WKContentWorld.world(name:"MavisoSelection")`, with a separate handler invisible to webpage scripts. It cannot access files, credentials or jobs. Page dialogs/new windows are restricted and local/application/active schemes are refused. Unknown bridge methods are rejected; there is no arbitrary shell method.

Selection capture requires nonempty body text, a completed trusted drag/mouseup and hover within an actual per-line `Range.getClientRects()` rectangle. Gaps in a multiline bounding box do not count. Sensitive/editable fields, synthetic events and active drags are excluded; Escape, scrolling, navigation and history URL changes clear stale selection. Ranges crossing an editable middle element are excluded as well as sensitive endpoints. The native source URL must match the captured URL and current main-frame URL, and no capture is accepted during a load. A native quote control preserves the selected snapshot across focus transfer. Command-Option-Q provides a keyboard path. URL and capture time come from native state, not page claims. Text is inserted as text nodes by the fallback workspace, not HTML.

Task 4 still owes a complete user-driven multiline quote end-to-end acceptance run, extended hover-transition polish, multiple tabs, page/login coverage and production source persistence. Task 0 unit/VM tests must not be labeled as that broader real-site acceptance.

## Future narrow capabilities

`TaskLauncher`, `AuthorizedFileAccess` and `CredentialStore` are narrow interfaces, deliberately unimplemented here. Later work may use a bundled Node process with stdio, explicit user-selected file references and Keychain. No listener/control server or arbitrary executable bridge is part of this app. The loopback Python static fixture server is started only by test shell scripts and serves public synthetic HTML.

## Verified Task 0 baseline

[Native CI run 40470707781](https://github.com/wyzh0117/maviso/actions/runs/40470707781), commit `a9c0341d00e33471478d8738b4b61dfac18d0aac`, passed on macOS 26.6.2 (25G83), Xcode 26.6 (17F113), macOS SDK 26.5, Swift 6.3.3, arm64. Six Swift boundary tests passed; the actual native baseline passed 31 checks with 6 PNGs, and the real Reduce Transparency run passed 32 checks with 7 PNGs. The screenshots were visually inspected: original logo/clear text, visible native top material, correctly bounded editor, aligned browser at 1.15 zoom, and readable reduced-transparency UI. Content baseline is 1440×900; PNG is 1440×932 including native titlebar. Native keyboard input, native click focus-return and independent wheel scrolling are exercised; they are not DOM text/scroll replacements.

Evidence: `artifacts/native-task0-verified/artifacts/native/`, including `results.json`, `reduced-transparency/results.json`, logs and PNGs. Artifact ZIP SHA-256: `ba78e4443123c12d2f7ee59dfc0fd8185811df5e5fafe81c6b9548dc152ba6bd`. Earlier failed runs remain separately retained. This validates the minimal architecture, **not** the full application or Task 4's user-driven multiline quote suite. Full native service integration is in progress and must receive its own tests.

Linux authoring tests currently cover selection, preference restoration and fixture lifecycle; native code still requires macOS CI. Tests were authored before new native implementations, but the unavailable Linux Swift/AppKit runtime prevented local red/green execution. Actual CI results, not syntax inspection, determine native completion.

## Official API references

- [Apple: NSGlassEffectView](https://developer.apple.com/documentation/appkit/nsglasseffectview)
- [Apple: Build an AppKit app with the new design, Glass section](https://developer.apple.com/videos/play/wwdc2025/310/)
- [Apple: isolated-world script handler](https://developer.apple.com/documentation/webkit/wkusercontentcontroller/addscriptmessagehandler(_:contentworld:name:))
- [Apple: WKContentWorld](https://developer.apple.com/documentation/webkit/wkcontentworld)

Original logo SHA-256: `ba5c8163092d5d3eb8865bb4437e14b9bd0497a0af4e38b030649eab59ae923d`; the image pixels were inspected before copying, and its transparency and aspect ratio are preserved.

## Full product packaging (separate from architecture proof)

- `npm ci && npm run build` creates `dist/workspace` and `dist/worker/worker.cjs`.
- On macOS 26 arm64, `bash scripts/package-runtime.sh` must finish its actual runtime smoke gate, or restore that exact successful runtime archive with executable modes intact.
- `bash scripts/native-build.sh --full` refuses missing UI/worker/tools or failed runtime evidence. It produces `dist/Maviso.app` and a mode-preserving `dist/Maviso-macos26-arm64.zip`.
- `bash scripts/native-test.sh` deliberately builds `--proof-only`; that output is named `MavisoProof.app` / `MavisoProof-macos26-arm64.zip`. It is not the full product. A product bundle never silently substitutes the proof HTML.
- The full app contains the PDFKit CLI and all private worker/runtime resources. Upstream LibreOffice nested signatures are verified and preserved; the app is ad-hoc signed, not Developer ID signed or notarized.
- Native global controls reside inside `NSGlassEffectView`, emitting `host.action`; `host.state` updates their state without giving web content arbitrary native controls. Relative original resources use scoped `files.openResource`, never an absolute-path bridge.
- Dialogs cancel after nine minutes; worker RPC deadlines terminate the worker after fifteen minutes. Stateful JS promises wait for that authoritative native completion rather than reporting an early failure followed by a late save/import.

### Full native acceptance

Run `bash scripts/native-integration-test.sh --build-only` without any live credential. A separate trusted step runs `bash scripts/native-integration-test.sh --run-only` against the recorded, hash-checked executable. The default run makes no model API calls. Only the test executable recognizes `MAVISO_DEEPSEEK_TEST_KEY`; the product executable does not.

When that optional environment secret is explicitly authorized, the harness uses a unique temporary Keychain service and the actual native secure input sheet. It initializes a private official-origin-only policy with a hard maximum of 16 actual HTTP calls including retries. Ordinary outputs are bounded to 256 tokens and the single image-guided planning request to 1024. Capabilities/chat/discovery use the actual UI; image-generation/cancellation/negative-model subtests use the same trusted page bridge with synthetic native-prepared media. No credential is placed in JavaScript, arguments, clipboard, ordinary logs or screenshots. The shell removes the secret from compiler, logger and fixture-server environments, and performs cleanup plus a literal artifact scan even on failure. Live results are a separate gate; skipped is not a live pass.

The acceptance evidence records whether Microsoft PowerPoint is actually installed. LibreOffice/PDFKit preview success is not represented as Microsoft Office interoperability certification.
