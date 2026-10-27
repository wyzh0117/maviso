# Maviso 0.1.0

Native macOS 26+ application for Apple silicon. Local ad-hoc signature only; **not notarized**. This private release does not change repository visibility.

Open the ZIP to extract `Maviso.app`. Node, document converters and media tools are bundled; no developer installation is required. Internet access and your own model credentials are required for online AI/search. Credentials are entered in a native secure field and stored in macOS Keychain, not in the editor or exported documents.

The accompanying `native-acceptance.json` records actual tested checks and the precise Office availability boundary. Deterministic Office files and rendered previews are tested, but LibreOffice rendering is not certification of every Microsoft PowerPoint or Word version. Unsupported complex source objects remain linked to preserved originals for review. Unknown video completeness is never promoted to verified.

`SHA256SUMS` identifies the exact app and evidence bytes. Exact covered LibreOffice core source and a verified runtime source addendum accompany this release. The addendum retains the actual macOS yt-dlp standalone dependencies and build recipes; FFmpeg source/configuration and Node/JavaScript dependency notices are also retained inside the application. The full upstream LibreOffice app is unmodified; its optional Base/Firebird database plugin has an upstream missing dependency and is not a Maviso feature.

The independent HTML acceptance report is delivered in the conversation, separately from this repository. Formal signing/notarization and all-version Office compatibility are not claimed.
