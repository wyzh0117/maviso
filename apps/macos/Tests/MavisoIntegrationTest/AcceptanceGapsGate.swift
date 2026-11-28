import AppKit
import WebKit
import CryptoKit
import Foundation
import Darwin
@testable import MavisoNative
import MavisoAcceptanceSupport

@MainActor
func runPublicMediaPreflight() async throws {
    guard let verifier = NSApp.delegate as? IntegrationVerifier else {
        throw HostError.unavailable("Missing acceptance verifier delegate")
    }
    try await verifier.performPublicMediaPreflight()
}

@MainActor
func runAcceptanceGapsPreflight() async throws {
    guard let verifier = NSApp.delegate as? IntegrationVerifier else {
        throw HostError.unavailable("Missing acceptance verifier delegate")
    }
    try await verifier.performAcceptanceGapsPreflight()
}

extension IntegrationVerifier {
    private func gapQuote(_ value: String) -> String {
        String(decoding: try! JSONEncoder().encode(value), as: UTF8.self)
    }

    private func gapSHA256(_ data: Data) -> String {
        SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
    }

    private func gapOwnedRoot() throws -> URL {
        // WorkspaceWindowController intentionally keeps its host services private. The verifier's
        // privateRoot is the exact applicationRoot used to construct and recreate that controller.
        let root = privateRoot.resolvingSymlinksInPath().standardizedFileURL
        let outputRoot = output.resolvingSymlinksInPath().standardizedFileURL.path
        guard root.isFileURL, root.path == outputRoot || root.path.hasPrefix(outputRoot + "/") else {
            throw HostError.denied("Acceptance private root is outside harness output")
        }
        return root
    }

    private func gapApplicationRoot(_ owned: URL) -> URL {
        owned.lastPathComponent == "Documents" ? owned.deletingLastPathComponent() : owned
    }

    private func gapRequireInside(_ file: URL, owned: URL) throws {
        let root = owned.resolvingSymlinksInPath().standardizedFileURL.path
        let path = file.resolvingSymlinksInPath().standardizedFileURL.path
        guard path == root || path.hasPrefix(root + "/") else {
            throw HostError.denied("Acceptance path escaped its owned root: \(file.lastPathComponent)")
        }
    }

    private func gapCreateOwnedDirectory(_ url: URL, owned: URL) throws {
        try gapRequireInside(url, owned: owned)
        guard !FileManager.default.fileExists(atPath: url.path) else {
            throw HostError.denied("Acceptance output directory must be fresh: \(url.lastPathComponent)")
        }
        try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
    }

    private func gapAssert(_ pass: Bool, _ name: String, _ detail: String = "") throws {
        record(name, pass, detail)
        guard pass else { throw HostError.denied("Acceptance assertion failed: \(name). \(detail)") }
    }

    private func gapSession() throws -> (root: URL, snapshot: [String: Any], record: [String: Any])? {
        let owned = try gapOwnedRoot()
        let fm = FileManager.default
        var roots: [URL] = [owned]
        for base in [owned, owned.appendingPathComponent("Documents", isDirectory: true)] {
            if let children = try? fm.contentsOfDirectory(at: base, includingPropertiesForKeys: nil) {
                roots.append(contentsOf: children.filter { $0.hasDirectoryPath })
            }
        }
        var found: [(root: URL, snapshot: [String: Any], record: [String: Any])] = []
        for root in roots {
            guard let data = try? Data(contentsOf: root.appendingPathComponent("recovery-state.json")),
                  let state = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let snapshot = state["snapshot"] as? [String: Any] else { continue }
            found.append((root, snapshot, state))
        }
        return found.max { lhs, rhs in
            (lhs.record["updatedAt"] as? String ?? "") < (rhs.record["updatedAt"] as? String ?? "")
        }
    }

    private func gapSnapshot() throws -> [String: Any] {
        guard let session = try gapSession() else { throw HostError.unavailable("Acceptance document checkpoint is unavailable") }
        return session.snapshot
    }

    private func gapWaitSnapshot(_ name: String, seconds: Int = 30, _ predicate: @escaping ([String: Any]) -> Bool) async throws {
        try await wait(name, seconds: seconds) {
            guard let session = try? self.gapSession() else { return false }
            return predicate(session.snapshot)
        }
    }

