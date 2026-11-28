import AppKit
import CryptoKit
import Foundation
import Darwin
import MavisoNative
import MavisoAcceptanceSupport

extension IntegrationVerifier {
    func validateDocumentReviewInvocation() throws {
        let args = Array(arguments.dropFirst())
        guard (args.count == 5 || args.count == 7 && args[5] == "--fixture"),
              args[0] == "--document-review-preflight", args[1] == "--resources", args[3] == "--output" else {
            throw HostError.denied("Use only --document-review-preflight --resources <app Resources> --output <fresh Downloads folder> [--fixture <fixed synthetic DOCX>]")
        }
        let fm = FileManager.default
        let projectRoot = URL(fileURLWithPath: fm.currentDirectoryPath, isDirectory: true).resolvingSymlinksInPath().standardizedFileURL
        let resourceURL = URL(fileURLWithPath: args[2], isDirectory: true).standardizedFileURL
        let outputURL = URL(fileURLWithPath: args[4], isDirectory: true).standardizedFileURL
        let bundleResources = projectRoot.appendingPathComponent("dist/Maviso.app/Contents/Resources", isDirectory: true).resolvingSymlinksInPath().standardizedFileURL
        // The canonical relocated product that native-integration-test.sh extracts
        // from the hash-verified, codesign-verified release ZIP; CI acceptance runs
        // every independent gate against exactly this shipped bundle.
        let relocatedResources = projectRoot.appendingPathComponent("dist/native-acceptance/Relocated 满视 Workspace/Maviso.app/Contents/Resources", isDirectory: true).resolvingSymlinksInPath().standardizedFileURL
        let stagedResources = projectRoot.appendingPathComponent("dist/native-acceptance/document-review-resources-v10", isDirectory: true).resolvingSymlinksInPath().standardizedFileURL
        let finalBundleResources = projectRoot.appendingPathComponent("dist/native-acceptance/final-release-20261029/Maviso.app/Contents/Resources", isDirectory: true).resolvingSymlinksInPath().standardizedFileURL
        let finalStagedResources = projectRoot.appendingPathComponent("dist/native-acceptance/final-release-20261029/acceptance-resources", isDirectory: true).resolvingSymlinksInPath().standardizedFileURL
        let isolatedV3BundleResources = projectRoot.appendingPathComponent("dist/native-acceptance/isolated-app-launch-20261029-v3-lifecycle-slow-worker/Maviso-Isolated-Lifecycle.app/Contents/Resources", isDirectory: true).resolvingSymlinksInPath().standardizedFileURL
        let expectedBundleResources: URL?
        if resourceURL == bundleResources || resourceURL == stagedResources {
            expectedBundleResources = bundleResources
        } else if resourceURL == relocatedResources {
            expectedBundleResources = relocatedResources
        } else if resourceURL == finalBundleResources || resourceURL == finalStagedResources {
            expectedBundleResources = finalBundleResources
        } else if resourceURL == isolatedV3BundleResources {
            expectedBundleResources = isolatedV3BundleResources
        } else {
            expectedBundleResources = nil
        }
        let expectedRuntime = (expectedBundleResources ?? bundleResources).appendingPathComponent("Runtime", isDirectory: true).resolvingSymlinksInPath().standardizedFileURL
        let expectedHelpers = (expectedBundleResources ?? bundleResources).appendingPathComponent("Helpers", isDirectory: true).resolvingSymlinksInPath().standardizedFileURL
        let runtime = resourceURL.appendingPathComponent("Runtime", isDirectory: true)
        let helpers = resourceURL.appendingPathComponent("Helpers", isDirectory: true)
        let worker = resourceURL.appendingPathComponent("Worker/worker.cjs")
        let workspaceIndex = resourceURL.appendingPathComponent("Workspace/index.html")
        guard expectedBundleResources != nil,
              resourceURL.path == args[2], resourceURL.resolvingSymlinksInPath().standardizedFileURL == resourceURL,
              runtime.resolvingSymlinksInPath().standardizedFileURL == expectedRuntime,
              helpers.resolvingSymlinksInPath().standardizedFileURL == expectedHelpers,
              fm.fileExists(atPath: workspaceIndex.path), workspaceIndex.resolvingSymlinksInPath().standardizedFileURL.path.hasPrefix(resourceURL.path + "/"),
              fm.isExecutableFile(atPath: resourceURL.appendingPathComponent("Runtime/node/bin/node").path),
              fm.isExecutableFile(atPath: resourceURL.appendingPathComponent("Runtime/bin/soffice").path),
              fm.isExecutableFile(atPath: resourceURL.appendingPathComponent("Helpers/MavisoRenderPDF").path),
              fm.fileExists(atPath: worker.path), worker.resolvingSymlinksInPath().standardizedFileURL.path.hasPrefix(resourceURL.path + "/") else {
            throw HostError.denied("The supplied resources are not the complete candidate bundle or its reviewed test-only staging root")
        }
        guard let downloads = fm.urls(for: .downloadsDirectory, in: .userDomainMask).first?.resolvingSymlinksInPath().standardizedFileURL,
              outputURL.deletingLastPathComponent().resolvingSymlinksInPath().standardizedFileURL == downloads,
              outputURL.lastPathComponent.hasPrefix("maviso-document-review-"),
              outputURL.resolvingSymlinksInPath().standardizedFileURL == outputURL,
              let attributes = try? fm.attributesOfItem(atPath: outputURL.path),
              attributes[.type] as? FileAttributeType == .typeDirectory,
              (attributes[.posixPermissions] as? NSNumber)?.intValue == 0o700,
              (attributes[.ownerAccountID] as? NSNumber)?.uint32Value == getuid(),
              (try? fm.contentsOfDirectory(atPath: outputURL.path).isEmpty) == true else {
            throw HostError.denied("Output must be a fresh, empty, owner-only folder directly under Downloads")
        }
        let originalFixture = projectRoot.appendingPathComponent("tests/fixtures/documents/complex.docx")
        let twoPageFixture = projectRoot.appendingPathComponent("dist/native-acceptance/test-fixtures/complex-two-pages.docx")
        let fixtureArgument = args.count == 7 ? args[6] : originalFixture.path
        let fixture = URL(fileURLWithPath: fixtureArgument).standardizedFileURL
        let acceptedFixtures = [
            originalFixture.path: "aa3561ac98ced1a3662cfad456291289c8f4aa135f7e86d78edb8da1f458e4b1",
            twoPageFixture.path: "3ee60cc983b6674add64c690c7ba84181717873c93461319605896dcdcf4ef27"
        ]
        guard fixture.path == fixtureArgument,
              fixture.resolvingSymlinksInPath().standardizedFileURL == fixture,
              let expectedHash = acceptedFixtures[fixture.path],
              let bytes = try? Data(contentsOf: fixture), Self.sha256(bytes) == expectedHash else {
            throw HostError.denied("The DOCX fixture is not one of the fixed synthetic inputs or its SHA-256 changed")
        }
    }

