import AppKit
import ApplicationServices
import CoreGraphics
import CryptoKit
import Foundation
import Darwin
@testable import MavisoNative
import MavisoAcceptanceSupport

private struct ShippedLifecycleInput {
    let app: URL
    let executable: URL
    let manifest: URL
    let retainedBundle: URL
    let retainedMarkdown: URL
    let bundle: URL
    let markdown: URL
    let expectedHash: String
    let marker: String
    let reopenSuffix: String
}

private struct ShippedAXNode {
    let element: AXUIElement
    let role: String
    let subrole: String
    let identifier: String
    let title: String
    let description: String
    let help: String
    let value: String
    let roleDescription: String
    let enabled: Bool
    let frame: CGRect?

    var labels: String {
        ([title, description, help, value, roleDescription] + [subrole])
            .filter { !$0.isEmpty }
            .joined(separator: " ")
    }
}

private enum ShippedPanelKind { case open, save }

private struct ShippedAXPanel {
    let window: ShippedAXNode
    let nodes: [ShippedAXNode]
    let kind: ShippedPanelKind
}

private struct ShippedOwnedProcess {
    let pid: Int
    let command: String
}

private struct ShippedRecoveryState {
    let root: URL
    let file: URL
    let fileHash: String
    let updatedAt: String
    let target: String?
    let sourceHash: String?
    let savedVersion: Int
    let snapshotID: String
    let snapshot: [String: Any]

    var evidence: [String: Any] {
        [
            "documentRoot": root.path,
            "recoveryState": file.path,
            "recoveryStateSHA256": fileHash,
            "updatedAt": updatedAt,
            "target": target as Any? ?? NSNull(),
            "sourceSHA256": sourceHash as Any? ?? NSNull(),
            "savedVersion": savedVersion,
            "snapshotID": snapshotID
        ]
    }
}

@MainActor
private final class ShippedLifecycleHarness {
    private let verifier: IntegrationVerifier
    private let output: URL
    private var checks: [IntegrationCheck] = []
    private var screenshots: [String] = []
    private var actions: [String] = []
    private var notes: [String] = []
    private var processes: [Process] = []
    private var activeProcess: Process?
    private var activePID: Int?
    private var ownedHome: URL?
    private var ownedTemporary: URL?
    private var ownedExports: URL?
    private var input: ShippedLifecycleInput?
    private var startedAt = Date()
    private var processEvidence: [[String: Any]] = []
    private var checkpointEvidence: [String: Any]?
    private var freshSaveEvidence: [String: Any] = [:]
    private var overwriteEvidence: [String: Any]?
    private var txtEvidence: [String: Any]?
    private var failureDetail: String?
    private var outputCreated = false
    private var ownedRoot: URL?
    private var knownDescendants: [ShippedOwnedProcess] = []
    private var resourceAuthorized = false
    private var completedStages = Set<String>()

    init(verifier: IntegrationVerifier) {
        self.verifier = verifier
        self.output = verifier.output.resolvingSymlinksInPath().standardizedFileURL
    }