    private func gapMedia(_ title: String, in snapshot: [String: Any]) -> [String: Any]? {
        (snapshot["media"] as? [[String: Any]] ?? []).first { ($0["title"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines) == title }
    }

    private func gapMediaUseCount(_ id: String, in snapshot: [String: Any]) -> Int {
        (snapshot["sections"] as? [[String: Any]] ?? [])
            .flatMap { $0["blocks"] as? [[String: Any]] ?? [] }
            .filter { $0["mediaId"] as? String == id }.count
    }

    private func gapElement(_ selector: String) -> String {
        "document.querySelector(\(gapQuote(selector)))"
    }

    private func gapCardExpression(_ title: String) -> String {
        "Array.from(document.querySelectorAll('.library-card')).find(card=>card.querySelector('h3')?.textContent.trim()===\(gapQuote(title)))"
    }

    private func gapCardButtonExpression(_ title: String, _ label: String) -> String {
        "Array.from((\(gapCardExpression(title)))?.querySelectorAll('button')??[]).find(button=>button.textContent.trim()===\(gapQuote(label)))"
    }

    private func gapCardButtonEnabled(_ title: String, _ label: String) async throws -> Bool {
        try await evaluate(controller.workspace, "(()=>{const button=(\(gapCardButtonExpression(title, label)));return !!button&&!button.disabled})()") as? Bool ?? false
    }

    private func gapClickCardButton(_ title: String, _ label: String) async throws {
        try await wait("media card action \(title) \(label)") {
            (try? await self.gapCardButtonEnabled(title, label)) == true
        }
        try await clickNativeOnlyElement(gapCardButtonExpression(title, label))
    }

    private func gapTypeInto(_ expression: String, _ text: String) async throws {
        try await clickNativeOnlyElement(expression)
        NSApp.sendAction(NSSelectorFromString("selectAll:"), to: nil, from: nil)
        if text.isEmpty { type("\u{8}", keyCode: 51) } else { type(text) }
        await pause(150)
    }

    private func gapBriefState() async throws -> [String: Any] {
        let script = """
        JSON.stringify((()=>{
          const root=document.querySelector('.brief-pane');if(!root)return {ready:false};
          const field=label=>Array.from(root.querySelectorAll('label.field')).find(e=>e.querySelector('span')?.textContent===label);
          const value=label=>field(label)?.querySelector('input,textarea,select')?.value??'';
          const copy=root.querySelector('.request-copy')?.value??'';
          let brief={};try{brief=JSON.parse(copy).生成要求??{}}catch{}
          return {ready:true,format:value('输出格式'),audience:value('听众／受众'),takeaway:value('希望记住的一句话 · 必填'),targetPages:Number(value('目标页数')),tone:value('语气'),mustKeep:value('必须保留'),exclude:value('不要出现'),visualDescription:value('视觉描述'),durationVisible:!!field('讲述时长（分钟）'),paperVisible:!!field('纸张规格'),aspectVisible:!!field('页面比例'),referenceDisabled:root.querySelector('.reference-picker select')?.disabled??true,referenceOptionCount:root.querySelector('.reference-picker select')?.options.length??0,referenceSelectedCount:Array.from(root.querySelector('.reference-picker select')?.options??[]).filter(option=>option.selected).length,generateDisabled:root.querySelector('.brief-footer .button.primary')?.disabled??true,brief};
        })())
        """
        let raw = try await evaluate(controller.workspace, script) as? String ?? "{}"
        return try JSONSerialization.jsonObject(with: Data(raw.utf8)) as? [String: Any] ?? [:]
    }

    private func gapBriefField(_ label: String) -> String {
        "Array.from(document.querySelectorAll('.brief-pane label.field')).find(e=>e.querySelector('span')?.textContent===\(gapQuote(label)))?.querySelector('input,textarea,select')"
    }

    private func gapWaitDirty(_ name: String, expected: Bool = true) async throws {
        try await wait(name) {
            let dirty = (try? await self.evaluate(self.controller.workspace, "!!document.querySelector('.save-state.dirty')")) as? Bool ?? false
            return dirty == expected
        }
    }

    private func gapFocusNativePanel(_ panel: NSSavePanel) async throws {
        NSApp.activate(ignoringOtherApps: true)
        for _ in 0..<20 {
            if NSWorkspace.shared.frontmostApplication?.processIdentifier != getpid() {
                _ = NSRunningApplication.current.activate(options: [.activateAllWindows])
            }
            if NSWorkspace.shared.frontmostApplication?.processIdentifier == getpid() { break }
            await pause(100)
        }
        try await wait("acceptance native app is foreground") {
            NSWorkspace.shared.frontmostApplication?.processIdentifier == getpid()
        }
        if !panel.isKeyWindow, pickerKeyIsOwned(panel, folderPhase: true) {
            try await postPickerKey(panel, code: 53, folderPhase: true)
            await pause(300)
        }
        panel.makeKeyAndOrderFront(nil)
        try await wait("acceptance native panel is foreground and key", seconds: 10) {
            NSWorkspace.shared.frontmostApplication?.processIdentifier == getpid() && panel.isVisible && panel.isKeyWindow
        }
    }

    private func gapWithNativePanelFocus(_ panel: NSSavePanel, _ operation: () async throws -> Void) async throws {
        let keepForeground = Task { @MainActor in
            while !Task.isCancelled {
                if NSWorkspace.shared.frontmostApplication?.processIdentifier != getpid() {
                    _ = NSRunningApplication.current.activate(options: [.activateAllWindows])
                }
                try? await Task.sleep(nanoseconds: 150_000_000)
            }
        }
        defer { keepForeground.cancel() }
        for attempt in 1...3 {
            do {
                try await gapFocusNativePanel(panel)
                try await operation()
                return
            } catch {
                guard attempt < 3, panel.isVisible, activeNativePanel() != nil else { throw error }
                mark("retry native panel input after focus transition \(attempt)")
                await pause(500)
            }
        }
        throw HostError.unavailable("Native panel focus retries exhausted")
    }

    private func gapSelectFileInNativePanel(_ file: URL) async throws {
        guard let panel = activeNativePanel() as? NSOpenPanel else { throw HostError.unavailable("Acceptance NSOpenPanel is not active") }
        try await gapWithNativePanelFocus(panel) {
            try await selectFileInNativePanel(file, captureScreenshots: false)
        }
    }

    private func gapImportMedia(_ file: URL) async throws {
        mark("C06/C07 native local-media import: \(file.lastPathComponent)")
        try await clickNativeOnlyElement(gapElement(".sidebar-footer .button.full"))
        try await wait("native local-media import panel") { self.activeNativePanel() is NSOpenPanel }
        try await gapSelectFileInNativePanel(file)
    }

    private func gapOpenDocument(_ file: URL) async throws {
        try await gapWaitDirty("C08 native open starts from a saved document", expected: false)
        clickNative(try nativeButton("open"))
        try await wait("native document open panel") { self.activeNativePanel() is NSOpenPanel }
        try await gapSelectFileInNativePanel(file)
    }

    private func gapCreateMarkedPNG(_ file: URL, marker: String, color: NSColor) throws -> Data {
        guard !FileManager.default.fileExists(atPath: file.path) else { throw HostError.denied("Marked PNG already exists") }
        let bitmap = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: 360, pixelsHigh: 240, bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
        NSGraphicsContext.saveGraphicsState()
        NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: bitmap)
        color.setFill()
        NSBezierPath.fill(NSRect(x: 0, y: 0, width: 360, height: 240))
        NSAttributedString(string: marker, attributes: [.font: NSFont.boldSystemFont(ofSize: 24), .foregroundColor: NSColor.black]).draw(at: NSPoint(x: 24, y: 184))
        NSAttributedString(string: "Maviso C06 native PNG", attributes: [.font: NSFont.systemFont(ofSize: 15), .foregroundColor: NSColor.black]).draw(at: NSPoint(x: 24, y: 36))
        NSGraphicsContext.restoreGraphicsState()
        guard let data = bitmap.representation(using: .png, properties: [:]),
              let decoded = NSBitmapImageRep(data: data), decoded.pixelsWide == 360, decoded.pixelsHigh == 240 else {
            throw HostError.denied("NSBitmapImageRep did not produce the requested marked PNG")
        }
        try data.write(to: file, options: .atomic)
        try FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: file.path)
        return data
    }

    private func gapRemoveMediaBlock(_ relativePath: String) async throws {
        let block = """
        (()=>{const path=\(gapQuote(relativePath));return Array.from(document.querySelectorAll('[data-testid="document-editor"] [data-editor-block]')).find(item=>Array.from(item.querySelectorAll('img,video,audio')).some(media=>{try{return decodeURIComponent(media.getAttribute('src')||'').endsWith('/'+path)}catch{return false}}))})()
        """
        let editable = "\(block)?.querySelector('[aria-label=\"媒体说明\"]')"
        let remove = "\(block)?.querySelector('button[aria-label=\"移除内容块（不删除文件）\"]')"
        try await clickNativeOnlyElement(editable)
        try await wait("native focus reveals media block actions") {
            (try? await self.evaluate(self.controller.workspace, "(()=>{const button=(\(remove));return !!button&&getComputedStyle(button).pointerEvents!=='none'&&getComputedStyle(button).opacity==='1'})()")) as? Bool == true
        }
        try await clickNativeOnlyElement(remove)
    }

    private func gapReadMediaState(_ kind: String) async throws -> [String: Any] {
        let script = """
        JSON.stringify((()=>{const media=document.querySelector('.library-media-preview \(kind)');if(!media)return null;return {tag:media.tagName,paused:media.paused,ended:media.ended,currentTime:media.currentTime,duration:media.duration,readyState:media.readyState,networkState:media.networkState,error:media.error?{code:media.error.code,message:media.error.message}:null,events:window.__gapMediaEvents??[],trustedClicks:window.__gapMediaTrustedClicks??0}})())
        """
        let raw = try await evaluate(controller.workspace, script) as? String ?? "{}"
        return try JSONSerialization.jsonObject(with: Data(raw.utf8)) as? [String: Any] ?? [:]
    }

    private func gapInstallMediaObservation(_ kind: String) async throws {
        _ = try await evaluate(controller.workspace, """
        (()=>{const media=document.querySelector('.library-media-preview \(kind)');if(!media)throw Error('Missing media preview');window.__gapMediaEvents=[];window.__gapMediaTrustedClicks=0;const remember=type=>{const events=window.__gapMediaEvents;events.push({type,time:media.currentTime,readyState:media.readyState,paused:media.paused});if(events.length>80)events.shift()};for(const type of ['loadstart','loadedmetadata','canplay','play','playing','pause','timeupdate','waiting','error'])media.addEventListener(type,()=>remember(type));const click=event=>{if(event.isTrusted&&media.contains(event.target))window.__gapMediaTrustedClicks++};document.addEventListener('click',click,true);window.__gapRemoveMediaClick=()=>document.removeEventListener('click',click,true);void 0})()
        """)
    }

    private func gapClickMediaElement(_ kind: String) async throws {
        let expression=gapElement(".library-media-preview \(kind)")
        _=try await evaluate(controller.workspace,"(()=>{const e=(\(expression));if(!e)throw Error('Missing media element');e.scrollIntoView({block:'center',behavior:'instant'});})();void 0")
        await pause(350)
        let offset=kind=="audio" ? "22" : "r.width/2"
        let raw=try await evaluate(controller.workspace,"JSON.stringify((()=>{const e=(\(expression)),r=e.getBoundingClientRect(),x=r.x+(\(offset)),y=r.y+r.height/2,h=document.elementFromPoint(x,y);if(!h||!(h===e||e.contains(h)))throw Error('Obscured native media control');return {x,y}})())") as? String ?? "{}"
        let point=try JSONSerialization.jsonObject(with:Data(raw.utf8)) as! [String:Double],frame=controller.workspace.frame,z=controller.workspace.pageZoom
        guard let x=point["x"],let y=point["y"],x.isFinite,y.isFinite else{throw HostError.invalid("Invalid native media control geometry")}
        mark("strict native media control: \(kind)")
        try await clickWeb(NSPoint(x:frame.minX+x*z,y:frame.minY+y*z))
    }

    private func gapOpenMediaPreview(_ title: String, _ kind: String) async throws {
        let present = try await evaluate(controller.workspace, "!!document.querySelector('.library-media-preview \(kind)')") as? Bool ?? false
        if !present { try await gapClickCardButton(title, "预览") }
        try await wait("native \(kind) preview controls") {
            (try? await self.evaluate(self.controller.workspace, "(()=>{const media=document.querySelector('.library-media-preview \(kind)');return !!media&&media.controls===true})()")) as? Bool == true
        }
        await pause(250)
        try await gapInstallMediaObservation(kind)
    }

    private func gapVerifyNativePlayback(_ title: String, _ kind: String) async throws {
        try await gapOpenMediaPreview(title, kind)
        let before = try await gapReadMediaState(kind)
        let initial = before["currentTime"] as? Double ?? 0
        try await gapClickMediaElement(kind)
        await pause(300)
        let pausedAfterClick = try await gapReadMediaState(kind)
        try gapAssert((pausedAfterClick["paused"] as? Bool ?? true) == false,
                      "C07/C08 \(kind) starts directly from the trusted native click",
                      "currentTime=\(pausedAfterClick["currentTime"] ?? 0), trustedClicks=\(pausedAfterClick["trustedClicks"] ?? 0), events=\(pausedAfterClick["events"] ?? [])")
        var lastState: [String: Any] = pausedAfterClick
        try await wait("trusted \(kind) element and real media advance playback", seconds: 8) {
            guard let state = try? await self.gapReadMediaState(kind), let events = state["events"] as? [[String: Any]] else { return false }
            let time = state["currentTime"] as? Double ?? 0
            return (state["paused"] as? Bool ?? true) == false && (state["ended"] as? Bool ?? false) == false &&
                time > initial + 0.02 && events.contains { $0["type"] as? String == "playing" } && events.contains { $0["type"] as? String == "timeupdate" }
        }
        lastState = try await gapReadMediaState(kind)
        let events = lastState["events"] as? [[String: Any]] ?? []
        let trusted = lastState["trustedClicks"] as? Int ?? 0
        let ready = lastState["readyState"] as? Int ?? 0
        let noError = !(lastState["error"] is [String: Any])
        try gapAssert(trusted > 0 && ready >= 2 && noError && events.contains { $0["type"] as? String == "playing" },
                            "C07/C08 \(kind) real media plays and advances \(title)",
                            "currentTime=\(lastState["currentTime"] ?? 0), readyState=\(ready), trustedClicks=\(trusted), events=\(events.count)")
        try await gapClickMediaElement(kind)
        try await wait("\(kind) pauses after native element click") {
            let state = (try? await self.gapReadMediaState(kind)) ?? [:]
            return (state["paused"] as? Bool ?? false) || (state["ended"] as? Bool ?? false)
        }
        _ = try? await evaluate(controller.workspace, "window.__gapRemoveMediaClick?.();void 0")
    }

    private func gapBeginSave(_ format: String, _ filename: String) async throws -> NSSavePanel {
        let summaryOpen = try await evaluate(controller.workspace, "document.querySelector('.save-menu')?.open===true") as? Bool ?? false
        if !summaryOpen { try await clickNativeOnlyElement(gapElement(".save-menu summary")) }
        let labels = ["txt": "纯文本 TXT · 需确认损失", "md": "Markdown · 混排素材稿", "html": "HTML · 混排素材稿"]
        guard let label = labels[format] else { throw HostError.invalid("Unsupported acceptance save format") }
        try await clickNativeOnlyElement("Array.from(document.querySelectorAll('.save-menu button')).find(button=>button.textContent.trim()===\(gapQuote(label)))")
        var panel: NSSavePanel?
        try await wait("native \(format) save panel", seconds: 15) {
            panel = self.activeNativePanel()
            return panel != nil
        }
        return panel!
    }

    private func gapConfirmSave(_ panel: NSSavePanel, filename: String, directory: URL) async throws {
        try await gapWithNativePanelFocus(panel) {
            panel.directoryURL = directory
            panel.nameFieldStringValue = filename
            try await wait("native save panel constrained to acceptance output") {
                AcceptancePath.matches(panel.directoryURL, directory) && panel.nameFieldStringValue == filename
            }
            try await confirmNativePanel(panel, expectedFilename: filename)
        }
    }

    private func gapSaveAs(_ format: String, _ filename: String, directory: URL) async throws -> URL {
        let panel = try await gapBeginSave(format, filename)
        try await gapConfirmSave(panel, filename: filename, directory: directory)
        let file = directory.appendingPathComponent(filename)
        try await wait("native \(format) save writes complete bundle", seconds: 60) { FileManager.default.fileExists(atPath: file.path) }
        try await gapWaitDirty("native \(format) save clears dirty state", expected: false)
        if (try? await evaluate(controller.workspace,"document.querySelector('.save-menu')?.open===true")) as? Bool==true{
            try await clickNativeOnlyElement(gapElement(".save-menu summary"))
        }
        return file
    }

    private func gapAddMarkerParagraph(_ marker: String) async throws {
        try await clickNativeOnlyElement(gapElement(".outline button"))
        try await clickNativeOnlyElement("Array.from(document.querySelectorAll('.doc-section.current .insert-row button')).find(button=>button.textContent.trim()==='正文')")
        let editable = "Array.from(document.querySelectorAll('.doc-section.current .editable[aria-label=\"编辑内容\"]')).at(-1)"
        try await gapTypeInto(editable, marker)
        try await gapWaitSnapshot("native editor marker checkpoint") { snapshot in
            let html = (snapshot["sections"] as? [[String: Any]] ?? []).flatMap { $0["blocks"] as? [[String: Any]] ?? [] }.compactMap { $0["html"] as? String }.joined(separator: "\n")
            return html.contains(marker)
        }
        try await gapWaitDirty("marker keeps document dirty before Markdown save")
    }

    private func gapRunTool(_ executable: URL, _ arguments: [String], scratch: URL, timeout: Double = 60) async throws -> (status: Int32, stdout: Data, stderr: Data) {
        guard FileManager.default.isExecutableFile(atPath: executable.path) else {
            throw HostError.unavailable("Required bundled tool is missing: \(executable.lastPathComponent)")
        }
        let outURL = scratch.appendingPathComponent(".gap-tool-out-\(UUID().uuidString)")
        let errURL = scratch.appendingPathComponent(".gap-tool-err-\(UUID().uuidString)")
        try Data().write(to: outURL, options: .atomic)
        try Data().write(to: errURL, options: .atomic)
        let outputHandle = try FileHandle(forWritingTo: outURL), errorHandle = try FileHandle(forWritingTo: errURL)
        defer { try? FileManager.default.removeItem(at: outURL); try? FileManager.default.removeItem(at: errURL) }
        let process = Process()
        process.executableURL = executable
        process.arguments = arguments
        process.environment = SubprocessEnvironment.utility(overrides: ["HOME": scratch.path, "TMPDIR": scratch.path])
        process.standardInput = FileHandle.nullDevice
        process.standardOutput = outputHandle
        process.standardError = errorHandle
        try process.run()
        outputHandle.closeFile(); errorHandle.closeFile()
        let deadline = ProcessInfo.processInfo.systemUptime + timeout
        while process.isRunning && ProcessInfo.processInfo.systemUptime < deadline { await pause(50) }
        if process.isRunning {
            kill(process.processIdentifier, SIGKILL)
            process.waitUntilExit()
            throw HostError.unavailable("Bundled tool timed out: \(executable.lastPathComponent)")
        }
        process.waitUntilExit()
        return (process.terminationStatus, try Data(contentsOf: outURL), try Data(contentsOf: errURL))
    }

    private func gapCreateSyntheticAV(_ directory: URL, runID: String) async throws -> [(title: String, kind: String, url: URL, data: Data, hash: String)] {
        let ffmpeg = resources.appendingPathComponent("Runtime/bin/ffmpeg")
        let video = directory.appendingPathComponent("C07-video-\(runID).mp4")
        let audio = directory.appendingPathComponent("C07-audio-\(runID).wav")
        let videoResult = try await gapRunTool(ffmpeg, [
            "-hide_banner", "-loglevel", "error", "-y",
            "-f", "lavfi", "-i", "testsrc=size=320x180:rate=12",
            "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=44100",
            "-t", "1.10", "-map", "0:v:0", "-map", "1:a:0",
            "-c:v", "h264_videotoolbox", "-pix_fmt", "yuv420p",
            "-c:a", "aac", "-movflags", "+faststart", video.path
        ], scratch: directory)
        guard videoResult.status == 0 else {
            throw HostError.denied("Bundled ffmpeg could not synthesize video: \(String(decoding: videoResult.stderr.prefix(500), as: UTF8.self))")
        }
        let audioResult = try await gapRunTool(ffmpeg, [
            "-hide_banner", "-loglevel", "error", "-y",
            "-f", "lavfi", "-i", "sine=frequency=880:sample_rate=44100",
            "-t", "0.80", "-c:a", "pcm_s16le", audio.path
        ], scratch: directory)
        guard audioResult.status == 0 else {
            throw HostError.denied("Bundled ffmpeg could not synthesize audio: \(String(decoding: audioResult.stderr.prefix(500), as: UTF8.self))")
        }
        for file in [video, audio] { try FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: file.path) }
        return [(video.lastPathComponent, "video", video, try Data(contentsOf: video), gapSHA256(try Data(contentsOf: video))),
                (audio.lastPathComponent, "audio", audio, try Data(contentsOf: audio), gapSHA256(try Data(contentsOf: audio)))]
    }

    private func gapProbeAndDecode(_ file: URL, kind: String, scratch: URL) async throws -> (duration: Double, tracks: [String]) {
        let ffprobe = resources.appendingPathComponent("Runtime/bin/ffprobe")
        let ffmpeg = resources.appendingPathComponent("Runtime/bin/ffmpeg")
        let probe = try await gapRunTool(ffprobe, [
            "-v", "error", "-protocol_whitelist", "file,pipe", "-show_format", "-show_streams", "-of", "json", file.path
        ], scratch: scratch)
        guard probe.status == 0, let object = try? JSONSerialization.jsonObject(with: probe.stdout) as? [String: Any],
              let format = object["format"] as? [String: Any], let duration = format["duration"] as? String, durationDouble(duration) > 0 else {
            throw HostError.denied("Bundled ffprobe could not inspect \(file.lastPathComponent): \(String(decoding: probe.stderr.prefix(500), as: UTF8.self))")
        }
        let streams = object["streams"] as? [[String: Any]] ?? []
        let tracks = streams.compactMap { $0["codec_type"] as? String }
        let expected = kind == "video" ? Set(["video", "audio"]) : Set(["audio"])
        try gapAssert(Set(tracks) == expected, "C07 bundled ffprobe confirms \(file.lastPathComponent) duration and tracks", "duration=\(duration), tracks=\(tracks.joined(separator: ","))")
        let decoded = try await gapRunTool(ffmpeg, [
            "-v", "error", "-xerror", "-err_detect", "explode", "-protocol_whitelist", "file,pipe",
            "-i", file.path, "-map", "0:v?", "-map", "0:a?", "-f", "null", "-"
        ], scratch: scratch)
        try gapAssert(decoded.status == 0, "C07 bundled ffmpeg fully decodes \(file.lastPathComponent)", "exit=\(decoded.status), stderrBytes=\(decoded.stderr.count)")
        return (durationDouble(duration), tracks)
    }

    private func durationDouble(_ value: String) -> Double { Double(value) ?? 0 }

    private func gapVerifyImportedAV(_ title: String, kind: String, source: URL, sourceHash: String, sourceData: Data, scratch: URL) async throws -> [String: Any] {
        try await gapWaitSnapshot("\(title) full native verification", seconds: 90) { snapshot in
            guard let media = self.gapMedia(title, in: snapshot), let verification = media["verification"] as? [String: Any] else { return false }
            return media["state"] as? String == "verified" && verification["decoded"] as? Bool == true
        }
        guard let session = try gapSession(), let media = gapMedia(title, in: session.snapshot),
              let verification = media["verification"] as? [String: Any],
              let relative = media["relativePath"] as? String else { throw HostError.invalid("Verified AV metadata missing") }
        let stored = session.root.appendingPathComponent(relative).resolvingSymlinksInPath().standardizedFileURL
        try gapRequireInside(stored, owned: session.root)
        let storedData = try Data(contentsOf: stored)
        let duration = media["duration"] as? Double ?? 0
        let tracks = verification["actualTracks"] as? [String] ?? []
        let inspected = try await gapProbeAndDecode(source, kind: kind, scratch: scratch)
        let toolVersions = verification["toolVersions"] as? [String: String] ?? [:]
        let verified = media["state"] as? String == "verified" && verification["decoded"] as? Bool == true &&
            verification["fragmentsComplete"] as? Bool != false && verification["sha256"] as? String == sourceHash &&
            gapSHA256(storedData) == sourceHash && duration > 0 && abs(duration - inspected.duration) < 0.15 &&
            Set(tracks) == Set(inspected.tracks) && !(toolVersions["ffmpeg"] ?? "").isEmpty && !(toolVersions["ffprobe"] ?? "").isEmpty
        try gapAssert(verified, "C07 \(title) verified hash duration and tracks", "sha256=\(sourceHash), duration=\(duration), ffprobeDuration=\(inspected.duration), tracks=\(tracks.joined(separator: ","))")
        try gapAssert(try Data(contentsOf: source) == sourceData,
                            "C07 \(title) source bytes unchanged", "sourceSha256=\(sourceHash)")
        return media
    }

    private func gapSeedCredentiallessModel(_ owned: URL) async throws {
        let store = try PublicModelStore(directory: gapApplicationRoot(owned))
        try store.save([
            "id": "acceptance-no-credential",
            "name": "Acceptance · credential refusal",
            "provider": "openai-compatible",
            "protocol": "openai",
            "baseURL": "https://example.invalid/v1",
            "model": "acceptance-offline",
            "timeoutMs": 60_000,
            "maxOutputTokens": 4_096
        ], setDefault: true)
        try gapAssert(store.defaultID == "acceptance-no-credential", "O02 credential-less public model configuration is available", "No credential stored; example.invalid cannot be reached before the native credential guard")
    }

    private func gapSetWindowContentSize(_ size: NSSize) async throws {
        guard let window = controller.window, let screen = window.screen ?? NSScreen.main else { throw HostError.unavailable("Native acceptance window missing") }
        window.setContentSize(size)
        window.setFrameOrigin(NSPoint(x: screen.visibleFrame.midX - window.frame.width / 2, y: screen.visibleFrame.midY - window.frame.height / 2))
        await pause(350)
        let actual = window.contentView?.bounds.size ?? .zero
        try gapAssert(abs(actual.width - size.width) < 1 && abs(actual.height - size.height) < 1,
                        "O02 native window content size \(Int(size.width))x\(Int(size.height))", "actual=\(actual)")
    }

    private func gapVerifySidebarsAtZoom() async throws {
        let widthScript = "JSON.stringify({left:document.querySelector('.left-sidebar').getBoundingClientRect().width,right:document.querySelector('.right-sidebar').getBoundingClientRect().width})"
        let initial = try JSONSerialization.jsonObject(with: Data((try await evaluate(controller.workspace, widthScript) as? String ?? "{}").utf8)) as! [String: Double]
        try gapAssert((initial["left"] ?? 0) >= 200 && (initial["right"] ?? 0) >= 280, "O02 115% organizer sidebars start usable", "left=\(initial["left"] ?? 0), right=\(initial["right"] ?? 0)")
        try await clickNativeOnlyElement(gapElement("button[aria-label=\"收起左侧栏\"]"))
        try await wait("left sidebar collapses at 115%") { (try? await self.evaluate(self.controller.workspace, "document.querySelector('.left-sidebar')?.classList.contains('collapsed')===true && document.querySelector('.left-sidebar .sidebar-content')?.hidden===true")) as? Bool == true }
        try await clickNativeOnlyElement(gapElement("button[aria-label=\"展开左侧栏\"]"))
        try await wait("left sidebar expands at 115%") { (try? await self.evaluate(self.controller.workspace, "document.querySelector('.left-sidebar')?.classList.contains('collapsed')===false && document.querySelector('.left-sidebar')?.getBoundingClientRect().width>=200")) as? Bool == true }
        try await clickNativeOnlyElement(gapElement("button[aria-label=\"收起右侧栏\"]"))
        try await wait("right sidebar collapses at 115%") { (try? await self.evaluate(self.controller.workspace, "document.querySelector('.right-sidebar')?.classList.contains('collapsed')===true && document.querySelector('.right-sidebar .right-content')?.hidden===true")) as? Bool == true }
        try await clickNativeOnlyElement(gapElement("button[aria-label=\"展开右侧栏\"]"))
        try await wait("right sidebar expands at 115%") { (try? await self.evaluate(self.controller.workspace, "document.querySelector('.right-sidebar')?.classList.contains('collapsed')===false && document.querySelector('.right-sidebar')?.getBoundingClientRect().width>=280")) as? Bool == true }
        record("O02 both sidebars collapse and expand with strict native clicks at 115%", true)
    }

    private func gapClickTheme(_ index: Int, expected: String) async throws {
        let control = controller.glassHeader.themeControl
        guard let root = controller.window?.contentView, control.segmentCount == 2 else { throw HostError.unavailable("Native theme control missing") }
        let fraction = index == 0 ? 0.25 : 0.75
        click(control.convert(NSPoint(x: control.bounds.width * fraction, y: control.bounds.midY), to: root))
        try await wait("native \(expected) theme") {
            guard self.controller.theme == expected else { return false }
            return (try? await self.evaluate(self.controller.workspace, "document.documentElement.dataset.theme==='\(expected)'")) as? Bool == true
        }
    }

    private func gapStartSyntheticBrowserServer(_ directory: URL) async throws -> (process: Process, url: URL) {
        let page = directory.appendingPathComponent("o02-synthetic-quote.html")
        let html = """
        <!doctype html><html><head><meta charset="utf-8"><title>O02 synthetic quote fixture</title><style>body{margin:48px;font:24px sans-serif;background:#f4f1ea;color:#172033}main{max-width:720px}h1{font-size:32px}p{line-height:1.6}</style></head><body><main><article><h1 id="gap-quote">O02 quote geometry at 115 percent</h1><p>This loopback-only page is generated inside the harness-private root. It contains no credential and performs no external request.</p></article></main></body></html>
        """
        try html.write(to: page, atomically: true, encoding: .utf8)
        try FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: page.path)
        let portFile = directory.appendingPathComponent(".o02-http-port-\(UUID().uuidString)")
        try Data().write(to: portFile, options: .atomic)
        defer { try? FileManager.default.removeItem(at: portFile) }
        let node = resources.appendingPathComponent("Runtime/node/bin/node")
        guard FileManager.default.isExecutableFile(atPath: node.path) else { throw HostError.unavailable("Bundled Node is required for the loopback quote fixture") }
        let script = """
        const http=require('http'),fs=require('fs'),path=require('path');const root=process.argv[1];
        http.createServer((req,res)=>{if(req.url!=='/'&&req.url!=='/quote.html'){res.writeHead(404);res.end();return}res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'});res.end(fs.readFileSync(path.join(root,'o02-synthetic-quote.html')))}).listen(0,'127.0.0.1',function(){console.log(this.address().port)});
        """
        let handle = try FileHandle(forWritingTo: portFile)
        let process = Process()
        process.executableURL = node
        process.arguments = ["-e", script, directory.path]
        process.environment = SubprocessEnvironment.utility(overrides: ["HOME": directory.path, "TMPDIR": directory.path])
        process.standardInput = FileHandle.nullDevice
        process.standardOutput = handle
        process.standardError = FileHandle.nullDevice
        try process.run(); handle.closeFile()
        var port = 0
        try await wait("loopback synthetic quote server publishes its port", seconds: 10) {
            port = Int((try? String(contentsOf: portFile, encoding: .utf8))?.trimmingCharacters(in: .whitespacesAndNewlines) ?? "") ?? 0
            return port > 0 && process.isRunning
        }
        return (process, URL(string: "http://127.0.0.1:\(port)/quote.html")!)
    }

    private func gapStopSyntheticBrowserServer(_ process: Process) async {
        guard process.isRunning else { return }
        process.terminate()
        try? await wait("loopback synthetic quote server exits", seconds: 3) { !process.isRunning }
        if process.isRunning { kill(process.processIdentifier, SIGKILL); process.waitUntilExit() }
    }

    private func gapSelectSyntheticQuote(_ marker: String) async throws -> (button: NSButton, text: String) {
        let raw = try await evaluate(controller.browser.webView, "JSON.stringify((()=>{const node=document.getElementById('gap-quote').firstChild,r=document.createRange();r.setStart(node,0);r.setEnd(node,4);const rect=r.getBoundingClientRect();return {x:rect.x,y:rect.y,width:rect.width,height:rect.height}})())") as? String ?? "{}"
        let rect = try JSONSerialization.jsonObject(with: Data(raw.utf8)) as! [String: Double]
        let frame = controller.browser.webView.frame, zoom = controller.browser.webView.pageZoom
        let start = NSPoint(x: frame.minX + rect["x"]! * zoom + 2, y: frame.minY + rect["y"]! * zoom + rect["height"]! * zoom / 2)
        let end = NSPoint(x: frame.minX + (rect["x"]! + rect["width"]!) * zoom - 2, y: start.y)
        mouse(.leftMouseDown, at: start)
        for step in 1...8 { mouse(.leftMouseDragged, at: NSPoint(x: start.x + (end.x - start.x) * Double(step) / 8, y: start.y)); await pause(25) }
        mouse(.leftMouseUp, at: end); mouse(.mouseMoved, at: start)
        try await wait("native browser selection and quote-floating button at 115%", seconds: 10) {
            guard let selection = self.controller.browser.selection, let text = selection["text"] as? String, text.contains(marker) else { return false }
            return self.controller.window?.contentView?.subviews.compactMap { $0 as? NSButton }.contains { !$0.isHidden && $0.title.contains("引用选定") } == true
        }
        guard let selection = controller.browser.selection, let text = selection["text"] as? String,
              let selectedRect = (selection["rects"] as? [[String: Double]])?.last,
              let button = controller.window?.contentView?.subviews.compactMap({ $0 as? NSButton }).first(where: { !$0.isHidden && $0.title.contains("引用选定") }) else {
            throw HostError.unavailable("Synthetic browser selection payload is incomplete")
        }
        let expectedX = min(max(frame.minX + 8, frame.minX + (selectedRect["x"] ?? 0) * zoom), frame.maxX - 164)
        let expectedY = min(frame.maxY - 38, max(frame.minY + 4, frame.minY + ((selectedRect["y"] ?? 0) + (selectedRect["height"] ?? 0)) * zoom + 8))
        try gapAssert(abs(button.frame.minX - expectedX) < 2 && abs(button.frame.minY - expectedY) < 2,
                        "O02 quote-floating button follows 115% native selection", "expected=(\(expectedX),\(expectedY)), actual=\(button.frame.origin)")
        return (button, text)
    }

    private func gapInstallTaskStartTap() async throws {
        _ = try await evaluate(controller.workspace, """
        (()=>{
         if(window.__gapTaskStartOriginal||window.__gapTaskStartTransportOriginal)throw Error('Task tap already installed');
         window.__gapTaskStarts=[];window.__gapRequestMetadataOnly=true;
         const summarize=(method,params)=>{
          if(method!=='tasks.start')return null;const input=params?.input??{},snapshot=input.snapshot;
          return {method,kind:params?.kind??null,capturedAt:new Date().toISOString(),paramKeys:Object.keys(params??{}).sort(),inputKeys:Object.keys(input).sort(),
           snapshot:snapshot?{id:snapshot.id??null,title:snapshot.title??null,version:snapshot.version??null,mediaCount:snapshot.media?.length??0,sourceCount:snapshot.sources?.length??0,
            media:(snapshot.media??[]).map(m=>({id:m.id,title:m.title,kind:m.kind,relativePath:m.relativePath??null})),
            sources:(snapshot.sources??[]).map(s=>({id:s.id,title:s.title,relativePath:s.relativePath??null}))}:null};
         };
         const bridge=window.maviso,originalRequest=bridge.request;
         const wrapped=function(method,params){const metadata=summarize(method,params);if(metadata)window.__gapTaskStarts.push(metadata);return originalRequest.call(this,method,params)};
         try{bridge.request=wrapped}catch{}
         if(bridge.request===wrapped){window.__gapTaskStartOriginal=originalRequest;window.__gapRequestTapMode='direct';window.__gapRestoreTaskStartTap=()=>{bridge.request=originalRequest};return}
         const handler=window.webkit.messageHandlers.mavisoHost,original=handler.postMessage;
         handler.postMessage=function(message){const metadata=summarize(message?.method,message?.params);if(metadata)window.__gapTaskStarts.push(metadata);return original.call(this,message)};
         window.__gapTaskStartTransportOriginal=original;window.__gapRequestTapMode='transport';window.__gapRestoreTaskStartTap=()=>{handler.postMessage=original};
        })()
        """)
    }

    private func gapRestoreTaskStartTap() async throws {
        _ = try? await evaluate(controller.workspace, "window.__gapRestoreTaskStartTap?.();delete window.__gapRestoreTaskStartTap;delete window.__gapTaskStartOriginal;delete window.__gapTaskStartTransportOriginal;void 0")
    }

    private func gapCapturedTaskStarts() async throws -> [[String: Any]] {
        let raw = try await evaluate(controller.workspace, "JSON.stringify(window.__gapTaskStarts??[])") as? String ?? "[]"
        return try JSONSerialization.jsonObject(with: Data(raw.utf8)) as? [[String: Any]] ?? []
    }

    private func gapCollectPublicMedium(_ captureURL:String,expectedState:String)async throws->(title:String,media:[String:Any]){
        let resourceCard="Array.from(document.querySelectorAll('.browser-reader .resource-card')).find(card=>card.querySelector('.resource-address')?.textContent.trim()===\(gapQuote(captureURL)))"
        try await clickNativeOnlyElement("Array.from(document.querySelectorAll('.right-panel:not([hidden]) button')).find(e=>e.textContent.trim()==='页面媒体')")
        try await wait("public webpage media list contains \(captureURL)"){(try? await self.evaluate(self.controller.workspace,"!!(\(resourceCard))")) as? Bool==true}
        try await clickNativeOnlyElement("\(resourceCard).querySelector('button')")
        try await gapWaitSnapshot("public webpage media collected in library"){
            (($0["media"] as? [[String:Any]]) ?? []).contains{$0["captureURL"] as? String==captureURL}
        }
        let collected=(try gapSnapshot())["media"] as? [[String:Any]] ?? []
        let record=collected.first(where:{$0["captureURL"] as? String==captureURL})
        let title=record?["title"] as? String ?? ""
        let libraryCard="Array.from(document.querySelectorAll('.library-card')).filter(card=>card.querySelector('h3')?.textContent.trim()===\(gapQuote(title))).at(-1)"
        let captureAction=["failed","cancelled"].contains(record?["state"] as? String ?? "") ? "重新获取":"获取文件"
        try await clickNativeOnlyElement("Array.from(\(libraryCard).querySelectorAll('button')).find(button=>button.textContent.trim()==='\(captureAction)')")
        try await gapWaitSnapshot("public media capture reaches \(expectedState)",seconds:120){
            guard let media=(($0["media"] as? [[String:Any]]) ?? []).first(where:{$0["captureURL"] as? String==captureURL}) else{return false}
            return media["state"] as? String==expectedState
        }
        guard let media=((try gapSnapshot())["media"] as? [[String:Any]])?.first(where:{$0["captureURL"] as? String==captureURL}) else{throw HostError.unavailable("Collected public media checkpoint missing")}
        return(title,media)
    }

    func performPublicMediaPreflight()async throws{
        try await newDocumentForAcceptance("new document for public media acceptance")
        try await clickNativeOnlyElement("document.querySelector('[aria-label=\"新增工作页\"]')")
        try await wait("public media browser tab menu"){(try? await self.elementVisible(".add-tab-wrap .popover-menu"))==true}
        try await clickNativeOnlyElement("Array.from(document.querySelectorAll('.add-tab-wrap .popover-menu button')).find(e=>e.textContent.includes('新网页'))")
        let inputDirectory=output.appendingPathComponent("public-media-input",isDirectory:true)
        try FileManager.default.createDirectory(at:inputDirectory,withIntermediateDirectories:true)
        let pageURL="https://www.w3.org/Icons/valid-xhtml10-blue.png",captureURL=pageURL
        try await address(pageURL,nativeOnly:true)
        try await wait("real W3 public image renders",seconds:45){
            guard let url=self.controller.browser.webView.url,url.host=="www.w3.org",!self.controller.browser.webView.isLoading else{return false}
            return (try? await self.evaluate(self.controller.browser.webView,"document.readyState==='complete'")) as? Bool==true
        }
        let (title,media)=try await gapCollectPublicMedium(captureURL,expectedState:"verified")
        let source=inputDirectory.appendingPathComponent("w3-source.png")
        let download=try await gapRunTool(URL(fileURLWithPath:"/usr/bin/curl"),["--fail","--silent","--show-error","--location",captureURL,"--output",source.path],scratch:inputDirectory)
        try gapAssert(download.status==0,"C07 independent public source download succeeds","HTTP body fetched directly from W3")
        let sourceData=try Data(contentsOf:source),sourceHash=gapSHA256(sourceData)
        guard let relative=media["relativePath"] as? String,let verification=media["verification"] as? [String:Any],let storedHash=verification["sha256"] as? String,let session=try gapSession() else{throw HostError.invalid("Public image verification metadata missing")}
        let stored=session.root.appendingPathComponent(relative)
        try gapRequireInside(stored,owned:try gapOwnedRoot())
        let storedData=try Data(contentsOf:stored)
        try gapAssert(storedHash==sourceHash && storedData==sourceData && verification["decoded"] as? Bool==true,"C07 real public image stored bytes equal independent source bytes","sha256=\(sourceHash), bytes=\(sourceData.count)")
        try gapAssert(media["url"] as? String==pageURL && media["captureURL"] as? String==captureURL,"C07 public image retains page and direct media provenance","page=\(pageURL)")
        try gapAssert(NSBitmapImageRep(data:storedData)?.pixelsWide==88,"C07 public image decodes natively at source dimensions","88x31 PNG")
        try await gapClickCardButton(title,"预览")
        try await wait("public image preview decodes in App"){(try? await self.evaluate(self.controller.workspace,"(()=>{const image=document.querySelector('.library-media-preview img');return !!image&&image.complete&&image.naturalWidth===88})()")) as? Bool==true}
        try await gapClickCardButton(title,"插入本节")
        try await gapWaitSnapshot("public image adopted in organizer"){self.gapMediaUseCount(media["id"] as? String ?? "",in:$0)==1}
        let markdownName="public-media-\(UUID().uuidString.prefix(8)).md"
        let markdownURL=try await gapSaveAs("md",markdownName,directory:inputDirectory)
        let markdown=try String(contentsOf:markdownURL,encoding:.utf8)
        let exported=inputDirectory.appendingPathComponent(relative)
        try gapAssert(markdown.contains(relative) && gapSHA256(try Data(contentsOf:exported))==sourceHash,"C07 public image remains portable in real Markdown export","relative=\(relative)")
        try await capture("acceptance-public-media-success")

        let missingURL="https://www.dofactory.com/img/html/parllliment.jpg"
        let failurePage="https://httpbun.com/base64/PCFkb2N0eXBlIGh0bWw+PGh0bWw+PGJvZHk+PGgxPk1hdmlzbyBwdWJsaWMgbWlzc2luZyBpbWFnZSBmaXh0dXJlPC9oMT48aW1nIHNyYz0iaHR0cHM6Ly93d3cuZG9mYWN0b3J5LmNvbS9pbWcvaHRtbC9wYXJsbGxpbWVudC5qcGciIGFsdD0iaW50ZW50aW9uYWxseSBtaXNzaW5nIj48L2JvZHk+PC9odG1sPg=="
        try await address(failurePage,nativeOnly:true)
        try await wait("real public failure fixture renders",seconds:45){
            guard let url=self.controller.browser.webView.url,url.host=="httpbun.com",!self.controller.browser.webView.isLoading else{return false}
            return (try? await self.evaluate(self.controller.browser.webView,"document.body.textContent.includes('Maviso public missing image fixture')")) as? Bool==true
        }
        let fixtureDOM=try await evaluate(controller.browser.webView,"JSON.stringify(Array.from(document.querySelectorAll('video,audio,img')).map(node=>({tag:node.localName,currentSrc:node.currentSrc,src:node.src})))") as? String ?? ""
        record("C07 public failure fixture exposes its missing-media element",fixtureDOM.contains(missingURL),"public HTML page with a verified 404 image")
        let fixtureCandidates=try await controller.browser.pageMedia()
        record("C07 native page-media discovery retains the missing-media URL",fixtureCandidates.contains{$0["url"]==missingURL},"candidates=\(fixtureCandidates.count)")
        let (_,failed)=try await gapCollectPublicMedium(missingURL,expectedState:"failed")
        try gapAssert(failed["url"] as? String==failurePage && failed["captureURL"] as? String==missingURL && failed["relativePath"]==nil,"C07 failed public acquisition retains online source and offers retry","state=failed; page and direct media URLs retained")
        try gapAssert((failed["error"] as? String ?? "").contains("在线来源"),"C07 failed public acquisition explains retained source",failed["error"] as? String ?? "")
        try await capture("acceptance-public-media-failure")
    }

    private func gapWriteGateResult(checkStart: Int, notes: [String], actions: [String], failure: String?, startedAt: Date) throws {
        let gateChecks = Array(checks.dropFirst(checkStart))
        let status = failure == nil && gateChecks.allSatisfy(\.passed) ? "passed" : "failed"
        var result: [String: Any] = [
            "status": status,
            "scope": ["C06", "C07", "C08", "G01", "O02"],
            "checks": gateChecks.map { "\($0.passed ? "PASS" : "FAIL") \($0.name)\($0.detail.isEmpty ? "" : " — \($0.detail)")" },
            "note": notes,
            "actions": actions,
            "screenshots": screenshots,
            "startedAt": ISO8601DateFormatter().string(from: startedAt),
            "finishedAt": ISO8601DateFormatter().string(from: Date())
        ]
        if let failure { result["failure"] = failure }
        let data = try JSONSerialization.data(withJSONObject: result, options: [.prettyPrinted, .sortedKeys])
        try data.write(to: output.appendingPathComponent("acceptance-gaps-preflight.json"), options: .atomic)
    }

    func performAcceptanceGapsPreflight() async throws {
        let startedAt = Date(), checkStart = checks.count
        var notes: [String] = [], actions: [String] = [], failure: String?
        var quoteServerProcess: Process?
        defer { try? gapWriteGateResult(checkStart: checkStart, notes: notes, actions: actions, failure: failure, startedAt: startedAt) }
        defer { if quoteServerProcess?.isRunning == true { quoteServerProcess?.terminate() } }
        do {
            mark("acceptance gaps C06/C07/C08/G01/O02")
            let owned = try gapOwnedRoot()
            try FileManager.default.createDirectory(at: output, withIntermediateDirectories: true)
            let runID = UUID().uuidString.prefix(8)
            let inputDirectory = owned.appendingPathComponent("acceptance-gaps-input-\(runID)", isDirectory: true)
            let exportDirectory = owned.appendingPathComponent("acceptance-gaps-export-\(runID)", isDirectory: true)
            try gapCreateOwnedDirectory(inputDirectory, owned: owned)
            try gapCreateOwnedDirectory(exportDirectory, owned: owned)
            try gapRequireInside(exportDirectory, owned: owned)
            actions.append("owned=\(owned.path); every generated fixture, Save grant, moved bundle, and reopened resource stays under the harness-private application root")
            notes.append("WorkspaceWindowController does not expose privateRoot; owned uses IntegrationVerifier.privateRoot, the exact applicationRoot used for both original and recreated native hosts.")
            notes.append("window.maviso is frozen and non-configurable in HostBridge.js; the passive request tap observes its messageHandlers.mavisoHost.postMessage transport when direct wrapping is impossible. It retains only method/kind/key lists and synthetic asset/source identifiers, never request bodies, credentials, or responses.")

            try await newDocumentForAcceptance("C06 new native document")
            actions.append("newDocumentForAcceptance used native New first; any semantic-button fallback is marked by the existing helper")
            let colors: [NSColor] = [.systemBlue, .systemOrange, .systemGreen]
            var pngs: [(title: String, url: URL, data: Data, hash: String)] = []
            for (index, color) in colors.enumerated() {
                let marker = "C06-\(runID)-\(index + 1)"
                let title = "\(marker).png"
                let file = inputDirectory.appendingPathComponent(title)
                let data = try gapCreateMarkedPNG(file, marker: marker, color: color)
                pngs.append((title, file, data, gapSHA256(data)))
            }
            try gapAssert(Set(pngs.map(\.hash)).count == 3, "C06 three NSBitmapImageRep PNGs have unique marked bytes", pngs.map(\.hash).joined(separator: ","))
            for png in pngs {
                try await gapImportMedia(png.url)
                try await gapWaitSnapshot("C06 native import \(png.title)") { snapshot in
                    guard let media = self.gapMedia(png.title, in: snapshot), let verification = media["verification"] as? [String: Any] else { return false }
                    return media["state"] as? String == "verified" && verification["decoded"] as? Bool == true && verification["sha256"] as? String == png.hash
                }
            }
            actions.append("C06 imported each generated PNG through the actual NSOpenPanel and used strict trusted clicks for media actions")

            let favorite = pngs[0], adopted = pngs[1], disposable = pngs[2]
            let favoriteStatus = try await evaluate(controller.workspace, "\(gapCardExpression(favorite.title))?.querySelector('small')?.textContent.trim()") as? String ?? ""
            try gapAssert(favoriteStatus == "已收藏 · 未编入", "C06 collected PNG remains unused", favoriteStatus)
            try await clickNativeOnlyElement(gapElement(".outline button"))
            try await gapClickCardButton(adopted.title, "插入本节")
            try await gapWaitSnapshot("C06 first adoption") { self.gapMediaUseCount(self.gapMedia(adopted.title, in: $0)?["id"] as? String ?? "", in: $0) == 1 }
            try await gapClickCardButton(adopted.title, "插入本节")
            try await wait("C06 duplicate adoption refusal") {
                (try? await self.evaluate(self.controller.workspace, "document.querySelector('.notice')?.textContent.includes('本节已采用该资料。')")) as? Bool == true
            }
            try await gapWaitSnapshot("C06 duplicate adoption does not add a second block") { self.gapMediaUseCount(self.gapMedia(adopted.title, in: $0)?["id"] as? String ?? "", in: $0) == 1 }
            record("C06 duplicate adoption in one section is refused", true, "本节已采用该资料。")

            try await clickNativeOnlyElement(gapElement(".add-section"))
            try await gapTypeInto(gapElement("input[aria-label=\"章节 2 标题\"]"), "C06 跨章节")
            try await clickNativeOnlyElement(gapElement(".document-title"))
            try await gapWaitSnapshot("C06 second section title commits on native blur") { snapshot in
                (snapshot["sections"] as? [[String: Any]] ?? []).contains { $0["title"] as? String == "C06 跨章节" }
            }
            try await clickNativeOnlyElement("Array.from(document.querySelectorAll('.outline button')).find(button=>button.textContent.includes('C06 跨章节'))")
            try await gapClickCardButton(adopted.title, "插入本节")
            try await gapWaitSnapshot("C06 cross-section adoption") { self.gapMediaUseCount(self.gapMedia(adopted.title, in: $0)?["id"] as? String ?? "", in: $0) == 2 }
            let beforeReplacement = try gapSnapshot()
            let adoptedID = gapMedia(adopted.title, in: beforeReplacement)?["id"] as? String ?? ""
            let favoriteID = gapMedia(favorite.title, in: beforeReplacement)?["id"] as? String ?? ""
            let replaceSections = beforeReplacement["sections"] as? [[String: Any]] ?? []
            let replaceBlock = replaceSections.dropFirst().flatMap { $0["blocks"] as? [[String: Any]] ?? [] }.first { $0["mediaId"] as? String == adoptedID }
            guard let replaceBlockID = replaceBlock?["id"] as? String, !adoptedID.isEmpty, !favoriteID.isEmpty else { throw HostError.invalid("C06 media replacement block missing") }
            try await editorNativeSelect("document.querySelector('#block-\(replaceBlockID) select[aria-label=\"替换此处媒体\"]')",offset:-1)
            try await gapWaitSnapshot("C06 native media replacement") { snapshot in
                guard let favorite = self.gapMedia(favorite.title, in: snapshot), let favoriteMediaID = favorite["id"] as? String else { return false }
                let sourceID = (snapshot["sources"] as? [[String: Any]] ?? []).first { $0["relativePath"] as? String == favorite["relativePath"] as? String }?["id"] as? String
                let block = (snapshot["sections"] as? [[String: Any]] ?? []).dropFirst().flatMap { $0["blocks"] as? [[String: Any]] ?? [] }.first { $0["id"] as? String == replaceBlockID }
                return self.gapMediaUseCount(favoriteMediaID, in: snapshot) == 1 && self.gapMediaUseCount(adoptedID, in: snapshot) == 1 && block?["mediaId"] as? String == favoriteMediaID && block?["sourceId"] as? String == sourceID
            }
            record("C02 native media replacement preserves the new source association", true, "\(adopted.title) → \(favorite.title)")
            try await editorNativeSelect("document.querySelector('#block-\(replaceBlockID) select[aria-label=\"替换此处媒体\"]')",offset:1)
            try await gapWaitSnapshot("C06 native media replacement restored") { self.gapMediaUseCount(adoptedID, in: $0) == 2 && self.gapMediaUseCount(favoriteID, in: $0) == 0 }
            try await clickNativeOnlyElement("document.querySelector('#block-\(replaceBlockID) .document-image')")
            let imageSelectionDisablesTextFormatting = try await evaluate(controller.workspace, "Array.from(document.querySelectorAll('.format-toolbar button')).every(button=>button.disabled)") as? Bool ?? false
            record("C03 image selection disables inapplicable text-format actions", imageSelectionDisablesTextFormatting)
            try await clickNativeOnlyElement("document.querySelector('#block-\(replaceBlockID) .editable')")
            let adoptedDeleteDisabled = try await evaluate(controller.workspace, "\(gapCardButtonExpression(adopted.title, "移除收藏"))?.disabled===true") as? Bool ?? false
            try gapAssert(adoptedDeleteDisabled, "C06 deletion is blocked while adopted media is used", "Two body references remain")

            try await gapClickCardButton(disposable.title, "插入本节")
            try await gapWaitSnapshot("C06 disposable image is used") { self.gapMediaUseCount(self.gapMedia(disposable.title, in: $0)?["id"] as? String ?? "", in: $0) == 1 }
            try await clickNativeOnlyElement(gapElement("button[aria-label=\"关闭提示\"]"))
            try await wait("C06 adoption notice dismissed before media block removal") {
                (try? await self.evaluate(self.controller.workspace, "!document.querySelector('.notice')")) as? Bool == true
            }
            let disposablePath = try gapSnapshot()["media"] as? [[String: Any]]
            guard let disposableRelative = disposablePath?.first(where: { $0["title"] as? String == disposable.title })?["relativePath"] as? String else { throw HostError.invalid("Disposable PNG path missing") }
            try await gapRemoveMediaBlock(disposableRelative)
            try await gapWaitSnapshot("C06 body reference removed before delete") { self.gapMedia(disposable.title, in: $0) != nil && self.gapMediaUseCount(self.gapMedia(disposable.title, in: $0)?["id"] as? String ?? "", in: $0) == 0 }
            try await gapClickCardButton(disposable.title, "移除收藏")
            try await gapWaitSnapshot("C06 unused favorite can be deleted") { self.gapMedia(disposable.title, in: $0) == nil }
            record("C06 deletion is allowed after all body references are removed", true, disposable.title)
            try await gapWaitSnapshot("C06 retained favorite and adopted items") { snapshot in
                guard let favoriteMedia = self.gapMedia(favorite.title, in: snapshot), let adoptedMedia = self.gapMedia(adopted.title, in: snapshot) else { return false }
                return self.gapMediaUseCount(favoriteMedia["id"] as? String ?? "", in: snapshot) == 0 && self.gapMediaUseCount(adoptedMedia["id"] as? String ?? "", in: snapshot) == 2 && self.gapMedia(disposable.title, in: snapshot) == nil
            }
            try gapAssert(pngs.allSatisfy { try Data(contentsOf: $0.url) == $0.data }, "C06 imported source PNG bytes are unchanged", "All three originals match their generated SHA-256")
            try await capture("acceptance-gaps-c06")

            mark("acceptance gaps C07 bundled-ffmpeg synthetic AV fixtures")
            let avFixtures = try await gapCreateSyntheticAV(inputDirectory, runID: String(runID))
            try gapAssert(avFixtures.count == 2 && Set(avFixtures.map(\.kind)) == Set(["video", "audio"]),
                            "C07 synthetic video and audio fixtures exist under owned", avFixtures.map { "\($0.kind):\($0.title)" }.joined(separator: ","))
            var avRecords: [(title: String, kind: String, source: URL, staged: URL, data: Data, hash: String, media: [String: Any])] = []
            for fixture in avFixtures {
                try gapRequireInside(fixture.url, owned: owned)
                actions.append("C07 bundled ffmpeg synthesized \(fixture.title) only inside \(inputDirectory.path)")
                try await gapImportMedia(fixture.url)
                let media = try await gapVerifyImportedAV(fixture.title, kind: fixture.kind, source: fixture.url, sourceHash: fixture.hash, sourceData: fixture.data, scratch: inputDirectory)
                try gapAssert(try Data(contentsOf: fixture.url) == fixture.data, "C07 \(fixture.kind) generated source bytes unchanged", fixture.hash)
                try await gapVerifyNativePlayback(fixture.title, fixture.kind)
                avRecords.append((fixture.title, fixture.kind, fixture.url, fixture.url, fixture.data, fixture.hash, media))
            }
            if let video = avRecords.first(where: { $0.kind == "video" }) {
                let duration = video.media["duration"] as? Double ?? 0
                try gapAssert(duration > 0.25, "C07 video duration permits 0.10–0.25 trim", "duration=\(duration)")
                try await clickNativeOnlyElement("\(gapCardExpression(video.title))?.querySelector('.video-range summary')")
                try await gapTypeInto("\(gapCardExpression(video.title))?.querySelector('.video-range input[name=\"start\"]')", "0.10")
                try await gapTypeInto("\(gapCardExpression(video.title))?.querySelector('.video-range input[name=\"end\"]')", "0.25")
                try await gapClickCardButton(video.title, "保存区间")
                try await gapWaitSnapshot("C07 native trim inputs saved") { snapshot in
                    guard let range = self.gapMedia(video.title, in: snapshot)?["videoRange"] as? [String: Any] else { return false }
                    return abs((range["start"] as? Double ?? -1) - 0.10) < 0.0001 && abs((range["end"] as? Double ?? -1) - 0.25) < 0.0001
                }
                record("C07 native trim start/end persisted in document", true, "0.10–0.25 seconds")
            }
            try await capture("acceptance-gaps-c07")

            mark("acceptance gaps C08 TXT cancel and Markdown relocation")
            let txtName = "acceptance-gaps-\(runID).txt"
            let txtURL = exportDirectory.appendingPathComponent(txtName)
            let txtPanel = try await gapBeginSave("txt", txtName)
            try await gapConfirmSave(txtPanel, filename: txtName, directory: exportDirectory)
            try await wait("TXT save reaches native text-loss confirmation") {
                (try? await self.evaluate(self.controller.workspace, "!!document.querySelector('[aria-labelledby=\"text-loss-title\"]')")) as? Bool == true
            }
            let noTXT = !FileManager.default.fileExists(atPath: txtURL.path)
            let stillDirty = try await evaluate(controller.workspace, "!!document.querySelector('.save-state.dirty')") as? Bool ?? false
            try gapAssert(noTXT && stillDirty, "C08 TXT confirmation creates no TXT and keeps draft dirty", "exists=\(!noTXT), dirty=\(stillDirty)")
            try await clickNativeOnlyElement("Array.from(document.querySelectorAll('[aria-labelledby=\"text-loss-title\"] button')).find(button=>button.textContent.trim()==='取消')")
            try await wait("native TXT cancellation closes confirmation") {
                (try? await self.evaluate(self.controller.workspace, "!document.querySelector('[aria-labelledby=\"text-loss-title\"]')")) as? Bool == true
            }
            try await gapWaitDirty("C08 TXT cancellation remains dirty")
            actions.append("C08 confirmed the real TXT save panel, then cancelled the React loss warning with a strict trusted click; no TXT was written")

            let marker = "C08-UNIQUE-\(runID)"
            try await gapAddMarkerParagraph(marker)
            let snapshotBeforeMove = try gapSnapshot()
            let markdownName = "acceptance-gaps-\(runID).md"
            let markdownURL = try await gapSaveAs("md", markdownName, directory: exportDirectory)
            let markdownData = try Data(contentsOf: markdownURL), markdownHash = gapSHA256(markdownData)
            let markdown = String(decoding: markdownData, as: UTF8.self)
            let retainedTitles = [favorite.title, adopted.title] + avRecords.map(\.title)
            let retainedMedia = retainedTitles.compactMap { gapMedia($0, in: snapshotBeforeMove) }
            var relativeAssetCount = 0
            for media in retainedMedia {
                guard let relative = media["relativePath"] as? String,
                      let verification = media["verification"] as? [String: Any],
                      let expectedHash = verification["sha256"] as? String else { throw HostError.invalid("Retained media hash metadata missing") }
                let exported = exportDirectory.appendingPathComponent(relative).resolvingSymlinksInPath().standardizedFileURL
                try gapRequireInside(exported, owned: exportDirectory)
                let exists = FileManager.default.fileExists(atPath: exported.path)
                let hash = exists ? gapSHA256(try Data(contentsOf: exported)) : "missing"
                try gapAssert(exists && hash == expectedHash && markdown.contains(relative), "C08 Markdown keeps relative media asset \(relative)", "sha256=\(hash)")
                relativeAssetCount += 1
            }
            try gapAssert(markdown.contains(marker) && !markdown.contains(owned.path) && !markdown.contains("maviso-file:") && !markdown.contains("file://"),
                                "C08 Markdown contains unique native marker and only relative resources", "marker=\(marker), assets=\(relativeAssetCount), sha256=\(markdownHash)")
            try gapAssert(pngs.allSatisfy { try Data(contentsOf: $0.url) == $0.data } && avRecords.allSatisfy { try Data(contentsOf: $0.source) == $0.data },
                                "C08 original PNG and AV source bytes unchanged after save", "No source was rewritten")
            try await capture("acceptance-gaps-c08-markdown")

            let movedDirectory = owned.appendingPathComponent("acceptance-gaps-moved-\(runID)", isDirectory: true)
            try FileManager.default.moveItem(at: exportDirectory, to: movedDirectory)
            let movedMarkdown = movedDirectory.appendingPathComponent(markdownName)
            try gapRequireInside(movedMarkdown, owned: owned)
            try gapAssert(!FileManager.default.fileExists(atPath: exportDirectory.path) && gapSHA256(try Data(contentsOf: movedMarkdown)) == markdownHash,
                                "C08 complete output bundle moved inside owned without byte changes", "moved=\(movedDirectory.path), sha256=\(markdownHash)")
            try await gapSeedCredentiallessModel(owned)
            actions.append("O02 seeded only a public credential-less model configuration in the private test application root; no API key, provider request, or model response was fabricated")

            guard let staleController = controller else {
                throw HostError.unavailable("Missing native controller")
            }
            staleController.shutdown()
            _ = await staleController.stopForIsolatedTermination()
            staleController.close()
            let service = try NativeHostServices(applicationRoot: gapApplicationRoot(owned), resourceRoot: resources, credentialStore: sessionCredentialStore, credentialStorageDescription: "本次测试进程内存（不写入钥匙串或磁盘凭据）", credentialSaveAction: "保存到测试内存")
            controller = WorkspaceWindowController(workspaceRoot: resources.appendingPathComponent("Workspace"), hostServices: service)
            controller.present()
            controller.window?.acceptsMouseMovedEvents = true
            NSApp.activate(ignoringOtherApps: true)
            try await wait("restarted native workspace with same private root") { self.controller.ready }
            try gapAssert(try gapOwnedRoot() == owned && staleController.window?.isVisible != true && controller.window?.isVisible == true,
                                "C08 native host and window recreated with the same private root", "oldWindowRetained=\(staleController.window != nil)")
            withExtendedLifetime(staleController) { _ = staleController.window }

            try await gapOpenDocument(movedMarkdown)
            var authorizedResources = false
            try await wait("moved Markdown open or native resource authorization", seconds: 90) {
                if self.activeNativePanel() is NSOpenPanel {
                    do {
                        try self.gapRequireInside(movedDirectory, owned: owned)
                        try await self.gapSelectFileInNativePanel(movedDirectory)
                        authorizedResources = true
                        actions.append("C08 second native resource-authorization panel granted only \(movedDirectory.path) inside owned")
                        return true
                    } catch {
                        return false
                    }
                }
                return (try? await self.evaluate(self.controller.workspace, "!!document.querySelector('[data-testid=\"document-editor\"]')")) as? Bool == true
            }
            if !authorizedResources { notes.append("C08 reopened Markdown did not require a second resource-authorization panel.") }
            try await wait("moved Markdown reopened with content and media", seconds: 90) {
                guard let text = try? await self.evaluate(self.controller.workspace, "document.querySelector('[data-testid=\"document-editor\"]')?.textContent??''") as? String else { return false }
                return text.contains(marker) && !(self.controller.window?.attachedSheet != nil)
            }
            let reopenSuffix = " C08-REOPEN-\(runID)"
            try await clickNativeOnlyElement("Array.from(document.querySelectorAll('.doc-section.current .editable[aria-label=\"编辑内容\"]')).at(-1)")
            type(reopenSuffix)
            try await gapWaitSnapshot("C08 reopened native edit creates relationship checkpoint", seconds: 90) { $0["sections"] != nil }
            try await gapWaitSnapshot("C08 reopened marker remains after native edit") { snapshot in
                let html = (snapshot["sections"] as? [[String: Any]] ?? []).flatMap { $0["blocks"] as? [[String: Any]] ?? [] }.compactMap { $0["html"] as? String }.joined(separator: "\n")
                return html.contains(marker) && html.contains(reopenSuffix)
            }
            guard let reopenedSession = try gapSession() else { throw HostError.invalid("Reopened Markdown checkpoint missing") }
            try gapAssert(reopenedSession.record["sha256"] as? String == markdownHash && reopenedSession.record["target"] as? String == movedMarkdown.path,
                                "C08 reopened source hash and moved target are preserved", "sha256=\(markdownHash), target=\(movedMarkdown.path)")
            try await gapWaitSnapshot("C08 moved Markdown relationship checkpoint", seconds: 90) { snapshot in
                guard let favoriteMedia = self.gapMedia(favorite.title, in: snapshot), let adoptedMedia = self.gapMedia(adopted.title, in: snapshot) else { return false }
                let adoptedID = adoptedMedia["id"] as? String ?? ""
                let blocks = (snapshot["sections"] as? [[String: Any]] ?? []).flatMap { $0["blocks"] as? [[String: Any]] ?? [] }
                let adoptedBlocks = blocks.filter { $0["mediaId"] as? String == adoptedID }
                let sources = snapshot["sources"] as? [[String: Any]] ?? []
                let relationships = adoptedBlocks.count == 2 && adoptedBlocks.allSatisfy { block in
                    guard let sourceID = block["sourceId"] as? String, let source = sources.first(where: { $0["id"] as? String == sourceID }) else { return false }
                    return source["relativePath"] as? String == adoptedMedia["relativePath"] as? String
                }
                return self.gapMediaUseCount(favoriteMedia["id"] as? String ?? "", in: snapshot) == 0 && self.gapMedia(disposable.title, in: snapshot) == nil && relationships
            }
            record("C06/C08 save/reopen preserves collected, adopted, cross-section and deleted relationships", true, "IDs regenerated; titles, relative paths, source links and use counts preserved")
            for recordAV in avRecords {
                guard let media = gapMedia(recordAV.title, in: try gapSnapshot()) else { throw HostError.invalid("Reopened AV missing: \(recordAV.title)") }
                try gapAssert(media["state"] as? String == "verified" && (media["verification"] as? [String: Any])?["sha256"] as? String == recordAV.hash,
                                    "C08 reopened \(recordAV.kind) hash and verification preserved", recordAV.title)
                try await gapVerifyNativePlayback(recordAV.title, recordAV.kind)
                if recordAV.kind == "video" {
                    guard let range = media["videoRange"] as? [String: Any] else { throw HostError.invalid("Reopened trim missing") }
                    try gapAssert(abs((range["start"] as? Double ?? -1) - 0.10) < 0.0001 && abs((range["end"] as? Double ?? -1) - 0.25) < 0.0001,
                                        "C08 video trim persists after save and reopen", "0.10–0.25 seconds")
                }
            }
            record("C07 Markdown save/reopen re-verifies real video/audio playback and trim persistence", avRecords.count == 2,
                   "Both generated AV assets played after the moved Markdown reopened following same-process native host/window recreation; this is not a cold process restart. Video range remained 0.10–0.25")
            try gapAssert(gapSHA256(try Data(contentsOf: movedMarkdown)) == markdownHash && pngs.allSatisfy { try Data(contentsOf: $0.url) == $0.data } && avRecords.allSatisfy { try Data(contentsOf: $0.source) == $0.data },
                                "C08 moved Markdown source hash and all original bytes remain unchanged", markdownHash)
            try await capture("acceptance-gaps-c08-reopened")
            let coldBundle = output.appendingPathComponent("c08-cold-bundle-\(runID)", isDirectory: true)
            guard !FileManager.default.fileExists(atPath: coldBundle.path) else { throw HostError.denied("Cold reopen evidence bundle already exists") }
            try FileManager.default.copyItem(at: movedDirectory, to: coldBundle)
            let coldManifest: [String: Any] = ["bundle": coldBundle.path, "markdown": coldBundle.appendingPathComponent(markdownName).path, "sha256": markdownHash, "marker": marker, "reopenSuffix": reopenSuffix, "scope": "Owned synthetic bundle retained for a separate real shipped-App cold process reopen; not itself evidence that cold reopen passed"]
            try JSONSerialization.data(withJSONObject: coldManifest, options: [.prettyPrinted, .sortedKeys]).write(to: output.appendingPathComponent("c08-cold-reopen-input.json"))
            actions.append("Copied the owned moved Markdown bundle to \(coldBundle.path) for separate shipped-App cold process reopen; the private harness session is still removed at normal gate cleanup")

            mark("acceptance gaps O02 115 percent native layout")
            let previousZoom = controller.workspace.pageZoom, previousTheme = controller.theme
            do {
                controller.workspace.pageZoom = 1.15
                try await wait("workspace pageZoom 1.15") { abs(self.controller.workspace.pageZoom - 1.15) < 0.0001 }
                try await gapSetWindowContentSize(NSSize(width: 1280, height: 800))
                let organizerControls = try await evaluate(controller.workspace, "['[data-testid=\"document-editor\"]','.editor-toolbar','.outline button','.add-section'].every(selector=>{const e=document.querySelector(selector);if(!e)return false;const r=e.getBoundingClientRect();return r.width>0&&r.height>0&&!e.closest('[hidden]')})") as? Bool ?? false
                try gapAssert(organizerControls, "O02 organizer/editor controls remain usable at 115% and 1280x800")
                try await gapVerifySidebarsAtZoom()
                try await clickNativeOnlyElement(gapElement(".outline button"))
                try await clickNativeOnlyElement("Array.from(document.querySelectorAll('.outline button')).at(1)")
                await pause(600)
                try await gapTypeInto(gapElement(".document-subtitle"), "C06/C07/C08/O02 原生验收")
                try await clickNativeOnlyElement(gapElement("button[aria-label=\"新增工作页\"]"))
                try await wait("native add-workpage menu") {
                    (try? await self.evaluate(self.controller.workspace, "!!document.querySelector('.add-tab-wrap .popover-menu')")) as? Bool == true
                }
                try await clickNativeOnlyElement("Array.from(document.querySelectorAll('.add-tab-wrap .popover-menu button')).find(button=>button.textContent.includes('新网页'))")
                try await wait("blank native browser slot and overlay") {
                    guard !self.controller.browser.webView.isHidden else { return false }
                    return (try? await self.evaluate(self.controller.workspace, "!!document.querySelector('.right-panel:not([hidden]) .browser-content-slot')")) as? Bool == true
                }
                try await assertActiveBrowserRectangle("O02 115% native browser overlay matches React rectangle")
                let sidebarWidths = try await evaluate(controller.workspace, "JSON.stringify({left:document.querySelector('.left-sidebar').getBoundingClientRect().width,right:document.querySelector('.right-sidebar').getBoundingClientRect().width})") as? String ?? "{}"
                let widths = try JSONSerialization.jsonObject(with: Data(sidebarWidths.utf8)) as! [String: Double]
                try gapAssert((widths["left"] ?? 0) >= 200 && (widths["right"] ?? 0) >= 280, "O02 115% organizer sidebars remain usable", "left=\(widths["left"] ?? 0), right=\(widths["right"] ?? 0)")

                let quoteServer = try await gapStartSyntheticBrowserServer(inputDirectory)
                quoteServerProcess = quoteServer.process
                try await address(quoteServer.url.absoluteString, nativeOnly: true)
                try await wait("loopback synthetic quote page loads in native browser", seconds: 30) {
                    guard self.controller.browser.webView.url?.host == "127.0.0.1", !self.controller.browser.webView.isLoading else { return false }
                    return (try? await self.evaluate(self.controller.browser.webView, "document.body.textContent.includes('O02 quote geometry at 115 percent')")) as? Bool == true
                }
                try await assertActiveBrowserRectangle("O02 115% native browser overlay matches React rectangle")
                actions.append("O02 browser and quote fixture was served only from \(inputDirectory.path) over loopback; no external page or DOM injection was used")
                let quote = try await gapSelectSyntheticQuote("O02")
                try await capture("acceptance-gaps-o02-organize-115")
                clickNative(quote.button)
                try await wait("native quote confirmation overlay") {
                    (try? await self.evaluate(self.controller.workspace, "!!document.querySelector('[aria-labelledby=\"quote-dialog-title\"]')")) as? Bool == true
                }
                let quoteOverlayText = try await evaluate(controller.workspace, "document.querySelector('[aria-labelledby=\"quote-dialog-title\"]')?.textContent??''") as? String ?? ""
                try gapAssert(quoteOverlayText.contains(quote.text), "O02 quote overlay preserves actual selected synthetic text", "characters=\(quote.text.count)")
                try await capture("acceptance-gaps-o02-quote-overlay-115")
                try await clickNativeOnlyElement("Array.from(document.querySelectorAll('[aria-labelledby=\"quote-dialog-title\"] button')).find(button=>button.textContent.trim()==='取消')")
                try await wait("quote overlay cancels without fabricating content") {
                    (try? await self.evaluate(self.controller.workspace, "!document.querySelector('[aria-labelledby=\"quote-dialog-title\"]')")) as? Bool == true
                }
                await gapStopSyntheticBrowserServer(quoteServer.process)
                try await gapSetWindowContentSize(NSSize(width: 1520, height: 920))
                try await assertActiveBrowserRectangle("O02 115% browser overlay survives 1520x920 resize")
                try await capture("acceptance-gaps-o02-organize-1520")

                let stage = controller.glassHeader.stageControl
                guard let root = controller.window?.contentView else { throw HostError.unavailable("Native stage control root missing") }
                let segmentCenter = NSPoint(x: stage.bounds.minX + stage.bounds.width * 0.75, y: stage.bounds.midY)
                click(stage.convert(segmentCenter, to: root))
                try await wait("native stageControl opens generate brief") {
                    (try? await self.evaluate(self.controller.workspace, "!!document.querySelector('.right-panel:not([hidden]) .brief-pane')")) as? Bool == true
                }
                try await gapTypeInto(gapElement(".brief-pane input[placeholder=\"例如：第一次接触这个主题的同事\"]"), "原生验收听众")
                try await gapTypeInto(gapElement(".brief-pane textarea[placeholder=\"写下希望传达的核心结论\"]"), "只提交已采用资料，保留可核验来源")
                try await gapTypeInto(gapBriefField("目标页数"), "6")
                try await editorNativeSelect(gapBriefField("语气"), offset: 2)
                try await gapTypeInto(gapBriefField("必须保留"), "保留 123.40 与来源")
                try await gapTypeInto(gapBriefField("不要出现"), "不虚构数据")
                try await gapTypeInto(gapBriefField("视觉描述"), "清晰留白与真实图片")
                try await clickNativeOnlyElement(gapElement(".brief-pane details.advanced summary"))
                try await wait("G01 advanced brief controls opened") { (try? await self.evaluate(self.controller.workspace, "document.querySelector('.brief-pane details.advanced')?.open===true")) as? Bool == true }
                try await editorNativeSelect(gapBriefField("页面比例"), offset: 1)
                try await gapTypeInto(gapBriefField("字体偏好"), "PingFang SC")
                try await gapTypeInto(gapBriefField("其他备注"), "G01 原生参数快照")
                try await clickNativeOnlyElement(gapElement(".brief-pane details.advanced summary"))
                let referenceRaw=try await evaluate(controller.workspace,"JSON.stringify(Array.from(document.querySelector('.brief-pane .reference-picker select')?.options??[]).map(option=>({value:option.value,text:option.text,selected:option.selected})))") as? String ?? "[]"
                let referenceOptions=try JSONSerialization.jsonObject(with:Data(referenceRaw.utf8)) as? [[String:Any]] ?? []
                let referenceCurrent=referenceOptions.firstIndex(where:{$0["selected"] as? Bool==true}) ?? 0
                guard let referenceTarget=referenceOptions.firstIndex(where:{$0["text"] as? String==adopted.title}) else{throw HostError.invalid("Adopted visual reference option missing")}
                if referenceTarget != referenceCurrent{try await editorNativeSelect(gapElement(".brief-pane .reference-picker select"),offset:referenceTarget-referenceCurrent)}
                try await wait("G01 actual verified reference selected") { (try? await self.elementVisible(".reference-preview")) == true }
                try await clickNativeOnlyElement(gapElement(".request-summary summary"))
                try await wait("actual request copy visible") {
                    (try? await self.evaluate(self.controller.workspace, "!!document.querySelector('.request-copy')&&!!document.querySelector('.generation-empty')&&!document.querySelector('.preview-pane')")) as? Bool == true
                }
                let formats = ["pptx", "docx", "pdf", "html"]
                var g01Matrix: [[String: Any]] = []
                for format in formats {
                    let before = try await gapBriefState(), current = before["format"] as? String ?? ""
                    let currentIndex = formats.firstIndex(of: current) ?? 0, targetIndex = formats.firstIndex(of: format) ?? 0
                    if currentIndex != targetIndex { try await editorNativeSelect(gapBriefField("输出格式"), offset: targetIndex - currentIndex) }
                    try await wait("G01 format \(format) and request snapshot committed") {
                        guard let state = try? await self.gapBriefState() else { return false }
                        return state["format"] as? String == format && state["brief"] as? [String: Any] != nil
                    }
                    let state = try await gapBriefState(), brief = state["brief"] as? [String: Any] ?? [:]
                    let pptx = format == "pptx", paper = format == "docx" || format == "pdf"
                    let uiMatches = state["audience"] as? String == "原生验收听众"
                        && state["takeaway"] as? String == "只提交已采用资料，保留可核验来源"
                        && state["targetPages"] as? Int == 6 && state["tone"] as? String == "academic"
                        && state["mustKeep"] as? String == "保留 123.40 与来源" && state["exclude"] as? String == "不虚构数据"
                        && state["visualDescription"] as? String == "清晰留白与真实图片"
                    let snapshotMatches = brief["format"] as? String == format && brief["audience"] as? String == state["audience"] as? String
                        && brief["takeaway"] as? String == state["takeaway"] as? String && brief["targetPages"] as? Int == 6
                        && brief["tone"] as? String == "academic" && brief["mustKeep"] as? String == state["mustKeep"] as? String
                        && brief["exclude"] as? String == state["exclude"] as? String && brief["visualDescription"] as? String == state["visualDescription"] as? String
                        && (brief["referenceImageIds"] as? [String] ?? []).count == 1
                    let applicable = state["durationVisible"] as? Bool == pptx && state["paperVisible"] as? Bool == paper && state["aspectVisible"] as? Bool == pptx
                    try gapAssert(uiMatches && snapshotMatches && applicable && state["referenceDisabled"] as? Bool == false && state["referenceOptionCount"] as? Int == 3 && state["referenceSelectedCount"] as? Int == 1 && state["generateDisabled"] as? Bool == false,
                                  "G01 \(format.uppercased()) UI parameters and actual request snapshot match", "tone=academic, pages=6, referenceOptions=3, selected=1, formatControls=\(pptx),\(paper),\(pptx)")
                    g01Matrix.append(["format": format, "state": state])
                }
                try await gapTypeInto(gapBriefField("希望记住的一句话 · 必填"), "")
                try await wait("G01 missing takeaway disables generation") { (try? await self.gapBriefState()["generateDisabled"] as? Bool) == true }
                try gapAssert(true, "G01 required takeaway disables generation", "No task dispatched")
                try await gapTypeInto(gapBriefField("希望记住的一句话 · 必填"), "只提交已采用资料，保留可核验来源")
                for invalidPages in ["0", "41"] {
                    try await gapTypeInto(gapBriefField("目标页数"), invalidPages)
                    try await wait("G01 invalid target pages \(invalidPages) disables generation") { (try? await self.gapBriefState()["generateDisabled"] as? Bool) == true }
                    try gapAssert(true, "G01 target pages \(invalidPages) rejected by UI", "Generate disabled before dispatch")
                }
                try await gapTypeInto(gapBriefField("目标页数"), "6")
                try await wait("G01 valid parameters restored") { (try? await self.gapBriefState()["generateDisabled"] as? Bool) == false }
                try JSONSerialization.data(withJSONObject: g01Matrix, options: [.prettyPrinted, .sortedKeys]).write(to: output.appendingPathComponent("acceptance-gaps-g01-matrix.json"), options: .atomic)
                try await capture("acceptance-gaps-g01-html-brief")
                let stageRoot = controller.glassHeader.stageControl
                guard let stageContentView = controller.window?.contentView else { throw HostError.unavailable("Native stage control root missing") }
                let organizerCenter = NSPoint(x: stageRoot.bounds.minX + stageRoot.bounds.width * 0.25, y: stageRoot.bounds.midY)
                let generateCenter = NSPoint(x: stageRoot.bounds.minX + stageRoot.bounds.width * 0.75, y: stageRoot.bounds.midY)
                click(stageRoot.convert(organizerCenter, to: stageContentView))
                try await wait("G01 returns to organizer before retention check") { (try? await self.elementVisible("[data-testid=document-editor]")) == true }
                click(stageRoot.convert(generateCenter, to: stageContentView))
                try await wait("G01 returns to brief before retention check") { (try? await self.elementVisible(".brief-pane")) == true }
                let retained = try await gapBriefState()
                try gapAssert(retained["format"] as? String == "html" && retained["audience"] as? String == "原生验收听众" && retained["tone"] as? String == "academic" && retained["targetPages"] as? Int == 6 && (retained["brief"] as? [String: Any])?["referenceImageIds"] as? [String] != nil,
                              "G01 generation requirements retained after preview-stage round trip", "format, audience, tone, pages and reference survived native stage switch")
                let briefControls = try await evaluate(controller.workspace, "['.brief-pane select','.brief-pane textarea','.request-summary summary','.brief-footer .button.primary'].every(selector=>{const e=document.querySelector(selector);if(!e||e.disabled)return false;const r=e.getBoundingClientRect();return r.width>0&&r.height>0&&!e.closest('[hidden]')})") as? Bool ?? false
                try gapAssert(briefControls, "O02 brief and preview-entry controls remain usable at 115% and 1520x920")
                let previewControls = try await evaluate(controller.workspace, "document.querySelectorAll('.preview-toolbar button').length") as? Int ?? 0
                record("O02 secret-free preflight does not fabricate a completed generation preview", previewControls == 0,
                       "No genuine model result exists in this run; .preview-toolbar is absent, .generation-empty remains visible, and G03 preview acceptance is deferred to the real formal model gate")
                let requestCopy = try await evaluate(controller.workspace, "document.querySelector('.request-copy')?.value??''") as? String ?? ""
                try gapAssert(requestCopy.contains(adopted.title) && !requestCopy.contains(favorite.title) && !requestCopy.contains(disposable.title),
                                    "O02 request-copy includes adopted media and excludes collected/deleted media", "requestCharacters=\(requestCopy.count), adopted=\(requestCopy.contains(adopted.title)), collected=\(requestCopy.contains(favorite.title)), deleted=\(requestCopy.contains(disposable.title))")
                record("O02 preview-pane checked before controlled refusal", true, "No .preview-pane and no generated result; .generation-empty remains visible")
                try await gapInstallTaskStartTap()
                do {
                    try await clickNativeOnlyElement("Array.from(document.querySelectorAll('.brief-pane button')).find(button=>button.textContent.trim()==='生成预览')")
                    try await wait("one genuine tasks.start dispatch captured", seconds: 20) {
                        (try? await self.gapCapturedTaskStarts().count) == 1
                    }
                    let captured = try await gapCapturedTaskStarts()
                    let metadataData = try JSONSerialization.data(withJSONObject: captured, options: [.prettyPrinted, .sortedKeys])
                    try metadataData.write(to: output.appendingPathComponent("acceptance-gaps-tasks-start-metadata.json"), options: .atomic)
                    let metadataJSON = String(decoding: metadataData, as: UTF8.self)
                    let tapMode = try await evaluate(controller.workspace, "window.__gapRequestTapMode??'unknown'") as? String ?? "unknown"
                    try gapAssert(!metadataJSON.contains(marker) && !metadataJSON.contains("原生验收听众") && !metadataJSON.lowercased().contains("credential"),
                                    "C06/O02 passive window.maviso.request capture retains metadata only", "bytes=\(metadataData.count), tapMode=\(tapMode)")
                    guard let params = captured.first, let dispatchedSnapshot = params["snapshot"] as? [String: Any] else { throw HostError.invalid("Genuine tasks.start snapshot metadata missing") }
                    let dispatchedMedia = dispatchedSnapshot["media"] as? [[String: Any]] ?? []
                    let dispatchedTitles = Set(dispatchedMedia.compactMap { $0["title"] as? String })
                    let dispatchedSources = dispatchedSnapshot["sources"] as? [[String: Any]] ?? []
                    let adoptedSourceTitles = Set((snapshotBeforeMove["sources"] as? [[String: Any]] ?? []).filter { $0["relativePath"] as? String == gapMedia(adopted.title, in: snapshotBeforeMove)?["relativePath"] as? String }.compactMap { $0["title"] as? String })
                    let dispatchedSourceTitles = Set(dispatchedSources.compactMap { $0["title"] as? String })
                    try gapAssert(captured.count == 1 && params["method"] as? String == "tasks.start" && params["kind"] as? String == "generate" && dispatchedTitles == Set([adopted.title]) && dispatchedSourceTitles == adoptedSourceTitles,
                                        "C06/O02 only adopted items enter the genuine generation snapshot", "media=\(dispatchedTitles.sorted()), sources=\(dispatchedSourceTitles.sorted())")
                    try await wait("native credential refusal is displayed", seconds: 20) {
                        (try? await self.evaluate(self.controller.workspace, "document.querySelector('.notice')?.textContent.includes('请先在原生安全窗口中设置此模型的密钥')")) as? Bool == true
                    }
                    let noPreview = try await evaluate(controller.workspace, "!document.querySelector('.preview-pane')&&!!document.querySelector('.generation-empty')") as? Bool ?? false
                    try gapAssert(noPreview, "O02 snapshot-dispatch credential refusal is controlled and not successful generation", "One genuine tasks.start input; native host refused the absent credential; no preview or model result was fabricated")
                    actions.append("snapshot-dispatch credential refusal")
                    notes.append("O02 did not perform successful model generation: the native host rejected the deliberately absent credential after receiving one genuine tasks.start input. preview-pane absence is intentional evidence, not a successful preview.")
                } catch {
                    try? await gapRestoreTaskStartTap()
                    throw error
                }
                try await gapRestoreTaskStartTap()
                try await capture("acceptance-gaps-o02-generate-115")
                try await gapClickTheme(1, expected: "dark")
                try await capture("acceptance-gaps-o02-generate-dark-115")
                try await gapClickTheme(0, expected: "light")
                try await capture("acceptance-gaps-o02-generate-light-115")
                try await gapClickTheme(previousTheme == "dark" ? 1 : 0, expected: previousTheme)
                let theme = try await evaluate(controller.workspace, "document.documentElement.dataset.theme") as? String ?? "unknown"
                let dimensions = try await evaluate(controller.workspace, "JSON.stringify({innerWidth,innerHeight,devicePixelRatio})") as? String ?? "{}"
                record("O02 light/dark themes and two native window sizes captured at 115%", true, "nativeTheme=\(controller.theme), domTheme=\(theme), window=\(controller.window?.contentView?.bounds.size.width ?? 0)x\(controller.window?.contentView?.bounds.size.height ?? 0), viewport=\(dimensions), pageZoom=\(controller.workspace.pageZoom)")
            } catch {
                controller.workspace.pageZoom = previousZoom
                if let quoteServerProcess { await gapStopSyntheticBrowserServer(quoteServerProcess) }
                try? await gapClickTheme(previousTheme == "dark" ? 1 : 0, expected: previousTheme)
                throw error
            }
            controller.workspace.pageZoom = previousZoom
            actions.append("workspace.pageZoom restored to \(previousZoom)")
        } catch {
            failure = String(describing: error)
            throw error
        }
    }

}
