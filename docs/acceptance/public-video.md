# Packaged public-video acceptance (bounded, secret-free)

This is an additive test of **the relocated application's actual `Worker/worker.cjs`**, launched by its own `Runtime/node/bin/node`. It does not import repository packages, replace the downloader, inject source expectations, or call a model. It does not establish YouTube/platform support.

## Public source and permission

The [official MDN video-element example](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/video) links `/shared-assets/videos/flower.mp4`. On 2026-10-27 the [actual HTTPS resource](https://developer.mozilla.org/shared-assets/videos/flower.mp4) returned HTTP 200, `video/mp4`, and **1,128,375 bytes**. Its SHA-256 is:

```text
0cd83d944a6ca7822b4a8306cecc60a36e859b041f6702c6a1ad9ead78924451
```

The bytes were compared equal to the official archived MDN repository's [`live-examples/media/cc0-videos/flower.mp4`](https://github.com/mdn/interactive-examples/blob/13024db581b08fae11a0ca229497198b9b0534e7/live-examples/media/cc0-videos/flower.mp4). Its pinned [CC0-1.0 LICENSE](https://github.com/mdn/interactive-examples/blob/13024db581b08fae11a0ca229497198b9b0534e7/LICENSE) SHA-256 is `36ffd9dc085d529a7e60e1276d73ae5a030b020313e6c5408593a6ae2af39673`.

A research probe of these exact bytes reports H.264 video, AAC audio, and container duration 5.055 seconds. The smoke uses those facts only to check the result; it **does not feed them to production verification**. If yt-dlp's source metadata lacks duration or tracks, the application's `unverified` result remains `unverified` even though the pinned file decodes completely.

## Integration command

Run after ZIP extraction into the existing Unicode/space relocation directory, **without a model-key environment**. All temporary documents and evidence must be outside the signed application:

```bash
APP="/path/to/Relocated 满视 Workspace/Maviso.app"
OUT="/path/to/external-acceptance/public-video"
/usr/bin/env -i PATH=/usr/bin:/bin:/usr/sbin:/sbin \
  HOME="$RUNNER_TEMP" TMPDIR="$RUNNER_TEMP" LANG=en_US.UTF-8 \
  "$APP/Contents/Resources/Runtime/node/bin/node" \
  tests/native/public-video-smoke.mjs "$APP" "$OUT"
```

The output is `$OUT/public-video-results.json`. Preserve it even on nonzero exit. Do not add `|| true` to a full-verification gate:

| Exit | Meaning |
| --- | --- |
| 0 | Production reports verified; real download, pinned bytes, production probe/full decode, network observations and cleanup all passed. |
| 2 | Real download/probe/full decode succeeded, but production truthfully reports **unverified source completeness**. This is evidence of the public transport path, not a complete-media green result. |
| 1 | Failure, cancellation, preserved-link fallback, changed source, missing observation or cleanup failure. The evidence retains the production media state when available. |
| 64 | Invalid CLI. |
| 124 | Last-resort time bound; all observed process groups killed, private CC0 test data may remain. Never a passing acceptance. |

Actual macOS execution remains the parent acceptance workflow's responsibility; local Linux self-tests are not a packaged-Mac result.

## Bounds and evidence

- Exactly one fixed `media.capture` RPC, using one private `initialize`, `document.new`, `document.root` and bounded `tasks.get` polling. No arbitrary URL or credential CLI exists.
- A HEAD preflight requires the unchanged 200/type/length; redirects and changed content are refused. Actual captured bytes and production SHA must equal the independently pinned CC0 source.
- 85-second cancellation deadline leaves cleanup time within the 90-second bound; an 89-second hard-stop watchdog kills the observed groups, writes failure evidence and exits 124 if cancellation itself stalls. The worker receives SIGTERM (its existing handler kills its registered tool groups); the harness also kills and checks the observed tool process groups, including after an unexpected worker exit.
- A test-only `--import` observer in the same file subscribes to Node's [documented diagnostics channels](https://nodejs.org/docs/latest-v24.x/api/diagnostics_channel.html) and async-resource lifecycle. It does not substitute DNS, HTTP, yt-dlp, ffprobe or FFmpeg. It records actual worker DNS lookup count, local proxy connections, upstream connections/received bytes, child lifecycle, and model-fetch attempts. The production public-DNS filter and authenticated loopback proxy remain unchanged.
- The observer terminates the worker if upstream received bytes exceed **5,000,000** across metadata/download requests, an unexpected non-HTTPS upstream appears, or any worker fetch/model attempt occurs. Like a streaming byte limit, the crossing socket chunk can already have reached the process; the guard is not a kernel ingress quota or a sandbox for a compromised downloader. Captured output must also match the known 1,128,375-byte file exactly.
- Zero model calls is supported by no credential/model-task inputs plus zero observed worker-fetch/model events. No API key is read from Keychain. The model acceptance policy and all live model tasks are absent.
- Evidence separately records `actualPublicTransfer`, `actualDecode`, `sourceCompletenessVerified` and `honestFallback`. An outer workflow may accept the first two plus honest unverified fallback as **fallback acceptance**, but must not label that strict-completeness/full-VOD success.
- Evidence stores fixed public source metadata, booleans, counters, allowlisted states/stages, digests and numeric durations/tracks. Raw child stdout/stderr, command arguments, proxy tokens, headers, environment, private paths and arbitrary error text are not persisted. Normal cleanup removes the temporary downloaded clip/document; the signed bundle is never written.

Dependency-free harness self-tests (no public downloads/model calls):

```bash
node tests/native/public-video-smoke.mjs --self-test
```

They exercise the actual synchronous emergency writer in a subprocess that exits 124 (including JSON content, private permissions and refusal to overwrite), honest unverified/fallback classification, evidence redaction, confinement, the byte budget, split stdio protocol, real local DNS and child observations, and fail-closed unexpected-upstream handling. Production runtime fingerprint remains `aaeced4378d3026b72535532c936be5eeb10947064f184354648df223ea6b1fd`.