    func run() async -> Bool {
        var failure: String?
        do {
            guard let rawOutput = verifier.argument("--output"), rawOutput.hasPrefix("/"), !rawOutput.contains("\0"),
                  URL(fileURLWithPath: rawOutput).resolvingSymlinksInPath().standardizedFileURL.path == rawOutput else {
                throw HostError.invalid("--output must be a canonical absolute directory")
            }
            if FileManager.default.fileExists(atPath: output.path) {
                let values = try output.resourceValues(forKeys: [.isDirectoryKey, .isSymbolicLinkKey])
                guard values.isDirectory == true, values.isSymbolicLink != true else { throw HostError.invalid("--output must be an ordinary directory") }
            } else {
                try FileManager.default.createDirectory(at: output, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
            }
            outputCreated = true
            input = try validateInput()
            try validateOSAuthorization()
            try await runScenario()
        } catch {
            failure = error.localizedDescription
            failureDetail = failure
            record("shipped lifecycle runtime", false, failure ?? "unknown failure")
            try? writeAXEvidence("shipped-lifecycle-failure")
            try? await capture("shipped-lifecycle-failure")
        }

        // This defer-equivalent runs on every success/failure path. Only PIDs
        // captured as descendants of our own executable are eligible for cleanup.
        await cleanupOwnedProcesses()
        await cleanupOwnedHome()

        let requiredStages: Set<String> = [
            "cold_open", "hid_checkpoint", "sigkill_relaunch", "recovery_restore",
            "save_as", "overwrite_confirm", "txt_loss_confirm", "source_hash_boundary"
        ]
        let missing = requiredStages.subtracting(completedStages).sorted()
        if !missing.isEmpty {
            record("shipped lifecycle completed every required stage", false, "missing=\(missing.joined(separator: ","))")
        }
        return failure == nil && missing.isEmpty && checks.allSatisfy(\.passed)
    }

    var canWriteResults: Bool { outputCreated }

    func results(passed: Bool) -> [String: Any] {
        let resolvedInput = input
        var result: [String: Any] = [
            "status": passed ? "passed" : "failed",
            "scope": "Build40 actual shipped executable; fresh owned HOME/CFFIXED_USER_HOME; cold Markdown open; HID edit; recovery checkpoint; SIGKILL; separate-process relaunch; explicit recovery; owned save-as, overwrite and TXT-loss confirmation",
            "startedAt": ISO8601DateFormatter().string(from: startedAt),
            "finishedAt": ISO8601DateFormatter().string(from: Date()),
            "checks": checks.map { ["name": $0.name, "passed": $0.passed, "detail": $0.detail] as [String: Any] },
            "screenshots": screenshots,
            "actions": actions,
            "notes": notes,
            "processes": processEvidence,
            "os": ProcessInfo.processInfo.operatingSystemVersionString,
            "harnessExecutable": CommandLine.arguments.first ?? "unknown",
            "evidenceBoundary": [
                "dom": "No shipped-process DOM bridge, JavaScript injection, WebKit inspector or remote debugging is used. Accessibility exposes only normal AppKit/WebKit accessibility nodes.",
                "recovery": "Cold association and edit durability are independently read from the owned HOME recovery-state.json; restored content must appear in a subsequently saved file together with a post-restore marker.",
                "screenshots": "Screenshots corroborate visible normal UI only and are never sufficient for a passing check.",
                "hashes": "Manifest Markdown, overwrite sentinel, recovered Markdown and confirmed TXT are compared with independent SHA-256 values."
            ] as [String: Any]
        ]
        if let resolvedInput {
            result["shippedApp"] = resolvedInput.app.path
            result["shippedExecutable"] = resolvedInput.executable.path
            result["coldManifest"] = resolvedInput.manifest.path
            result["retainedColdBundle"] = resolvedInput.retainedBundle.path
            result["retainedColdMarkdown"] = resolvedInput.retainedMarkdown.path
            result["workingColdBundle"] = resolvedInput.bundle.path
            result["workingColdMarkdown"] = resolvedInput.markdown.path
            result["coldMarkdownSHA256"] = resolvedInput.expectedHash
            result["coldMarker"] = resolvedInput.marker
        }
        if let ownedHome { result["ownedHome"] = ownedHome.path }
        if let ownedExports { result["ownedExports"] = ownedExports.path }
        if let checkpointEvidence { result["recoveryCheckpoint"] = checkpointEvidence }
        if !freshSaveEvidence.isEmpty { result["freshSaveAs"] = freshSaveEvidence }
        if let overwriteEvidence { result["overwrite"] = overwriteEvidence }
        if let txtEvidence { result["txtLoss"] = txtEvidence }
        if !passed, let failureDetail { result["failure"] = String(failureDetail.prefix(500)) }
        return result
    }

    private func record(_ name: String, _ pass: Bool, _ detail: String = "") {
        checks.append(IntegrationCheck(name: name, passed: pass, detail: detail))
        print("\(pass ? "PASS" : "FAIL") \(name): \(detail)")
    }

    private func assert(_ pass: Bool, _ name: String, _ detail: String = "") throws {
        record(name, pass, detail)
        guard pass else { throw HostError.denied(name + (detail.isEmpty ? "" : ": " + detail)) }
    }

    private func validateInput() throws -> ShippedLifecycleInput {
        guard let rawApp = verifier.argument("--app"), let rawManifest = verifier.argument("--cold-bundle-manifest"),
              rawApp.hasPrefix("/"), rawManifest.hasPrefix("/") else {
            throw HostError.invalid("Require absolute --app and --cold-bundle-manifest paths")
        }
        let app = URL(fileURLWithPath: rawApp).resolvingSymlinksInPath().standardizedFileURL
        let executable = app.appendingPathComponent("Contents/MacOS/Maviso")
        guard app.pathExtension == "app", let bundle = Bundle(url: app), bundle.bundleIdentifier == "app.maviso.Maviso",
              bundle.object(forInfoDictionaryKey: "MavisoProofOnly") as? Bool == false,
              bundle.object(forInfoDictionaryKey: "CFBundleVersion") as? String == "40",
              FileManager.default.isExecutableFile(atPath: executable.path),
              FileManager.default.fileExists(atPath: app.appendingPathComponent("Contents/Resources/Workspace/index.html").path),
              FileManager.default.fileExists(atPath: app.appendingPathComponent("Contents/Resources/Worker/worker.cjs").path),
              FileManager.default.isExecutableFile(atPath: app.appendingPathComponent("Contents/Resources/Runtime/node/bin/node").path) else {
            throw HostError.invalid("Require the complete extracted Build40 non-proof shipped Maviso app")
        }
        let manifest = URL(fileURLWithPath: rawManifest).standardizedFileURL
        let manifestData = try readRegularFile(manifest, maximumBytes: 1_048_576)
        guard let object = try? JSONSerialization.jsonObject(with: manifestData) as? [String: Any],
              let rawBundle = object["bundle"] as? String, let rawMarkdown = object["markdown"] as? String,
              let expectedHash = object["sha256"] as? String, let marker = object["marker"] as? String,
              let reopenSuffix = object["reopenSuffix"] as? String,
              rawBundle.hasPrefix("/"), rawMarkdown.hasPrefix("/"),
              expectedHash.range(of: "^[a-f0-9]{64}$", options: .regularExpression) != nil,
              !marker.isEmpty, marker.utf8.count <= 256, !marker.contains("\n"), !marker.contains("\r"), !marker.contains("\0"),
              reopenSuffix.utf8.count <= 512, !reopenSuffix.contains("\n"), !reopenSuffix.contains("\r"), !reopenSuffix.contains("\0") else {
            throw HostError.invalid("Invalid cold bundle manifest")
        }
        let sourceBundle = URL(fileURLWithPath: rawBundle).standardizedFileURL
        let sourceMarkdown = URL(fileURLWithPath: rawMarkdown).standardizedFileURL
        guard sourceBundle.path == rawBundle, sourceMarkdown.path == rawMarkdown,
              sourceMarkdown.deletingLastPathComponent().path == sourceBundle.path,
              ["md", "markdown"].contains(sourceMarkdown.pathExtension.lowercased()),
              (try? sourceBundle.resourceValues(forKeys: [.isDirectoryKey, .isSymbolicLinkKey]))?.isDirectory == true,
              (try? sourceBundle.resourceValues(forKeys: [.isSymbolicLinkKey]))?.isSymbolicLink != true,
              (try? sourceMarkdown.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey]))?.isRegularFile == true,
              (try? sourceMarkdown.resourceValues(forKeys: [.isSymbolicLinkKey]))?.isSymbolicLink != true else {
            throw HostError.invalid("Cold manifest does not identify ordinary retained Markdown bundle paths")
        }
        try validateBundleHasNoEscapingLinks(sourceBundle)
        try assert(sha256(try readRegularFile(sourceMarkdown, maximumBytes: 64 * 1_024 * 1_024)) == expectedHash,
                   "retained C08 manifest Markdown hash matches", expectedHash)
        let runID = UUID().uuidString
        let root = output.appendingPathComponent(".shipped-lifecycle-owned-\(runID)", isDirectory: true)
        let home = root.appendingPathComponent("HOME", isDirectory: true)
        let temporary = root.appendingPathComponent("TMP", isDirectory: true)
        let exports = root.appendingPathComponent("exports", isDirectory: true)
        guard !FileManager.default.fileExists(atPath: root.path) else { throw HostError.denied("Owned lifecycle root is not fresh") }
        ownedRoot = root
        try FileManager.default.createDirectory(at: temporary, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        try FileManager.default.createDirectory(at: home, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        try FileManager.default.createDirectory(at: exports, withIntermediateDirectories: false, attributes: [.posixPermissions: 0o700])
        ownedHome = home
        ownedTemporary = temporary
        ownedExports = exports
        let copiedBundle = root.appendingPathComponent("cold-bundle", isDirectory: true)
        let sourceInventory = try bundleInventory(sourceBundle)
        try FileManager.default.copyItem(at: sourceBundle, to: copiedBundle)
        let copiedMarkdown = copiedBundle.appendingPathComponent(sourceMarkdown.lastPathComponent)
        try assert(try bundleInventory(copiedBundle) == sourceInventory && sha256(try readRegularFile(copiedMarkdown, maximumBytes: 64 * 1_024 * 1_024)) == expectedHash,
                   "owned cold bundle copy preserves every retained Markdown and asset byte", "files=\(sourceInventory.count)")
        actions.append("All generated state and Save grants are under one fresh owned root; retained bundle and manifest are read-only inputs.")
        return ShippedLifecycleInput(app: app, executable: executable, manifest: manifest, retainedBundle: sourceBundle, retainedMarkdown: sourceMarkdown, bundle: copiedBundle, markdown: copiedMarkdown, expectedHash: expectedHash, marker: marker, reopenSuffix: reopenSuffix)
    }

    private func readRegularFile(_ url: URL, maximumBytes: Int) throws -> Data {
        let values = try url.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey, .fileSizeKey])
        guard values.isRegularFile == true, values.isSymbolicLink != true, let size = values.fileSize, size >= 0, size <= maximumBytes else {
            throw HostError.denied("Refusing non-regular or oversized shipped lifecycle input")
        }
        return try Data(contentsOf: url)
    }

    private func canonicalExistingPath(_ path: String) -> String? {
        path.withCString { path in
            var buffer = [CChar](repeating: 0, count: Int(PATH_MAX))
            return buffer.withUnsafeMutableBufferPointer { buffer -> String? in
                guard let resolved = realpath(path, buffer.baseAddress) else { return nil }
                return String(cString: resolved)
            }
        }
    }

    private func bundleInventory(_ root: URL) throws -> [String: String] {
        guard let canonicalPath = canonicalExistingPath(root.path) else { throw HostError.unavailable("Cannot canonicalize cold bundle root") }
        let canonicalRoot = URL(fileURLWithPath: canonicalPath, isDirectory: true)
        guard let enumerator = FileManager.default.enumerator(at: canonicalRoot, includingPropertiesForKeys: [.isDirectoryKey, .isRegularFileKey, .isSymbolicLinkKey, .fileSizeKey]) else {
            throw HostError.unavailable("Cannot enumerate cold bundle")
        }
        var result: [String: String] = [:]
        var count = 0
        for case let file as URL in enumerator {
            count += 1
            guard count <= 10000 else { throw HostError.denied("Cold bundle entry budget exceeded") }
            let values = try file.resourceValues(forKeys: [.isDirectoryKey, .isRegularFileKey, .isSymbolicLinkKey, .fileSizeKey])
            guard values.isSymbolicLink != true else { throw HostError.denied("Cold bundle symlinks are not accepted") }
            if values.isRegularFile == true {
                result[String(file.path.dropFirst(canonicalRoot.path.count + 1))] = sha256(try readRegularFile(file, maximumBytes: 512 * 1_024 * 1_024))
            }
        }
        return result
    }

    private func relativeResourceReferences(in text: String) -> [String] {
        let patterns = [
            #"(?:src|poster|href)\s*=\s*["']([^"']+)["']"#,
            #"!?\[[^\]]*\]\(([^)\s]+)(?:\s+["'][^"']*["'])?\)"#
        ]
        var references: [String] = []
        for pattern in patterns {
            guard let regex = try? NSRegularExpression(pattern: pattern, options: [.caseInsensitive]) else { continue }
            for match in regex.matches(in: text, range: NSRange(text.startIndex..., in: text)) {
                guard let range = Range(match.range(at: 1), in: text) else { continue }
                let raw = String(text[range])
                guard !raw.isEmpty, !raw.hasPrefix("#"), !raw.hasPrefix("/"), !raw.hasPrefix("?"),
                      !raw.contains("\\"), !raw.contains("\0"),
                      raw.range(of: "^[a-z][a-z0-9+.-]*:", options: [.regularExpression, .caseInsensitive]) == nil else { continue }
                let path = raw.split(separator: "#", maxSplits: 1, omittingEmptySubsequences: false).first.map(String.init) ?? raw
                let normalized = path.split(separator: "?", maxSplits: 1, omittingEmptySubsequences: false).first.map(String.init) ?? path
                guard !normalized.split(separator: "/").contains(where: { $0.isEmpty || $0 == "." || $0 == ".." }) else { continue }
                references.append(normalized)
            }
        }
        return Array(Set(references)).sorted()
    }

    private func validateBundleHasNoEscapingLinks(_ bundle: URL) throws {
        guard let enumerator = FileManager.default.enumerator(at: bundle, includingPropertiesForKeys: [.isSymbolicLinkKey, .isRegularFileKey, .fileSizeKey], options: []) else {
            throw HostError.unavailable("Cannot enumerate owned cold bundle")
        }
        var fileCount = 0
        var totalBytes = 0
        for case let file as URL in enumerator {
            fileCount += 1
            guard fileCount <= 8192 else { throw HostError.denied("Cold bundle exceeds the bounded entry count") }
            _ = try requireInside(file, root: bundle)
            let values = try file.resourceValues(forKeys: [.isSymbolicLinkKey, .isRegularFileKey, .fileSizeKey])
            guard values.isSymbolicLink != true else { throw HostError.denied("Cold bundle symlinks are not accepted") }
            if values.isRegularFile == true {
                let size = values.fileSize ?? Int.max
                guard size >= 0, size <= 512 * 1_024 * 1_024, totalBytes <= 512 * 1_024 * 1_024 - size else { throw HostError.denied("Cold bundle file exceeds the bounded read budget") }
                totalBytes += size
            }
        }
    }

    private func validateOSAuthorization() throws {
        let accessibility = AXIsProcessTrusted()
        let eventAccess = CGPreflightPostEventAccess()
        let captureAccess = CGPreflightScreenCaptureAccess()
        print("Shipped lifecycle OS authorization accessibility=\(accessibility) eventPost=\(eventAccess) screenCapture=\(captureAccess)")
        try assert(accessibility && eventAccess && captureAccess, "existing Accessibility, event-post and screenshot authorization", "accessibility=\(accessibility), eventPost=\(eventAccess), screenCapture=\(captureAccess); no permission prompt is raised")
    }

    private func runScenario() async throws {
        guard let input else { throw HostError.invalid("Missing validated shipped input") }
        let editMarker = "SHIPPED-HID-\(UUID().uuidString)"
        let recoveryEditMarker = "SHIPPED-RECOVERED-\(UUID().uuidString)"

        verifier.mark("shipped-lifecycle-launch-1")
        try await launch(number: 1)
        verifier.mark("shipped-lifecycle-cold-launch-capture")
        try await capture("shipped-lifecycle-01-cold-launch")
        verifier.mark("shipped-lifecycle-open-cold-bundle")
        try await openColdBundle(input)
        verifier.mark("shipped-lifecycle-cold-bundle-opened")
        completedStages.insert("cold_open")
        try await capture("shipped-lifecycle-02-cold-markdown-open")

        let editor = try await waitFor("shipped Markdown editor accessibility target", seconds: 90) { self.findEditor() }
        try await placeCaretAtEnd(editor)
        try await typeText(input.reopenSuffix + " " + editMarker)
        _ = try await waitFor("shipped HID markers visible in the Markdown editor", seconds: 10) {
            self.findEditor()?.value.contains(editMarker) == true
        }
        let beforeKill: ShippedRecoveryState = try await waitFor("owned recovery checkpoint contains HID marker", seconds: 60) {
            guard let state = try? self.latestRecoveryState(), self.snapshotContains(state.snapshot, markers: [input.marker, input.reopenSuffix, editMarker]) else { return nil }
            return state
        }
        let canonicalTarget = beforeKill.target.flatMap(canonicalExistingPath)
        let canonicalSource = canonicalExistingPath(input.markdown.path)
        let identityDetail = "rawTarget=\(beforeKill.target ?? "none"), canonicalTarget=\(canonicalTarget ?? "none"), rawSource=\(input.markdown.path), canonicalSource=\(canonicalSource ?? "none"), sourceHash=\(beforeKill.sourceHash ?? "none"), expectedHash=\(input.expectedHash)"
        let identityEvidence: [String: Any] = [
            "rawTarget": beforeKill.target as Any? ?? NSNull(),
            "canonicalTarget": canonicalTarget as Any? ?? NSNull(),
            "rawSource": input.markdown.path,
            "canonicalSource": canonicalSource as Any? ?? NSNull(),
            "sourceHash": beforeKill.sourceHash as Any? ?? NSNull(),
            "expectedHash": input.expectedHash
        ]
        checkpointEvidence = beforeKill.evidence.merging(["sourceIdentity": identityEvidence]) { _, new in new }
        try assert(canonicalTarget != nil && canonicalTarget == canonicalSource && beforeKill.sourceHash == input.expectedHash,
                   "checkpoint retains cold source identity without writing the source", identityDetail)
        try assert(sha256(try readOwnedFile(input.markdown, root: input.bundle, maximumBytes: 64 * 1_024 * 1_024)) == input.expectedHash,
                   "HID edit leaves cold Markdown bytes unchanged", input.expectedHash)
        completedStages.insert("hid_checkpoint")
        try writeAXEvidence("shipped-lifecycle-before-kill")
        try await capture("shipped-lifecycle-03-hid-checkpoint")

        let killedPID = try await sigkillActiveProcess()
        try assert(sha256(try readOwnedFile(beforeKill.file, root: ownedHome!, maximumBytes: 24 * 1_024 * 1_024)) == beforeKill.fileHash,
                   "SIGKILL preserves the exact acknowledged recovery checkpoint", beforeKill.fileHash)
        try await launch(number: 2)
        try assert(activePID != killedPID, "cold relaunch uses a distinct shipped process", "killedPID=\(killedPID), relaunchedPID=\(activePID ?? -1)")
        let afterRelaunch = try latestRecoveryState()
        try assert(afterRelaunch.fileHash == beforeKill.fileHash && afterRelaunch.snapshotID == beforeKill.snapshotID,
                   "separate shipped process sees the same on-disk recovery checkpoint", afterRelaunch.fileHash)
        completedStages.insert("sigkill_relaunch")

        if findButton(titlePrefix: "查看恢复稿") == nil {
            _ = try await waitForRestoreButton()
        } else {
            try await press(findButton(titlePrefix: "查看恢复稿")!)
            _ = try await waitForRestoreButton()
        }
        try writeAXEvidence("shipped-lifecycle-recovery-offer")
        try await capture("shipped-lifecycle-04-recovery-offer")
        let restore = try await waitForRestoreButton()
        try await press(restore)
        let restoredEditor = try await waitFor("explicitly restored shipped editor", seconds: 90) { self.findEditor() }
        let restoredAXText = axWindows().flatMap({ $0.nodes }).map(\.labels).joined(separator: "\n")
        let restoredMarkerVisible = restoredAXText.contains(input.marker) && restoredAXText.contains(editMarker)
        notes.append("Recovery was accepted only through the normal Accessibility '恢复整理稿' control. AX marker visibility=\(restoredMarkerVisible); the independently saved file and hashes, not optional AX text exposure, prove restored content.")
        try await placeCaretAtEnd(restoredEditor)
        try await typeText(" " + recoveryEditMarker)
        let afterRecoveryEdit: ShippedRecoveryState = try await waitFor("post-restore HID marker checkpoint", seconds: 60) {
            guard let state = try? self.latestRecoveryState(), self.snapshotContains(state.snapshot, markers: [input.marker, input.reopenSuffix, editMarker, recoveryEditMarker]) else { return nil }
            return state
        }
        try assert(afterRecoveryEdit.target == nil && afterRecoveryEdit.sourceHash == nil && afterRecoveryEdit.savedVersion == beforeKill.savedVersion,
                   "recovery does not restore stale write authority", "target=nil, sourceHash=nil, savedVersion=\(afterRecoveryEdit.savedVersion)")
        checkpointEvidence = ["beforeKill": beforeKill.evidence, "afterRelaunch": afterRelaunch.evidence, "afterRestoreEdit": afterRecoveryEdit.evidence, "sourceIdentity": identityEvidence]
        completedStages.insert("recovery_restore")
        try await capture("shipped-lifecycle-05-restored-and-edited")

        let freshName = "shipped-lifecycle-fresh-save.md"
        let freshURL = ownedExports!.appendingPathComponent(freshName)
        try await beginSaveAs(format: "md")
        try await completeNativeSave(filename: freshName, directory: ownedExports!, kind: .save)
        _ = try await waitFor("fresh Save As writes recovered Markdown", seconds: 90) {
            guard let text = try? self.readOwnedFile(freshURL, root: self.ownedExports!, maximumBytes: 64 * 1_024 * 1_024),
                  let value = String(data: text, encoding: .utf8) else { return false }
            return value.contains(input.marker) && value.contains(editMarker) && value.contains(recoveryEditMarker)
        }
        let freshData = try readOwnedFile(freshURL, root: ownedExports!, maximumBytes: 64 * 1_024 * 1_024)
        let freshText = String(decoding: freshData, as: UTF8.self)
        try assert(!freshText.contains(ownedRoot!.path) && !freshText.contains("file://") && !freshText.contains("maviso-file:"),
                   "fresh Save As contains no private absolute or privileged resource authority", freshName)
        let sourceFiles = try bundleInventory(input.bundle)
        let savedFiles = try bundleInventory(ownedExports!)
        let sourceMarkdownName = input.markdown.lastPathComponent
        let expectedResources = sourceFiles.filter { $0.key != sourceMarkdownName }
        let savedResourceFiles = savedFiles.filter { $0.key != freshName }
        let references = relativeResourceReferences(in: freshText)
        let referencedHashes = references.compactMap { savedFiles[$0] }
        let relocatedResources = expectedResources.map { path, expected -> [String: Any] in
            ["sourcePath": path, "sha256": expected,
             "savedPaths": savedResourceFiles.filter { $0.value == expected }.keys.sorted()]
        }
        let missingResourceHashes = expectedResources.values.filter { !savedResourceFiles.values.contains($0) }
        let unreferencedResourceHashes = expectedResources.values.filter { !referencedHashes.contains($0) }
        let danglingReferences = references.filter { savedFiles[$0] == nil }
        let resourceDiagnostics: [String: Any] = [
            "expected": expectedResources, "saved": savedFiles, "references": references,
            "relocatedResources": relocatedResources, "missingResourceHashes": missingResourceHashes,
            "unreferencedResourceHashes": unreferencedResourceHashes, "danglingReferences": danglingReferences
        ]
        try JSONSerialization.data(withJSONObject: resourceDiagnostics, options: [.prettyPrinted, .sortedKeys])
            .write(to: output.appendingPathComponent("shipped-lifecycle-resource-validation.json"), options: .atomic)
        try assert(!expectedResources.isEmpty && missingResourceHashes.isEmpty && unreferencedResourceHashes.isEmpty && danglingReferences.isEmpty,
                   "fresh recovered save preserves every relative bundle resource byte-for-byte after relocation",
                   "resources=\(expectedResources.count), missing=\(missingResourceHashes.count), unreferenced=\(unreferencedResourceHashes.count), dangling=\(danglingReferences.count)")
        try assert(sha256(try readOwnedFile(input.markdown, root: input.bundle, maximumBytes: 64 * 1_024 * 1_024)) == input.expectedHash,
                   "fresh Save As never restores stale cold-source write authority", input.expectedHash)
        freshSaveEvidence = ["target": freshURL.path, "sha256": sha256(freshData), "sourceSHA256": input.expectedHash,
                             "resourceCount": expectedResources.count, "resourceLayout": "content-addressed relocation with rewritten live references",
                             "resources": relocatedResources, "freshSavePanelObserved": true, "containsPreKillAndPostRestoreMarkers": true]
        completedStages.insert("save_as")
        try await capture("shipped-lifecycle-06-fresh-save-as")

        let overwriteName = "shipped-lifecycle-recovered.md"
        let overwriteURL = ownedExports!.appendingPathComponent(overwriteName)
        let sentinel = Data("OWNED SHIPPED LIFECYCLE OVERWRITE SENTINEL\n\(UUID().uuidString)\n".utf8)
        try sentinel.write(to: overwriteURL, options: .atomic)
        try FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: overwriteURL.path)
        let sentinelHash = sha256(sentinel)
        try await beginSaveAs(format: "md")
        try await completeNativeSave(filename: overwriteName, directory: ownedExports!, kind: .save)
        _ = try await waitFor("native overwrite confirmation", seconds: 10) { self.findOverwriteConfirmation(filename: overwriteName) }
        try writeAXEvidence("shipped-lifecycle-overwrite-confirmation")
        try await capture("shipped-lifecycle-06-overwrite-confirmation")
        let overwriteCancel = try await waitFor("native overwrite cancel control", seconds: 10) { self.findDialogCancel(containing: overwriteName) }
        try await press(overwriteCancel)
        _ = try await waitFor("cancelled overwrite confirmation closes", seconds: 10) { self.findOverwriteConfirmation(filename: overwriteName) == nil }
        try assert(sha256(try readOwnedFile(overwriteURL, root: ownedExports!, maximumBytes: 64 * 1_024 * 1_024)) == sentinelHash,
                   "cancelling overwrite preserves the owned sentinel byte-for-byte", sentinelHash)
        if findPanel(kind: .save) == nil { try await beginSaveAs(format: "md") }
        try await completeNativeSave(filename: overwriteName, directory: ownedExports!, kind: .save)
        let overwriteApproval = try await waitFor("native overwrite confirmation after cancellation", seconds: 10) { self.findOverwriteConfirmation(filename: overwriteName) }
        try await capture("shipped-lifecycle-06b-overwrite-confirmed")
        try await press(overwriteApproval)
        let recoveredMarkdown = try await waitFor("recovered Markdown overwrites owned sentinel after confirmation", seconds: 90) {
            guard let data = try? self.readOwnedFile(overwriteURL, root: self.ownedExports!, maximumBytes: 64 * 1_024 * 1_024),
                  let text = String(data: data, encoding: .utf8) else { return false }
            return text.contains(input.marker) && text.contains(editMarker) && text.contains(recoveryEditMarker) && self.sha256(data) != sentinelHash
        }
        _ = recoveredMarkdown
        let recoveredData = try readOwnedFile(overwriteURL, root: ownedExports!, maximumBytes: 64 * 1_024 * 1_024)
        let recoveredText = String(decoding: recoveredData, as: UTF8.self)
        try assert(recoveredText.contains(input.marker) && recoveredText.contains(editMarker) && recoveredText.contains(recoveryEditMarker),
                   "save-as proves pre-kill and post-restore content was genuinely recovered", "sha256=\(sha256(recoveredData))")
        overwriteEvidence = ["target": overwriteURL.path, "sentinelSHA256": sentinelHash, "cancelledSHA256": sentinelHash, "savedSHA256": sha256(recoveredData), "confirmation": "normal native Cancel/取消 preserved the sentinel; a second normal Replace/替换 press saved recovered content"]
        completedStages.insert("overwrite_confirm")
        try await capture("shipped-lifecycle-07-recovered-markdown-saved")

        let txtName = "shipped-lifecycle-confirmed.txt"
        let txtURL = ownedExports!.appendingPathComponent(txtName)
        try await beginSaveAs(format: "txt")
        try await completeNativeSave(filename: txtName, directory: ownedExports!, kind: .save)
        let lossConfirmation = try await waitFor("normal TXT text-loss confirmation", seconds: 15) { self.findTextLossConfirmation() }
        let lossText = axWindows().first { $0.nodes.map(\.labels).joined(separator: " ").contains("保存为纯文本会移除格式") }?.nodes.map(\.labels).joined(separator: " ") ?? lossConfirmation.labels
        try assert(!FileManager.default.fileExists(atPath: txtURL.path), "TXT loss confirmation blocks the first write", txtName)
        try assert(lossText.contains("保存为纯文本会移除格式") && lossText.contains("继续保存纯文本"),
                   "TXT loss warning is externally observed before confirmation", String(lossText.prefix(300)))
        try writeAXEvidence("shipped-lifecycle-txt-loss-confirmation")
        try await capture("shipped-lifecycle-08-txt-loss-confirmation")
        let lossCancel = try await waitFor("native TXT loss cancel control", seconds: 10) { self.findDialogCancel(containing: "保存为纯文本") }
        try await press(lossCancel)
        _ = try await waitFor("cancelled TXT loss confirmation closes", seconds: 10) { self.findTextLossConfirmation() == nil }
        try assert(!FileManager.default.fileExists(atPath: txtURL.path), "cancelling TXT loss confirmation creates no file", txtName)
        try await beginSaveAs(format: "txt")
        try await completeNativeSave(filename: txtName, directory: ownedExports!, kind: .save)
        let lossApproval = try await waitFor("normal TXT text-loss confirmation after cancellation", seconds: 15) { self.findTextLossConfirmation() }
        try await capture("shipped-lifecycle-08b-txt-loss-confirmed")
        try await press(lossApproval)
        let confirmedTXT = try await waitFor("confirmed TXT contains recovered markers", seconds: 90) {
            guard let data = try? self.readOwnedFile(txtURL, root: self.ownedExports!, maximumBytes: 64 * 1_024 * 1_024),
                  let text = String(data: data, encoding: .utf8) else { return false }
            return text.contains(input.marker) && text.contains(editMarker) && text.contains(recoveryEditMarker)
        }
        _ = confirmedTXT
        let txtData = try readOwnedFile(txtURL, root: ownedExports!, maximumBytes: 64 * 1_024 * 1_024)
        let txtText = String(decoding: txtData, as: UTF8.self)
        try assert(txtText.contains(input.marker) && txtText.contains(editMarker) && txtText.contains(recoveryEditMarker) &&
                   !txtText.contains("<section") && !txtText.contains("data-media-") && !txtText.contains("maviso-file:"),
                   "confirmed TXT preserves readable markers after explicit semantic-loss approval", "bytes=\(txtData.count)")
        txtEvidence = ["target": txtURL.path, "sha256": sha256(txtData), "cancelled": "normal Accessibility Cancel/取消 created no file", "confirmation": "a second normal Accessibility '继续保存纯文本' press approved the observed loss dialog", "containsPreKillAndPostRestoreMarkers": true]
        completedStages.insert("txt_loss_confirm")
        try await capture("shipped-lifecycle-09-confirmed-txt-saved")

        try assert(sha256(try readOwnedFile(input.markdown, root: input.bundle, maximumBytes: 64 * 1_024 * 1_024)) == input.expectedHash,
                   "cold Markdown source hash remains unchanged after recovery and both saves", input.expectedHash)
        let retainedBundleValues = try input.retainedBundle.resourceValues(forKeys: [.isDirectoryKey, .isSymbolicLinkKey])
        try assert(retainedBundleValues.isDirectory == true && retainedBundleValues.isSymbolicLink != true &&
                   sha256(try readRegularFile(input.retainedMarkdown, maximumBytes: 64 * 1_024 * 1_024)) == input.expectedHash,
                   "retained C08 bundle and Markdown bytes remain unchanged", input.retainedMarkdown.path)
        try assert(!FileManager.default.fileExists(atPath: afterRecoveryEdit.file.path),
                   "successful save retires the owned recovery checkpoint", afterRecoveryEdit.file.path)
        completedStages.insert("source_hash_boundary")
        _ = try await waitFor("shipped UI acknowledges the final TXT save before native quit", seconds: 30) {
            let text = self.axWindows().flatMap({ $0.nodes }).map(\.labels).joined(separator: "\n")
            return text.contains(txtName) && text.contains("已保存") && !text.contains("有未保存更改")
        }
        try await stopActiveNormally()
    }

    private func launch(number: Int) async throws {
        guard let input, let home = ownedHome, let temporary = ownedTemporary else { throw HostError.invalid("Missing owned launch environment") }
        let stdoutURL = output.appendingPathComponent("shipped-lifecycle-launch-\(number).stdout.log")
        let stderrURL = output.appendingPathComponent("shipped-lifecycle-launch-\(number).stderr.log")
        try Data().write(to: stdoutURL)
        try Data().write(to: stderrURL)
        let stdout = try FileHandle(forWritingTo: stdoutURL)
        let stderr = try FileHandle(forWritingTo: stderrURL)
        let process = Process()
        process.executableURL = input.executable
        process.arguments = []
        process.environment = SubprocessEnvironment.utility(overrides: ["HOME": home.path, "CFFIXED_USER_HOME": home.path, "TMPDIR": temporary.path])
        process.standardInput = FileHandle.nullDevice
        process.standardOutput = stdout
        process.standardError = stderr
        try process.run()
        processes.append(process)
        activeProcess = process
        activePID = Int(process.processIdentifier)
        let pid = Int(process.processIdentifier)
        let running = try await waitFor("actual shipped process \(number) owns a visible window and LaunchServices registration", seconds: 45) { () -> NSRunningApplication? in
            guard process.isRunning, self.largestOwnedWindow() != nil else { return nil }
            return NSRunningApplication(processIdentifier: process.processIdentifier)
        }
        let windowID = largestOwnedWindow()?.id
        try assert(running.bundleIdentifier == "app.maviso.Maviso" && running.bundleURL?.resolvingSymlinksInPath() == input.app && running.executableURL?.resolvingSymlinksInPath() == input.executable,
                   "launch \(number) executes the actual shipped bundle", "pid=\(pid), executable=\(input.executable.path)")
        try await activateActiveProcess()
        await verifier.pause(300)
        knownDescendants.append(contentsOf: ownedDescendants(of: pid))
        processEvidence.append(["launch": number, "pid": pid, "windowID": windowID as Any? ?? NSNull(), "bundleIdentifier": running.bundleIdentifier ?? "none", "bundle": running.bundleURL?.path ?? "none", "executable": running.executableURL?.path ?? "none", "home": home.path, "cffixedUserHome": home.path])
        actions.append("Launched shipped process \(number) directly with no production CLI, test bridge, inspector or remote-debugging argument.")
        try? stdout.close()
        try? stderr.close()
    }

    private func openColdBundle(_ input: ShippedLifecycleInput) async throws {
        verifier.mark("shipped-lifecycle-wait-welcome-button")
        _ = try await waitFor("shipped WebView welcome button", seconds: 45) {
            guard let welcome = self.findButton(title: "新建空白稿"), let frame = welcome.frame else { return false }
            return frame.width > 1 && frame.height > 1
        }
        verifier.mark("shipped-lifecycle-find-open-button")
        let open = try await waitFor("native shipped Open button", seconds: 30) { self.findButton(title: "打开") }
        verifier.mark("shipped-lifecycle-click-open-button")
        try requireForegroundOwnedProcess()
        try await click(open)
        verifier.mark("shipped-lifecycle-find-open-panel")
        let openPanel = try await waitFor("actual shipped NSOpenPanel", seconds: 20) { self.findPanel(kind: .open) }
        verifier.mark("shipped-lifecycle-navigate-open-panel")
        try await navigatePanel(openPanel, to: input.markdown)
        verifier.mark("shipped-lifecycle-capture-open-picker")
        try await capture("shipped-lifecycle-open-picker")
        verifier.mark("shipped-lifecycle-confirm-open-picker")
        try await returnFromPanel(openPanel, kind: .open)
        _ = try await waitFor("cold Markdown editor or explicit resource authorization", seconds: 90) {
            if self.findEditor() != nil { return true }
            guard let panel = self.findPanel(kind: .open) else { return false }
            let text = panel.nodes.map(\.labels).joined(separator: " ")
            return text.contains("资源") && text.contains("文件夹")
        }
        if let panel = findPanel(kind: .open), panel.nodes.map(\.labels).joined(separator: " ").contains("资源") {
            _ = try requireInside(input.bundle, root: output)
            try await navigatePanel(panel, to: input.bundle)
            try await returnFromPanel(panel, kind: .open)
            resourceAuthorized = true
            actions.append("Granted only the owned cold bundle directory through the second normal NSOpenPanel.")
        }
        if resourceAuthorized { notes.append("Cold Markdown required and received an explicit normal resource-directory grant.") }
        else { notes.append("Cold Markdown did not present a second resource-directory panel.") }
        _ = try await waitFor("shipped cold Markdown editor", seconds: 90) { self.findEditor() != nil }
        let markerVisible = axWindows().flatMap({ $0.nodes }).contains { $0.value.contains(input.marker) || $0.labels.contains(input.marker) }
        try assert(markerVisible, "C08 retained marker is visible through shipped Accessibility", input.marker)
        notes.append("External AX cold marker visibility=\(markerVisible); checkpoint identity and saved hashes are independently checked.")
    }

    private func placeCaretAtEnd(_ editor: ShippedAXNode) async throws {
        try await activateActiveProcess()
        try await click(editor)
        var range = CFRange(location: editor.value.utf16.count, length: 0)
        _ = AXUIElementSetMessagingTimeout(editor.element, 0.5)
        if let value = AXValueCreate(.cfRange, &range) {
            let status = AXUIElementSetAttributeValue(editor.element, kAXSelectedTextRangeAttribute as CFString, value)
            if status == .success { return }
        }
        // Normal keyboard fallback; the subsequent checkpoint is still required.
        try await postKey(119, flags: .maskCommand)
        notes.append("Caret placement used the normal Command-End fallback for one Accessibility editor.")
    }

    private func beginSaveAs(format: String) async throws {
        let label = format == "md" ? "Markdown · 混排素材稿" : "纯文本 TXT · 需确认损失"
        let summary = try await waitFor("normal 另存为 Accessibility control", seconds: 20) { self.findButton(title: "另存为") }
        if findButton(title: label) == nil { try await press(summary) }
        let choice = try await waitFor("normal \(label) Accessibility control", seconds: 15) { self.findButton(title: label) }
        try await press(choice)
        _ = try await waitFor("actual shipped \(format) NSSavePanel", seconds: 20) { self.findPanel(kind: .save) != nil }
    }

    private func completeNativeSave(filename: String, directory: URL, kind: ShippedPanelKind) async throws {
        let panel = try await waitFor("actual shipped save panel for \(filename)", seconds: 20) { self.findPanel(kind: kind) }
        try await activateActiveProcess()
        try await navigatePanel(panel, to: directory)
        try await enterFilename(panel, filename: filename)
        try await capture("shipped-lifecycle-save-picker-\(filename)")
        try await returnFromPanel(panel, kind: kind)
    }

    private func navigatePanel(_ panel: ShippedAXPanel, to location: URL) async throws {
        let approved = try requireInside(location, root: output)
        try await activateActiveProcess()
        try await postKey(5, flags: [.maskCommand, .maskShift])
        await verifier.pause(450)
        let pathField = try await waitFor("native Go-to-Folder accessibility field", seconds: 8) {
            self.findGoToFolderField(in: panel)
        }
        try await click(pathField)
        try await postKey(0, flags: .maskCommand)
        await verifier.pause(250)
        try await pasteText(approved.path)
        _ = try await waitFor("native Go-to-Folder field shows the exact owned path", seconds: 8) {
            self.findGoToFolderField(in: panel)?.value == approved.path
        }
        try await postKey(36)
        _ = try await waitFor("native Go-to-Folder accepts the exact owned path", seconds: 8) {
            self.findGoToFolderField(in: panel)?.value != approved.path
        }
        await verifier.pause(300)
        actions.append("Navigated a normal native panel to \(approved.path) using Command-Shift-G and HID text input.")
    }

    private func findGoToFolderField(in panel: ShippedAXPanel) -> ShippedAXNode? {
        guard let current = findPanel(kind: panel.kind), CFEqual(current.window.element, panel.window.element) else { return nil }
        // GoToWindow is a child AXSheet of the actual picker. Never search the
        // main Maviso window or an unrelated settings/model-settings surface.
        guard let candidate = scanNativeSurface(identifier: "GoToWindow"),
              current.nodes.contains(where: { CFEqual($0.element, candidate.window.element) }) else { return nil }
        return candidate.nodes.first {
            $0.role == "AXTextField" && $0.identifier == "PathTextField" && ($0.frame?.width ?? 0) > 100
        }
    }

    private func enterFilename(_ panel: ShippedAXPanel, filename: String) async throws {
        guard filename.range(of: "^[A-Za-z0-9._-]{1,100}\\.(md|txt)$", options: .regularExpression) != nil else { throw HostError.invalid("Unsafe shipped save filename") }
        let field = panel.nodes.first { $0.role == "AXTextField" && $0.identifier == "saveAsNameTextField" && $0.frame != nil }
        guard let field, field.frame != nil else { throw HostError.unavailable("Native filename field is not externally accessible") }
        try await click(field)
        try await postKey(0, flags: .maskCommand)
        try await pasteText((filename as NSString).deletingPathExtension)
        await verifier.pause(250)
        let refreshed = findPanel(kind: .save)
        let visibleValue = refreshed?.nodes.first(where: { $0.role == field.role && $0.subrole == field.subrole && $0.description == field.description && $0.frame == field.frame })?.value ?? ""
        let visibleName = (filename as NSString).deletingPathExtension
        let saveExtension = (filename as NSString).pathExtension
        try assert(visibleValue == visibleName, "native filename field shows the exact owned basename", "visible=\(visibleValue), expected=\(visibleName), saveExtension=\(saveExtension)")
        _ = try await waitFor("native save confirmation is enabled after exact filename input", seconds: 8) {
            self.findPanel(kind: .save)?.nodes.contains { ["存储", "Save", "另存为"].contains($0.title) && $0.enabled } == true
        }
    }

    private func returnFromPanel(_ panel: ShippedAXPanel, kind: ShippedPanelKind) async throws {
        try await activateActiveProcess()
        try await postKey(36)
        await verifier.pause(300)
        _ = try? await waitFor("native panel accepts Return or presents its confirmation", seconds: 5) {
            self.findPanel(kind: kind) == nil || self.hasVisibleConfirmationDialog()
        }
        if let current = findPanel(kind: kind), !hasVisibleConfirmationDialog() {
            let titles = kind == .open ? ["打开", "Choose", "Open"] : ["存储", "Save", "另存为"]
            guard let confirm = current.nodes.first(where: { titles.contains($0.title) && $0.enabled }) else {
                throw HostError.unavailable("Native panel has no accessible confirmation control")
            }
            try await press(confirm)
        }
        actions.append("Confirmed the foreground shipped native panel with normal Return, falling back only to its Accessibility confirmation button.")
    }

    private func hasVisibleConfirmationDialog() -> Bool {
        axWindows().contains { window in
            guard isPanelSurface(window.window) else { return false }
            let text = window.nodes.map(\.labels).joined(separator: " ")
            return text.contains("替换") || text.contains("Replace") || text.contains("保存为纯文本会移除格式")
        }
    }

    private func waitForRestoreButton() async throws -> ShippedAXNode {
        return try await waitFor("normal 恢复整理稿 Accessibility button", seconds: 45) { self.findButton(title: "恢复整理稿") }
    }

    private func sigkillActiveProcess() async throws -> Int {
        guard let process = activeProcess, let pid = activePID, process.isRunning else { throw HostError.unavailable("No active shipped process to SIGKILL") }
        let descendants = ownedDescendants(of: pid)
        knownDescendants.append(contentsOf: descendants)
        guard kill(process.processIdentifier, SIGKILL) == 0 else { throw HostError.unavailable("SIGKILL failed: \(String(cString: strerror(errno)))") }
        _ = try await waitFor("SIGKILLed shipped process exits", seconds: 15) { !process.isRunning }
        try await waitRecordedDescendantsExit(descendants, seconds: 15)
        activeProcess = nil
        activePID = nil
        try assert(process.terminationStatus == 9, "shipped process terminated by SIGKILL, not a same-process rebuild", "pid=\(pid), terminationStatus=\(process.terminationStatus)")
        if let index = processEvidence.lastIndex(where: { $0["pid"] as? Int == pid }) {
            processEvidence[index]["terminationStatus"] = process.terminationStatus
            processEvidence[index]["terminationReason"] = "SIGKILL"
        }
        try assert(descendants.allSatisfy({ processIdentity($0.pid) == nil || processIdentity($0.pid)?.isZombie == true }),
                   "first shipped process worker descendants exit before relaunch without signals", "capturedDescendants=\(descendants.count)")
        actions.append("SIGKILLed shipped pid \(pid), confirmed exit, then launched a new executable process with the same owned HOME.")
        return pid
    }

    private func stopActiveNormally() async throws {
        guard let process = activeProcess, let pid = activePID, process.isRunning else {
            activeProcess = nil
            activePID = nil
            return
        }
        let descendants = ownedDescendants(of: pid)
        knownDescendants.append(contentsOf: descendants)
        guard let running = NSRunningApplication(processIdentifier: process.processIdentifier), running.terminate() else {
            throw HostError.unavailable("Shipped process refused normal native quit")
        }
        do { _ = try await waitFor("shipped process normal quit", seconds: 25) { !process.isRunning } }
        catch {
            if process.isRunning { kill(process.processIdentifier, SIGKILL); process.waitUntilExit() }
            throw error
        }
        try await waitRecordedDescendantsExit(descendants, seconds: 15)
        try assert(process.terminationStatus == 0, "shipped process exits normally after confirmed saves", "pid=\(pid), terminationStatus=\(process.terminationStatus)")
        if let index = processEvidence.lastIndex(where: { $0["pid"] as? Int == pid }) {
            processEvidence[index]["terminationStatus"] = process.terminationStatus
            processEvidence[index]["terminationReason"] = "normal native quit"
        }
        try assert(descendants.allSatisfy({ processIdentity($0.pid) == nil || processIdentity($0.pid)?.isZombie == true }),
                   "second shipped process worker descendants exit without signals", "capturedDescendants=\(descendants.count)")
        activeProcess = nil
        activePID = nil
    }

    private func cleanupOwnedProcesses() async {
        if let process = activeProcess, process.isRunning {
            let descendants = ownedDescendants(of: Int(process.processIdentifier))
            knownDescendants.append(contentsOf: descendants)
            if let running = NSRunningApplication(processIdentifier: process.processIdentifier) { _ = running.terminate() }
            else { process.terminate() }
            _ = try? await waitFor("owned shipped cleanup quit", seconds: 4) { !process.isRunning }
            if process.isRunning { kill(process.processIdentifier, SIGKILL); process.waitUntilExit() }
            try? await waitRecordedDescendantsExit(descendants, seconds: 10)
            record("owned shipped process cleanup", !process.isRunning && descendants.allSatisfy({ self.recordedProcessExited($0) }), "pid=\(process.processIdentifier), terminationStatus=\(process.terminationStatus), descendants=\(descendants.count)")
        }
        activeProcess = nil
        activePID = nil
        for process in processes where process.isRunning {
            let descendants = ownedDescendants(of: Int(process.processIdentifier))
            knownDescendants.append(contentsOf: descendants)
            kill(process.processIdentifier, SIGKILL)
            process.waitUntilExit()
            try? await waitRecordedDescendantsExit(descendants, seconds: 10)
            record("residual owned shipped process cleanup", !process.isRunning && descendants.allSatisfy({ self.recordedProcessExited($0) }), "pid=\(process.processIdentifier), descendants=\(descendants.count)")
        }
    }

    private func cleanupOwnedHome() async {
        if !knownDescendants.isEmpty {
            do { try await waitRecordedDescendantsExit(knownDescendants, seconds: 12) }
            catch {
                record("owned shipped descendants graceful cleanup", false, error.localizedDescription)
            }
            record("owned shipped descendants cleaned", knownDescendants.allSatisfy { recordedProcessExited($0) }, "recorded=\(knownDescendants.count)")
        }
        guard let root = ownedRoot else { return }
        guard processes.allSatisfy({ !$0.isRunning }),
              knownDescendants.allSatisfy({ recordedProcessExited($0) }) else {
            record("owned lifecycle scratch cleaned", false, "retained because an owned process could not be confirmed exited")
            return
        }
        do {
            if FileManager.default.fileExists(atPath: root.path) { try FileManager.default.removeItem(at: root) }
            record("owned lifecycle data, HOME, TMPDIR, exports and bundle copy cleaned", true, root.path)
        } catch {
            record("owned lifecycle scratch cleaned", false, error.localizedDescription)
        }
    }

    private func ownedDescendants(of rootPID: Int) -> [ShippedOwnedProcess] {
        guard let rows = runUtility("/bin/ps", arguments: ["-axo", "pid=,ppid=,command="]) else { return [] }
        var parents: [Int: [(pid: Int, command: String)]] = [:]
        for row in rows.split(separator: "\n") {
            let parts = row.split(separator: " ", maxSplits: 2, omittingEmptySubsequences: true).map { String($0) }
            guard parts.count == 3, let pid = Int(parts[0]), let parent = Int(parts[1]) else { continue }
            parents[parent, default: []].append((pid, parts[2]))
        }
        var result: [ShippedOwnedProcess] = [], queue = [rootPID], visited = Set<Int>()
        while !queue.isEmpty {
            let parent = queue.removeFirst()
            guard visited.insert(parent).inserted else { continue }
            for child in parents[parent] ?? [] {
                result.append(ShippedOwnedProcess(pid: child.pid, command: child.command))
                queue.append(child.pid)
            }
        }
        return result
    }

    private func waitRecordedDescendantsExit(_ records: [ShippedOwnedProcess], seconds: Int) async throws {
        _ = try await waitFor("owned worker descendants exit after parent pipe closure without signals", seconds: seconds) {
            records.allSatisfy { record in
                guard let current = self.processIdentity(record.pid) else { return true }
                return current.command != record.command || current.isZombie
            }
        }
    }

    private func recordedProcessExited(_ record: ShippedOwnedProcess) -> Bool {
        guard let current = processIdentity(record.pid) else { return true }
        return current.command != record.command || current.isZombie
    }

    private func processIdentity(_ pid: Int) -> (command: String, isZombie: Bool)? {
        guard let row = runUtility("/bin/ps", arguments: ["-p", String(pid), "-o", "stat=,command="])?.trimmingCharacters(in: .whitespacesAndNewlines), !row.isEmpty else { return nil }
        let parts = row.split(separator: " ", maxSplits: 1, omittingEmptySubsequences: true).map { String($0) }
        guard parts.count == 2 else { return nil }
        return (parts[1], parts[0].hasPrefix("Z"))
    }

    private func runUtility(_ executable: String, arguments: [String]) -> String? {
        let process = Process()
        process.executableURL = URL(fileURLWithPath: executable)
        process.arguments = arguments
        process.environment = SubprocessEnvironment.utility(overrides: ownedTemporary.map { ["TMPDIR": $0.path] })
        let pipe = Pipe()
        process.standardOutput = pipe
        process.standardError = FileHandle.nullDevice
        do { try process.run() } catch { return nil }
        let data = pipe.fileHandleForReading.readDataToEndOfFile()
        process.waitUntilExit()
        guard process.terminationStatus == 0 else { return nil }
        return String(decoding: data, as: UTF8.self)
    }

    private func latestRecoveryState() throws -> ShippedRecoveryState {
        guard let home = ownedHome else { throw HostError.unavailable("Missing owned HOME") }
        let documents = home.appendingPathComponent("Library/Application Support/Maviso/Documents", isDirectory: true)
        guard let roots = try? FileManager.default.contentsOfDirectory(at: documents, includingPropertiesForKeys: [.isDirectoryKey, .isSymbolicLinkKey], options: []) else { throw HostError.unavailable("Owned document recovery root is unavailable") }
        var states: [ShippedRecoveryState] = []
        for root in roots {
            let values = try? root.resourceValues(forKeys: [.isDirectoryKey, .isSymbolicLinkKey])
            guard values?.isDirectory == true, values?.isSymbolicLink != true, UUID(uuidString: root.lastPathComponent) != nil else { continue }
            let file = root.appendingPathComponent("recovery-state.json")
            let fileValues = try? file.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey, .fileSizeKey])
            guard fileValues?.isRegularFile == true, fileValues?.isSymbolicLink != true, (fileValues?.fileSize ?? Int.max) <= 24 * 1_024 * 1_024,
                  let data = try? readOwnedFile(file, root: home, maximumBytes: 24 * 1_024 * 1_024), let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let snapshot = object["snapshot"] as? [String: Any] else { continue }
            states.append(ShippedRecoveryState(root: root, file: file, fileHash: sha256(data), updatedAt: object["updatedAt"] as? String ?? "", target: object["target"] as? String, sourceHash: object["sha256"] as? String, savedVersion: object["savedVersion"] as? Int ?? 0, snapshotID: snapshot["id"] as? String ?? "", snapshot: snapshot))
        }
        guard let state = states.max(by: { $0.updatedAt < $1.updatedAt }) else { throw HostError.unavailable("Owned recovery-state.json is unavailable") }
        return state
    }

    private func snapshotContains(_ snapshot: [String: Any], markers: [String]) -> Bool {
        let text = String(describing: snapshot)
        return markers.allSatisfy { $0.isEmpty || text.contains($0) }
    }

    private func findEditor() -> ShippedAXNode? {
        let candidates = axWindows().flatMap({ $0.nodes }).filter {
            ["AXTextArea", "AXTextField", "AXGroup"].contains($0.role) && $0.labels.contains("编辑内容")
        }
        let textFields = candidates.filter { ["AXTextArea", "AXTextField"].contains($0.role) && ($0.frame?.width ?? 0) > 20 }
        if let input, let marked = textFields.first(where: { $0.value.contains(input.marker) }) { return marked }
        return textFields.last ?? candidates.last
    }

    private func findButton(title: String) -> ShippedAXNode? {
        axWindows().flatMap({ $0.nodes }).first { $0.title.trimmingCharacters(in: .whitespacesAndNewlines) == title && $0.enabled }
    }

    private func findButton(titlePrefix: String) -> ShippedAXNode? {
        axWindows().flatMap({ $0.nodes }).first { $0.title.trimmingCharacters(in: .whitespacesAndNewlines).hasPrefix(titlePrefix) && $0.enabled }
    }

    private func findOverwriteConfirmation(filename: String) -> ShippedAXNode? {
        for window in axWindows() where isPanelSurface(window.window) {
            let text = window.nodes.map(\.labels).joined(separator: " ")
            guard text.contains(filename), text.contains("替换") || text.contains("Replace") else { continue }
            if let button = window.nodes.first(where: { $0.enabled && ($0.title == "替换" || $0.title == "Replace") }) { return button }
        }
        return nil
    }

    private func findTextLossConfirmation() -> ShippedAXNode? {
        for window in axWindows() {
            let text = window.nodes.map(\.labels).joined(separator: " ")
            guard text.contains("保存为纯文本会移除格式") else { continue }
            if let button = window.nodes.first(where: { $0.enabled && $0.title == "继续保存纯文本" }) { return button }
        }
        return nil
    }

    private func findDialogCancel(containing marker: String) -> ShippedAXNode? {
        for window in axWindows() {
            let text = window.nodes.map(\.labels).joined(separator: " ")
            guard text.contains(marker), text.contains("替换") || text.contains("Replace") || marker.contains("保存为纯文本") else { continue }
            if let button = window.nodes.first(where: { $0.enabled && ($0.title == "取消" || $0.title == "Cancel") }) { return button }
        }
        return nil
    }

    private func findPanel(kind: ShippedPanelKind) -> ShippedAXPanel? {
        let identifier = kind == .open ? "open-panel" : "save-panel"
        guard let candidate = scanNativeSurface(identifier: identifier),
              isNativeFilePanel((window: candidate.window, nodes: candidate.nodes), kind: kind) else { return nil }
        return ShippedAXPanel(window: candidate.window, nodes: candidate.nodes, kind: kind)
    }

    private func isNativeFilePanel(_ window: (window: ShippedAXNode, nodes: [ShippedAXNode]), kind: ShippedPanelKind) -> Bool {
        NativePanelAXTraversal.isNativeFilePanel(
            surface: panelAXDescriptor(window.window),
            nodes: window.nodes.map(panelAXDescriptor),
            kind: kind == .open ? .open : .save)
    }

    private func scanNativeSurface(identifier: String) -> (window: ShippedAXNode, nodes: [ShippedAXNode])? {
        guard let pid = activePID else { return nil }
        let application = AXUIElementCreateApplication(Int32(pid))
        _ = AXUIElementSetMessagingTimeout(application, 0.25)
        var rawWindows: CFTypeRef?
        guard AXUIElementCopyAttributeValue(application, kAXWindowsAttribute as CFString, &rawWindows) == .success,
              let windows = rawWindows as? [AXUIElement] else { return nil }

        let deadline = ProcessInfo.processInfo.systemUptime + 3
        var remaining = 8000
        let discovery = NativePanelAXTraversal.breadthFirst(
            roots: windows, maxVisited: remaining,
            isExpired: { ProcessInfo.processInfo.systemUptime >= deadline },
            describe: panelAXDescriptor, children: panelAXChildren,
            shouldDescend: { !NativePanelAXTraversal.isHighVolumeRole($0.role, identifier: $0.identifier) },
            stopAfter: { NativePanelAXTraversal.isSurface($0) && $0.identifier == identifier })
        remaining -= discovery.count
        guard let surface = discovery.first(where: {
            NativePanelAXTraversal.isSurface($0) && $0.identifier == identifier
        }), remaining > 0, ProcessInfo.processInfo.systemUptime < deadline else { return nil }

        // The file list can contain thousands of AX rows. Discover the actual
        // NSSavePanel chrome without enumerating those content descendants.
        let chrome = NativePanelAXTraversal.breadthFirst(
            roots: [surface.element], maxVisited: remaining,
            isExpired: { ProcessInfo.processInfo.systemUptime >= deadline },
            describe: panelAXDescriptor, children: panelAXChildren,
            shouldDescend: { !NativePanelAXTraversal.isHighVolumeRole($0.role, identifier: $0.identifier) })
        guard ProcessInfo.processInfo.systemUptime < deadline else { return nil }
        let window = ShippedAXNode(element: surface.element, role: surface.role, subrole: surface.subrole,
                                   identifier: surface.identifier, title: surface.title, description: "",
                                   help: "", value: "", roleDescription: "", enabled: true, frame: nil)
        var controls: [ShippedAXNode] = []
        for node in chrome where ["AXButton", "AXTextField", "AXStaticText", "AXSheet", "AXDialog"].contains(node.role) {
            guard ProcessInfo.processInfo.systemUptime < deadline else { return nil }
            controls.append(axNode(node.element))
        }
        return (window, controls)
    }

    private func panelAXDescriptor(_ element: AXUIElement) -> NativePanelAXTraversal.Node<AXUIElement> {
        _ = AXUIElementSetMessagingTimeout(element, 0.25)
        func string(_ name: CFString) -> String {
            var value: CFTypeRef?
            guard AXUIElementCopyAttributeValue(element, name, &value) == .success else { return "" }
            return value as? String ?? ""
        }
        let role = string(kAXRoleAttribute as CFString)
        let subrole = string(kAXSubroleAttribute as CFString)
        let identifier = string(kAXIdentifierAttribute as CFString)
        let title = ["AXButton", "AXStaticText"].contains(role) ? string(kAXTitleAttribute as CFString) : ""
        return NativePanelAXTraversal.Node(element: element, role: role, subrole: subrole,
                                           identifier: identifier, title: title)
    }

    private func panelAXChildren(_ element: AXUIElement) -> [AXUIElement] {
        _ = AXUIElementSetMessagingTimeout(element, 0.25)
        var rawChildren: CFTypeRef?
        guard AXUIElementCopyAttributeValue(element, kAXChildrenAttribute as CFString, &rawChildren) == .success else { return [] }
        return rawChildren as? [AXUIElement] ?? []
    }

    private func panelAXDescriptor(_ node: ShippedAXNode) -> NativePanelAXTraversal.Node<AXUIElement> {
        NativePanelAXTraversal.Node(element: node.element, role: node.role, subrole: node.subrole,
                                    identifier: node.identifier, title: node.title)
    }

    private func press(_ node: ShippedAXNode) async throws {
        try await activateActiveProcess()
        _ = AXUIElementSetMessagingTimeout(node.element, 1)
        var actions: CFArray?
        if AXUIElementCopyActionNames(node.element, &actions) == .success,
           let names = actions as? [String], names.contains(kAXPressAction as String) {
            let status = AXUIElementPerformAction(node.element, kAXPressAction as CFString)
            if status == .success {
                await verifier.pause(250)
                return
            }
        }
        try await click(node)
    }

    private func click(_ node: ShippedAXNode) async throws {
        guard let frame = node.frame, frame.width > 1, frame.height > 1 else { throw HostError.unavailable("Accessibility target has no usable geometry") }
        try await activateActiveProcess()
        let point = CGPoint(x: frame.midX, y: frame.midY)
        guard let source = CGEventSource(stateID: .hidSystemState) else { throw HostError.unavailable("Cannot create owned HID event source") }
        if let move = CGEvent(mouseEventSource: source, mouseType: .mouseMoved, mouseCursorPosition: point, mouseButton: .left) { move.post(tap: .cghidEventTap) }
        await verifier.pause(60)
        for type in [CGEventType.leftMouseDown, .leftMouseUp] {
            guard let event = CGEvent(mouseEventSource: source, mouseType: type, mouseCursorPosition: point, mouseButton: .left) else { throw HostError.unavailable("Cannot create owned HID click") }
            event.post(tap: .cghidEventTap)
            await verifier.pause(70)
        }
        await verifier.pause(180)
    }

    private func postKey(_ code: CGKeyCode, flags: CGEventFlags = []) async throws {
        try requireForegroundOwnedProcess()
        guard let source = CGEventSource(stateID: .hidSystemState) else { throw HostError.unavailable("Cannot create owned HID keyboard source") }
        for down in [true, false] {
            guard let event = CGEvent(keyboardEventSource: source, virtualKey: code, keyDown: down) else { throw HostError.unavailable("Cannot create owned HID key") }
            event.flags = flags
            event.post(tap: .cghidEventTap)
            await verifier.pause(45)
        }
        await verifier.pause(120)
    }

    private func typeText(_ text: String) async throws {
        guard text.utf16.count <= 8192 else { throw HostError.invalid("Shipped HID input exceeds bound") }
        try requireForegroundOwnedProcess()
        for chunk in AcceptanceInput.keyChunks(text) {
            for down in [true, false] {
                guard let event = CGEvent(keyboardEventSource: nil, virtualKey: 0, keyDown: down) else { throw HostError.unavailable("Cannot create owned HID Unicode key") }
                let units = Array(chunk.utf16)
                units.withUnsafeBufferPointer { event.keyboardSetUnicodeString(stringLength: units.count, unicodeString: $0.baseAddress!) }
                event.post(tap: .cghidEventTap)
                await verifier.pause(40)
            }
        }
        await verifier.pause(150)
    }

    private func pasteText(_ text: String) async throws {
        let pasteboard = NSPasteboard.general
        var saved: [[(NSPasteboard.PasteboardType, Data)]] = []
        var savedBytes = 0
        for item in pasteboard.pasteboardItems ?? [] {
            var values: [(NSPasteboard.PasteboardType, Data)] = []
            for type in item.types {
                guard let data = item.data(forType: type) else { continue }
                savedBytes += data.count
                guard savedBytes <= 16 * 1_024 * 1_024 else { throw HostError.denied("Existing clipboard exceeds the owned lifecycle snapshot budget") }
                values.append((type, data))
            }
            saved.append(values)
        }
        func restore() -> Bool {
            pasteboard.clearContents()
            guard !saved.isEmpty else { return true }
            let items = saved.map { values -> NSPasteboardItem in
                let item = NSPasteboardItem()
                for (type, data) in values { item.setData(data, forType: type) }
                return item
            }
            return pasteboard.writeObjects(items)
        }
        do {
            pasteboard.clearContents()
            pasteboard.setString(text, forType: .string)
            try await postKey(9, flags: .maskCommand)
            await verifier.pause(250)
        } catch {
            _ = restore()
            throw error
        }
        try assert(restore(), "owned clipboard restored after native panel input")
    }

    private func requireForegroundOwnedProcess() throws {
        guard let pid = activePID, activeProcess?.isRunning == true,
              Int(NSWorkspace.shared.frontmostApplication?.processIdentifier ?? -1) == pid,
              !axWindows().flatMap({ $0.nodes }).contains(where: {
                  ($0.role.lowercased().contains("secure") || $0.roleDescription.lowercased().contains("secure")) && !$0.value.isEmpty
              }) else {
            throw HostError.denied("HID input requires the exact foreground shipped child process and no secure field")
        }
    }

    private func activateActiveProcess() async throws {
        guard let input, let pid = activePID, let process = activeProcess, process.isRunning else { throw HostError.unavailable("Shipped child is not running") }
        let configuration = NSWorkspace.OpenConfiguration()
        configuration.activates = true
        configuration.createsNewApplicationInstance = false
        let activated = try await NSWorkspace.shared.openApplication(at: input.app, configuration: configuration)
        guard activated.processIdentifier == pid else {
            throw HostError.denied("LaunchServices activation returned a different shipped instance: ownedPID=\(pid), activatedPID=\(activated.processIdentifier)")
        }
        do {
            _ = try await waitFor("shipped child is foreground", seconds: 10) {
                return Int(NSWorkspace.shared.frontmostApplication?.processIdentifier ?? -1) == pid
            }
        } catch {
            let frontmost = NSWorkspace.shared.frontmostApplication
            throw HostError.unavailable(error.localizedDescription + "; ownedPID=\(pid), frontmostPID=\(frontmost?.processIdentifier ?? -1), frontmostBundleIdentifier=\(frontmost?.bundleIdentifier ?? "none")")
        }
        let application = AXUIElementCreateApplication(process.processIdentifier)
        _ = AXUIElementSetMessagingTimeout(application, 0.5)
        AXUIElementSetAttributeValue(application, kAXFrontmostAttribute as CFString, kCFBooleanTrue)
    }

    private func isPanelSurface(_ node: ShippedAXNode) -> Bool {
        ["AXSheet", "AXDialog"].contains(node.role) || node.subrole.contains("Dialog") || node.subrole.contains("Sheet")
    }

    private func axWindows() -> [(window: ShippedAXNode, nodes: [ShippedAXNode])] {
        guard let pid = activePID else { return [] }
        let application = AXUIElementCreateApplication(Int32(pid))
        _ = AXUIElementSetMessagingTimeout(application, 0.25)
        var rawWindows: CFTypeRef?
        guard AXUIElementCopyAttributeValue(application, kAXWindowsAttribute as CFString, &rawWindows) == .success,
              let windows = rawWindows as? [AXUIElement] else { return [] }
        let deadline = ProcessInfo.processInfo.systemUptime + 3
        var budget = 8000
        // Preserve the full app tree, but skip only file-list branches inside
        // the actual native picker so nested overwrite/loss sheets stay visible.
        func visit(_ element: AXUIElement, depth: Int, withinNativeFilePanel: Bool) -> (nodes: [ShippedAXNode], surfaces: [(window: ShippedAXNode, nodes: [ShippedAXNode])]) {
            guard depth < 48, budget > 0, ProcessInfo.processInfo.systemUptime < deadline else { return ([], []) }
            _ = AXUIElementSetMessagingTimeout(element, 0.25)
            budget -= 1
            let node = axNode(element)
            let withinFilePanel = withinNativeFilePanel || NativePanelAXTraversal.isNativeFilePanelSurface(
                role: node.role, subrole: node.subrole, identifier: node.identifier)
            var nodes = [node]
            var surfaces: [(window: ShippedAXNode, nodes: [ShippedAXNode])] = []
            var rawChildren: CFTypeRef?
            if NativePanelAXTraversal.shouldDescend(role: node.role, identifier: node.identifier,
                                                    withinNativeFilePanel: withinFilePanel),
               AXUIElementCopyAttributeValue(element, kAXChildrenAttribute as CFString, &rawChildren) == .success,
               let children = rawChildren as? [AXUIElement] {
                for child in children where budget > 0 {
                    let visited = visit(child, depth: depth + 1, withinNativeFilePanel: withinFilePanel)
                    nodes.append(contentsOf: visited.nodes)
                    surfaces.append(contentsOf: visited.surfaces)
                }
            }
            if isPanelSurface(node) { surfaces.insert((node, nodes), at: 0) }
            return (nodes, surfaces)
        }
        return windows.flatMap { window in
            let root = axNode(window)
            let visited = visit(window, depth: 0, withinNativeFilePanel: false)
            return [(window: root, nodes: visited.nodes)] + visited.surfaces
        }
    }

    private func axNode(_ element: AXUIElement) -> ShippedAXNode {
        _ = AXUIElementSetMessagingTimeout(element, 0.25)
        func attribute(_ name: CFString) -> CFTypeRef? {
            var value: CFTypeRef?
            return AXUIElementCopyAttributeValue(element, name, &value) == .success ? value : nil
        }
        func string(_ name: CFString) -> String { attribute(name) as? String ?? "" }
        var frame: CGRect?
        if let position = attribute(kAXPositionAttribute as CFString), CFGetTypeID(position) == AXValueGetTypeID(),
           let size = attribute(kAXSizeAttribute as CFString), CFGetTypeID(size) == AXValueGetTypeID() {
            let position = unsafeBitCast(position, to: AXValue.self), size = unsafeBitCast(size, to: AXValue.self)
            var point = CGPoint.zero, dimensions = CGSize.zero
            if AXValueGetValue(position, .cgPoint, &point), AXValueGetValue(size, .cgSize, &dimensions) {
                frame = CGRect(origin: point, size: dimensions)
            }
        }
        let enabledValue = attribute(kAXEnabledAttribute as CFString) as? Bool
        return ShippedAXNode(element: element, role: string(kAXRoleAttribute as CFString), subrole: string(kAXSubroleAttribute as CFString), identifier: string(kAXIdentifierAttribute as CFString), title: string(kAXTitleAttribute as CFString), description: string(kAXDescriptionAttribute as CFString), help: string(kAXHelpAttribute as CFString), value: string(kAXValueAttribute as CFString), roleDescription: string(kAXRoleDescriptionAttribute as CFString), enabled: enabledValue ?? true, frame: frame)
    }

    private func writeAXEvidence(_ name: String) throws {
        let nodes = axWindows().flatMap({ $0.nodes }).prefix(600).map { node -> [String: Any] in
            var value: [String: Any] = ["role": node.role, "subrole": node.subrole, "identifier": node.identifier, "title": String(node.title.prefix(240)), "description": String(node.description.prefix(240)), "help": String(node.help.prefix(240)), "value": String(node.value.prefix(500)), "enabled": node.enabled]
            if let frame = node.frame { value["frame"] = ["x": frame.minX, "y": frame.minY, "width": frame.width, "height": frame.height] }
            return value
        }
        try JSONSerialization.data(withJSONObject: ["pid": activePID as Any? ?? NSNull(), "nodes": nodes], options: [.prettyPrinted, .sortedKeys]).write(to: output.appendingPathComponent(name + "-ax.json"), options: .atomic)
    }

    private func largestOwnedWindow() -> (id: Int, bounds: CGRect)? {
        guard let pid = activePID, let windows = CGWindowListCopyWindowInfo(.optionOnScreenOnly, kCGNullWindowID) as? [[String: Any]] else { return nil }
        let candidates = windows.compactMap { window -> (id: Int, bounds: CGRect)? in
            guard (window[kCGWindowOwnerPID as String] as? Int) == pid,
                  let id = window[kCGWindowNumber as String] as? Int,
                  let raw = window[kCGWindowBounds as String] as? [String: Any],
                  let x = raw["X"] as? Double, let y = raw["Y"] as? Double,
                  let width = raw["Width"] as? Double, let height = raw["Height"] as? Double,
                  width > 500, height > 350 else { return nil }
            return (id, CGRect(x: x, y: y, width: width, height: height))
        }
        return candidates.max { $0.bounds.width * $0.bounds.height < $1.bounds.width * $1.bounds.height }
    }

    private func capture(_ name: String) async throws {
        verifier.mark("shipped-capture-\(name)-secure-check")
        guard !axWindows().flatMap({ $0.nodes }).contains(where: {
            ($0.role.lowercased().contains("secure") || $0.roleDescription.lowercased().contains("secure")) && !$0.value.isEmpty
        }) else {
            throw HostError.denied("Screenshot blocked while an Accessibility secure field contains a value")
        }
        guard let window = largestOwnedWindow() else { throw HostError.unavailable("No visible owned shipped window for \(name)") }
        verifier.mark("shipped-capture-\(name)-start")
        let file = output.appendingPathComponent(name + ".png")
        let process = Process()
        process.executableURL = URL(fileURLWithPath: "/usr/sbin/screencapture")
        process.arguments = ["-x", "-o", "-l", String(window.id), file.path]
        process.environment = SubprocessEnvironment.utility(overrides: ownedTemporary.map { ["TMPDIR": $0.path] })
        process.standardOutput = FileHandle.nullDevice
        process.standardError = FileHandle.nullDevice
        try process.run()
        do { _ = try await waitFor("owned screenshot process", seconds: 30) { !process.isRunning } }
        catch { process.terminate(); throw error }
        verifier.mark("shipped-capture-\(name)-exited")
        let data = try Data(contentsOf: file)
        let signature = Data([137, 80, 78, 71, 13, 10, 26, 10])
        guard process.terminationStatus == 0, data.count >= 24, data.prefix(8) == signature,
              data[12] == 73, data[13] == 72, data[14] == 68, data[15] == 82,
              UInt32(bigEndian: data[16..<20].withUnsafeBytes { $0.loadUnaligned(as: UInt32.self) }) > 500 else {
            throw HostError.unavailable("Actual shipped AppKit screenshot failed")
        }
        verifier.mark("shipped-capture-\(name)-loaded")
        screenshots.append(file.lastPathComponent)
    }

    private func waitFor<T>(_ name: String, seconds: Int, _ condition: @escaping () -> T?) async throws -> T {
        let deadline = ProcessInfo.processInfo.systemUptime + Double(seconds)
        while ProcessInfo.processInfo.systemUptime < deadline {
            if let value = condition() {
                if let ready = value as? Bool, !ready {
                    await verifier.pause(150)
                    continue
                }
                return value
            }
            await verifier.pause(150)
        }
        throw HostError.unavailable("Timed out: " + name)
    }

    private func requireInside(_ file: URL, root: URL) throws -> URL {
        let rootPath = root.resolvingSymlinksInPath().standardizedFileURL.path
        let path = file.resolvingSymlinksInPath().standardizedFileURL.path
        guard file.isFileURL, path == rootPath || path.hasPrefix(rootPath + "/") else { throw HostError.denied("Shipped lifecycle path escaped its owned root") }
        return URL(fileURLWithPath: path)
    }

    private func readOwnedFile(_ file: URL, root: URL, maximumBytes: Int) throws -> Data {
        let canonical = try requireInside(file, root: root)
        let values = try canonical.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey, .fileSizeKey])
        let originalValues = try file.resourceValues(forKeys: [.isSymbolicLinkKey])
        guard values.isRegularFile == true, values.isSymbolicLink != true, originalValues.isSymbolicLink != true,
              let size = values.fileSize, size >= 0, size <= maximumBytes else {
            throw HostError.denied("Shipped lifecycle input is not a bounded ordinary owned file")
        }
        return try Data(contentsOf: canonical)
    }

    private func sha256(_ data: Data) -> String {
        SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
    }
}

extension IntegrationVerifier {
    func runShippedLifecycleGate() async {
        let harness = ShippedLifecycleHarness(verifier: self)
        let passed = await harness.run()
        do {
            guard harness.canWriteResults else { throw HostError.denied("Owned output directory was not validated") }
            let data = try JSONSerialization.data(withJSONObject: harness.results(passed: passed), options: [.prettyPrinted, .sortedKeys])
            try data.write(to: output.appendingPathComponent("shipped-lifecycle-results.json"), options: .atomic)
        } catch {
            fputs("Shipped lifecycle results could not be written: \(error.localizedDescription)\n", stderr)
            exit(70)
        }
        exit(passed ? 0 : 1)
    }
}