    private func safeOfficePreviewDiagnostic(_ notice: String) -> String {
        if let converter = AcceptanceEvidence.officePreviewFailureDiagnostic(notice) { return converter }
        let warning = "原件版式预览未完成；当前编辑内容是提取后的整理稿，版式和分页可能有差异。"
        var detail = notice.replacingOccurrences(of: warning, with: "")
        detail = detail.replacingOccurrences(of: #"/(?:Users|private/var|var/folders)/[^\s)\]}]+"#, with: "[path]", options: .regularExpression)
        detail = detail.replacingOccurrences(of: #"(?i)(?:api[_-]?key|access[_-]?token|authorization|bearer)\s*[:=]?\s*[A-Za-z0-9._-]{8,}"#, with: "[credential-redacted]", options: .regularExpression)
        detail = detail.replacingOccurrences(of: #"\s+"#, with: " ", options: .regularExpression).trimmingCharacters(in: .whitespacesAndNewlines)
        return "Unclassified preview error (sanitized): " + String(detail.prefix(180))
    }

    private static func sha256(_ data: Data) -> String {
        SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
    }

    func saveDocumentReviewSessionDiagnostic() async {
        var sessions: [[String: Any]] = []
        let documents = privateRoot.appendingPathComponent("Documents")
        if let roots = try? FileManager.default.contentsOfDirectory(at: documents, includingPropertiesForKeys: [.isDirectoryKey]) {
            for root in roots.sorted(by: { $0.path < $1.path }) {
                guard let snapshot = try? readSession(at: root) else { continue }
                let originals = snapshot["originals"] as? [[String: Any]] ?? []
                sessions.append([
                    "directory": root.lastPathComponent,
                    "snapshotID": snapshot["id"] as? String ?? "missing",
                    "snapshotKeys": (snapshot.keys.sorted()),
                    "originalCount": originals.count,
                    "originalPaths": originals.compactMap { $0["relativePath"] as? String },
                    "sectionCount": (snapshot["sections"] as? [[String: Any]] ?? []).count,
                    "mediaCount": (snapshot["media"] as? [[String: Any]] ?? []).count
                ])
            }
        }
        var page: [String: Any] = ["available": false]
        if let raw = try? await evaluate(controller.workspace, "JSON.stringify({home:!!document.querySelector('.home-import-card')&&!document.querySelector('.home-import-card').closest('[hidden]'),editor:!!document.querySelector('[data-testid=document-editor]'),editorCharacters:document.querySelector('[data-testid=document-editor]')?.textContent?.length??0,importing:[...document.querySelectorAll('.save-state,.notice,.inline-error')].map(e=>e.textContent?.trim()??'').filter(Boolean).slice(0,10),title:document.querySelector('input[aria-label=\"文档标题\"]')?.value??''})") as? String,
           let value = try? JSONSerialization.jsonObject(with: Data(raw.utf8)) as? [String: Any] {
            page = value
        }
        let diagnostic: [String: Any] = ["applicationRoot": privateRoot.path, "documentsDirectoryExists": FileManager.default.fileExists(atPath: documents.path), "sessions": sessions, "page": page]
        if let data = try? JSONSerialization.data(withJSONObject: diagnostic, options: [.prettyPrinted, .sortedKeys]) {
            try? data.write(to: output.appendingPathComponent("document-review-session-diagnostic.json"), options: .atomic)
        }
    }

    func runDocumentReviewPreflight() async throws {
        _ = try await evaluate(controller.workspace, "window.maviso.request('host.ready').then(x=>window.__documentReviewReady=x);void 0")
        try await wait("bundled worker initialized", seconds: 15) {
            (try? await self.evaluate(self.controller.workspace, "window.__documentReviewReady?.taskLauncher===true")) as? Bool == true
        }
        let home = try await evaluate(controller.workspace, "!!document.querySelector('.home-import-card') && !document.querySelector('.home-import-card').closest('[hidden]')") as? Bool == true
        record("fresh empty home is visible", home, "no workpage was created")
        guard home else { throw HostError.denied("Document review requires the fresh empty home") }

        _ = try await evaluate(controller.workspace, "window.maviso.request('models.list').then(x=>window.__documentReviewModels=x);void 0")
        try await wait("empty model store", seconds: 10) {
            (try? await self.evaluate(self.controller.workspace, "Array.isArray(window.__documentReviewModels?.connections)")) as? Bool == true
        }
        let emptyModels = (try await evaluate(controller.workspace, "window.__documentReviewModels.connections.length===0")) as? Bool == true
        record("no model connection or credential is present", emptyModels)
        guard emptyModels else { throw HostError.denied("Document review refuses a configured model connection") }

        let fixturePath = argument("--fixture") ?? URL(fileURLWithPath: FileManager.default.currentDirectoryPath, isDirectory: true).appendingPathComponent("tests/fixtures/documents/complex.docx").path
        let fixture = URL(fileURLWithPath: fixturePath, isDirectory: false)
        let source = try Data(contentsOf: fixture), sourceHash = Self.sha256(source)
        mark("document review: import synthetic DOCX")
        try await chooseDocumentInNativePanel(fixture, captureScreenshots: false)
        try await wait("synthetic DOCX imported into the fresh isolated session", seconds: 90) {
            (try? await self.evaluate(self.controller.workspace, "!!document.querySelector('[data-testid=document-editor]')")) as? Bool == true
        }
        var safePreviewFailure: String?
        try await wait("native original-layout preview completed or reported a bounded failure", seconds: 120) {
            let script = "JSON.stringify({ready:!!document.querySelector('.original-preview[aria-label=\"原件版式预览\"]'),notice:document.querySelector('.notice')?.textContent||''})"
            guard let raw = (try? await self.evaluate(self.controller.workspace, script)) as? String,
                  let data = raw.data(using: .utf8),
                  let status = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return false }
            if status["ready"] as? Bool == true { return true }
            if let notice = status["notice"] as? String, notice.contains("原件版式预览未完成") {
                safePreviewFailure = self.safeOfficePreviewDiagnostic(notice)
                return true
            }
            return false
        }
        if let safePreviewFailure {
            record("Office preview sanitized failure diagnostic", false, safePreviewFailure)
            throw HostError.unavailable("The synthetic original-layout preview did not complete; sanitized diagnostic recorded")
        }

        try await wait("isolated import original source record persisted", seconds: 30) {
            guard let session = try? self.readSession(self.privateRoot) else { return false }
            return !(session.snapshot["originals"] as? [[String: Any]] ?? []).isEmpty
        }
        guard let session = try readSession(privateRoot),
              let originals = session.snapshot["originals"] as? [[String: Any]],
              let relative = originals.first?["relativePath"] as? String else {
            throw HostError.invalid("The isolated import did not retain its original source record")
        }
        let root = session.root.resolvingSymlinksInPath().standardizedFileURL
        let copy = root.appendingPathComponent(relative).resolvingSymlinksInPath().standardizedFileURL
        guard copy.path.hasPrefix(root.path + "/") else { throw HostError.denied("Original copy escaped the isolated document session") }
        let copiedBytes = try Data(contentsOf: copy)
        record("DOCX source bytes retained in the isolated session", Self.sha256(copiedBytes) == sourceHash && copiedBytes == source, sourceHash)

        mark("document review: verify rendered first page")
        try await wait("bundled PDF renderer displays the original first page", seconds: 20) {
            (try? await self.evaluate(self.controller.workspace, "(document.querySelector('.original-preview-page img')?.naturalWidth||0)>0")) as? Bool == true
        }
        let loadedFirstPage = try await evaluate(controller.workspace, "JSON.stringify({label:document.querySelector('.original-preview-controls span')?.textContent??'',alt:document.querySelector('.original-preview-page img')?.alt??'',width:document.querySelector('.original-preview-page img')?.naturalWidth??0})") as? String ?? "{}"
        guard let pageData = loadedFirstPage.data(using: .utf8), let pageEvidence = try JSONSerialization.jsonObject(with: pageData) as? [String: Any],
              let label = pageEvidence["label"] as? String, let width = pageEvidence["width"] as? Int, width > 0,
              let pageCount = label.split(separator: "/").last.flatMap({ Int($0.filter(\.isNumber)) }), (1...500).contains(pageCount) else {
            throw HostError.unavailable("The bundled PDF renderer did not produce a visible, bounded first page")
        }
        if fixture.lastPathComponent == "complex-two-pages.docx", pageCount < 2 {
            throw HostError.invalid("The fixed two-page DOCX rendered fewer than two preview pages")
        }
        let firstBoundary = try await evaluate(controller.workspace, "JSON.stringify({previousDisabled:document.querySelector('.original-preview button[aria-label=\"上一页\"]')?.disabled===true,nextDisabled:document.querySelector('.original-preview button[aria-label=\"下一页\"]')?.disabled===true})") as? String ?? "{}"
        guard let firstBoundaryData=firstBoundary.data(using:.utf8),let firstControls=try JSONSerialization.jsonObject(with:firstBoundaryData) as? [String:Bool],firstControls["previousDisabled"]==true,firstControls["nextDisabled"]==(pageCount==1) else{throw HostError.invalid("Original preview first-page controls do not match the rendered page count")}
        var navigation = pageCount == 1 ? "single-page fixture: both previous and next controls are disabled" : "first page: previous is disabled and next is enabled"
        if pageCount > 1 {
            try await clickElement("document.querySelector('.original-preview button[aria-label=\"下一页\"]')")
            try await wait("preview advances to page two") {
                (try? await self.evaluate(self.controller.workspace, "(()=>{const image=document.querySelector('.original-preview-page img');return !!image&&image.alt.includes('第 2 页')&&image.naturalWidth>0})()")) as? Bool == true
            }
            let secondBoundary = try await evaluate(controller.workspace, "JSON.stringify({previousDisabled:document.querySelector('.original-preview button[aria-label=\"上一页\"]')?.disabled===true,nextDisabled:document.querySelector('.original-preview button[aria-label=\"下一页\"]')?.disabled===true})") as? String ?? "{}"
            guard let secondData=secondBoundary.data(using:.utf8),let secondControls=try JSONSerialization.jsonObject(with:secondData) as? [String:Bool],secondControls["previousDisabled"]==false,secondControls["nextDisabled"]==(pageCount==2) else{throw HostError.invalid("Original preview next-page controls do not match the rendered page count")}
            try await clickElement("document.querySelector('.original-preview button[aria-label=\"上一页\"]')")
            try await wait("preview returns to page one") {
                (try? await self.evaluate(self.controller.workspace, "document.querySelector('.original-preview-page img')?.alt.includes('第 1 页')")) as? Bool == true
            }
            let returnedBoundary = try await evaluate(controller.workspace, "JSON.stringify({previousDisabled:document.querySelector('.original-preview button[aria-label=\"上一页\"]')?.disabled===true,nextDisabled:document.querySelector('.original-preview button[aria-label=\"下一页\"]')?.disabled===true})") as? String ?? "{}"
            guard let returnedData=returnedBoundary.data(using:.utf8),let returnedControls=try JSONSerialization.jsonObject(with:returnedData) as? [String:Bool],returnedControls["previousDisabled"]==true,returnedControls["nextDisabled"]==false else{throw HostError.invalid("Original preview did not return to its first-page boundary")}
            navigation = "page 1 → page 2 → page 1; both edge-control states verified"
        }
        record("native original preview page count", true, "pages=\(pageCount)")
        record("native original preview page boundaries", true, navigation)
        try await clickElement("Array.from(document.querySelectorAll('.original-preview button')).find(e=>e.textContent.includes('关闭预览'))")
        try await wait("original preview closed") { (try? await self.evaluate(self.controller.workspace, "!document.querySelector('.original-preview')")) as? Bool == true }

        mark("document review: inspect editable DOCX table")
        let tableHTML = try await evaluate(controller.workspace, "document.querySelector('[data-testid=document-editor]').innerHTML") as? String ?? ""
        let tableReady = tableHTML.contains("N00") && tableHTML.contains("12345.67") && tableHTML.contains("rowspan=\"2\"")
        record("synthetic complex table reaches editable document", tableReady)
        guard tableReady else { throw HostError.invalid("The expected synthetic table was not imported") }

        try await clickElement("document.querySelector('[data-testid=document-editor] table td')")
        type(" DOC_REVIEW_EDIT ")
        try await wait("table edit checkpoint reaches the private session") {
            guard let updated = try? self.snapshot() else { return false }
            return String(describing: updated).contains("DOC_REVIEW_EDIT")
        }
        try FileManager.default.createDirectory(at: output.appendingPathComponent("saved-synthetic", isDirectory: true), withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        try await clickElement("document.querySelector('input[aria-label=\"文档标题\"]')")
        NSApp.sendAction(NSSelectorFromString("selectAll:"), to: nil, from: nil)
        type("document-review")
        clickNative(try nativeButton("primary"))
        try await wait("native HTML save panel is visible", seconds: 20) { self.activeNativePanel() != nil }
        guard let panel = activeNativePanel() else { throw HostError.unavailable("The document review save panel did not open") }
        let destination = output.appendingPathComponent("saved-synthetic", isDirectory: true)
        panel.directoryURL = destination
        panel.nameFieldStringValue = "document-review.html"
        try await wait("native save panel is constrained to synthetic output") {
            AcceptancePath.matches(panel.directoryURL, destination) && panel.nameFieldStringValue == "document-review.html"
        }
        try await confirmNativePanel(panel, expectedFilename: "document-review.html", captureScreenshots: false)
        let saved = destination.appendingPathComponent("document-review.html")
        try await wait("native worker writes the editable HTML", seconds: 30) { FileManager.default.fileExists(atPath: saved.path) && self.controller.window?.isDocumentEdited == false }
        let html = try String(contentsOf: saved, encoding: .utf8)
        let savedEditableContent = html.contains("N00") && html.contains("DOC_REVIEW_EDIT")
        record("native HTML save retains the edited table content", savedEditableContent)
        record("source fixture remains unchanged after preview, edit and save", Self.sha256(try Data(contentsOf: fixture)) == sourceHash)
        guard savedEditableContent, Self.sha256(try Data(contentsOf: fixture)) == sourceHash else { throw HostError.invalid("Document review save did not preserve the expected source and edited content") }
    }
}
