import AppKit
import Foundation
@testable import MavisoNative
import MavisoAcceptanceSupport

extension IntegrationVerifier {
    func runGenerationRaceGate(secret: String) async {
        let runID = "G04-" + UUID().uuidString.lowercased()
        let resultsURL = output.appendingPathComponent("generation-race-results.json")
        let fm = FileManager.default
        var scope: FormalKeychainScope?
        var service: NativeHostServices?
        var succeeded = false
        var evidence: [String: Any] = [
            "gate": "G04 generation race",
            "status": "running",
            "runId": runID,
            "scope": "Bounded real Qwen native UI/Worker/renderer race gate; only cancellation, duplicate submission and late DOM delivery are controlled",
            "realNetworkRequests": 0,
            "maximumModelRequests": 6,
            "provider": modelTarget.provider,
            "baseURL": modelTarget.baseURL,
            "origin": modelTarget.origin,
            "model": modelTarget.model ?? "",
            "counts": ["generateTaskDispatches": 0, "modelGenerationDispatches": 0, "localPlanRegenerations": 0, "cancelRequests": 0, "injectedLateCompletions": 0, "maximumConcurrentGenerateStarts": 0, "observedModelHTTPDispatches": 0],
            "scenarios": [:],
            "screenshots": []
        ]
        var raceScreenshots: [String] = []

        func checkpoint() throws {
            evidence["checks"] = checks.map { ["name": $0.name, "passed": $0.passed, "detail": $0.detail] as [String: Any] }
            evidence["screenshots"] = raceScreenshots
            let data = try JSONSerialization.data(withJSONObject: evidence, options: [.prettyPrinted, .sortedKeys])
            try data.write(to: resultsURL, options: .atomic)
        }

        func check(_ name: String, _ pass: Bool, _ detail: String = "") async throws {
            record(name, pass, detail)
            try checkpoint()
            guard pass else { throw HostError.denied("Generation race assertion failed: \(name). \(detail)") }
        }

        func captureRace(_ name: String) async throws {
            let before = Set(screenshots)
            try await capture(name)
            raceScreenshots.append(contentsOf: screenshots.filter { !before.contains($0) })
            try checkpoint()
        }

        func json(_ script: String) async throws -> [String: Any] {
            let raw = try await evaluate(controller.workspace, script) as? String ?? "{}"
            return try JSONSerialization.jsonObject(with: Data(raw.utf8)) as? [String: Any] ?? [:]
        }

        func nativeCall(_ method: String, _ params: [String: Any]) async throws -> Any {
            let key = "__g04Native" + UUID().uuidString.replacingOccurrences(of: "-", with: "")
            let payload = try JSONSerialization.data(withJSONObject: ["method": method, "params": params])
            let payloadJSON = String(data: payload, encoding: .utf8)!
            _ = try await evaluate(controller.workspace, "(()=>{const p=\(payloadJSON);window.__g04NativeCounts[p.method]=(window.__g04NativeCounts[p.method]??0)+1;window.__g04OriginalRequest(p.method,p.params).then(value=>window.\(key)={done:true,value},error=>window.\(key)={done:true,error:{code:error.code,message:error.message}})})();void 0")
            try await wait("G04 native \(method)", seconds: 30) {
                (try? await self.evaluate(self.controller.workspace, "window.\(key)?.done===true")) as? Bool == true
            }
            let result = try await json("JSON.stringify(window.\(key))")
            _ = try await evaluate(controller.workspace, "delete window.\(key);void 0")
            if result["error"] != nil { throw HostError.unavailable("G04 native \(method) failed") }
            return result["value"] ?? NSNull()
        }

        func nativeRecord(_ method: String, _ params: [String: Any]) async throws -> [String: Any] {
            try await nativeCall(method, params) as? [String: Any] ?? [:]
        }

        func syncCounts() async throws {
            let starts = try await json("JSON.stringify(window.__g04Starts??[])")["starts"] as? [[String: Any]] ?? []
            let nativeCounts = try await json("JSON.stringify(window.__g04NativeCounts??{})")["counts"] as? [String: Int] ?? [:]
            let state = try await json("JSON.stringify({maximumConcurrentGenerateStarts:window.__g04MaximumActive??0,observedModelHTTPDispatches:(window.__g04HTTP??[]).length,activeGenerateStarts:window.__g04ActiveGenerate?.size??0})")
            let previousCounts = evidence["counts"] as? [String: Any] ?? [:]
            evidence["counts"] = [
                "generateTaskDispatches": starts.count,
                "modelGenerationDispatches": starts.filter { $0["localPlan"] as? Bool != true }.count,
                "localPlanRegenerations": starts.filter { $0["localPlan"] as? Bool == true }.count,
                "cancelRequests": nativeCounts["tasks.cancel"] ?? 0,
                "injectedLateCompletions": previousCounts["injectedLateCompletions"] as? Int ?? 0,
                "maximumConcurrentGenerateStarts": state["maximumConcurrentGenerateStarts"] as? Int ?? 0,
                "observedModelHTTPDispatches": state["observedModelHTTPDispatches"] as? Int ?? 0,
                "activeGenerateStarts": state["activeGenerateStarts"] as? Int ?? 0
            ]
            evidence["realNetworkRequests"] = (evidence["counts"] as? [String: Any])?["observedModelHTTPDispatches"] as? Int ?? 0
            try checkpoint()
        }

        func setScenario(_ name: String, _ value: [String: Any]) async throws {
            var scenarios = evidence["scenarios"] as? [String: Any] ?? [:]
            scenarios[name] = value
            evidence["scenarios"] = scenarios
            try await syncCounts()
        }

        func persistArtifact(_ label: String, request: [String: Any], task: [String: Any], result: [String: Any]?) throws {
            let requestData = try JSONSerialization.data(withJSONObject: request, options: [.prettyPrinted, .sortedKeys])
            try requestData.write(to: output.appendingPathComponent("generation-race-request-\(label).json"), options: .atomic)
            let taskData = try JSONSerialization.data(withJSONObject: task, options: [.prettyPrinted, .sortedKeys])
            try taskData.write(to: output.appendingPathComponent("generation-race-task-\(label).json"), options: .atomic)
            guard let result, let requestID = result["requestId"] as? String else { return }
            let resultData = try JSONSerialization.data(withJSONObject: result, options: [.prettyPrinted, .sortedKeys])
            try resultData.write(to: output.appendingPathComponent("generation-race-result-\(label).json"), options: .atomic)
            guard let session = try readSession(privateRoot) else {
                throw HostError.unavailable("G04 session is unavailable for preview evidence")
            }
            let destination = output.appendingPathComponent("generation-race-previews/\(requestID)", isDirectory: true)
            try fm.createDirectory(at: destination, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
            for path in result["previewPaths"] as? [String] ?? [] {
                let source = session.root.appendingPathComponent(path).resolvingSymlinksInPath().standardizedFileURL
                guard source.path.hasPrefix(session.root.path + "/"), (try? source.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile) == true else {
                    throw HostError.denied("Generated preview escaped the owned session")
                }
                try fm.copyItem(at: source, to: destination.appendingPathComponent(source.lastPathComponent))
            }
        }

        func startRecord(_ marker: String) async throws -> [String: Any] {
            let markerJSON = String(data: try JSONSerialization.data(withJSONObject: [marker]), encoding: .utf8)!
            try await wait("G04 generation dispatch \(marker)", seconds: 30) {
                (try? await self.evaluate(self.controller.workspace, "(()=>{const r=window.__g04Starts?.find(x=>x.marker===\(markerJSON)[0]);return !!r?.jobId})()")) as? Bool == true
            }
            let starts = try await json("JSON.stringify(window.__g04Starts)")["starts"] as? [[String: Any]] ?? []
            guard let record = starts.first(where: { $0["marker"] as? String == marker }), record["jobId"] as? String != nil else {
                throw HostError.unavailable("G04 dispatch record has no task identifier")
            }
            return record
        }

        func waitJob(_ jobID: String, _ status: String) async throws -> [String: Any] {
            try await wait("G04 task \(jobID) becomes \(status)", seconds: 90) { [nativeRecord] in
                guard let job = try? await nativeRecord("tasks.get", ["jobId": jobID]) else { return false }
                return job["status"] as? String == status
            }
            return try await nativeRecord("tasks.get", ["jobId": jobID])
        }

        func releaseStart() async throws {
            _ = try await evaluate(controller.workspace, "window.__g04Control.releaseStart?.();void 0")
        }

        func currentPreview() async throws -> [String: Any] {
            try await json("JSON.stringify((()=>{const image=document.querySelector('.actual-preview'),title=document.querySelector('.preview-toolbar small[title]');return {requestId:title?.title??'',previewURL:image?.src??'',imageReady:!!image?.complete&&image.naturalWidth>0,stale:!!document.querySelector('.preview-pane .inline-warning[role=status]'),notice:document.querySelector('.notice')?.textContent??''}})())")
        }

        func waitPreview(_ requestID: String? = nil, unchanged: [String: Any]? = nil) async throws -> [String: Any] {
            try await wait("G04 rendered preview", seconds: 90) { [currentPreview] in
                guard let state = try? await currentPreview() else { return false }
                if let requestID { return state["requestId"] as? String == requestID && state["imageReady"] as? Bool == true }
                if let unchanged { return state["requestId"] as? String == unchanged["requestId"] as? String && state["previewURL"] as? String == unchanged["previewURL"] as? String && state["imageReady"] as? Bool == true }
                return state["imageReady"] as? Bool == true
            }
            return try await currentPreview()
        }

        func submit(_ marker: String, expression: String = "document.querySelector('.brief-footer .button.primary')") async throws {
            _ = try await evaluate(controller.workspace, "window.__g04SubmitAttempts=(window.__g04SubmitAttempts??0)+1;void 0")
            try await clickNativeOnlyElement(expression)
        }

        func attemptNativeClick(_ expression: String) async throws {
            _ = try await evaluate(controller.workspace, "(()=>{const e=(\(expression));if(!e)throw Error('Missing UI element');e.scrollIntoView({block:'center',behavior:'instant'})})();void 0")
            await pause(250)
            let raw = try await evaluate(controller.workspace, "JSON.stringify((()=>{const e=(\(expression)),r=e.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})())") as? String ?? "{}"
            let point = try JSONSerialization.jsonObject(with: Data(raw.utf8)) as! [String: Double]
            let frame = controller.workspace.frame
            let zoom = controller.workspace.pageZoom
            try await clickWeb(NSPoint(x: frame.minX + point["x"]! * zoom, y: frame.minY + point["y"]! * zoom))
        }

        func setContent(_ marker: String) async throws {
            let markerJSON = String(data: try JSONSerialization.data(withJSONObject: [marker]), encoding: .utf8)!
            _ = try await evaluate(controller.workspace, "(()=>{const e=document.querySelector('.doc-section.current .editable[aria-label=\"编辑内容\"]');if(!e)throw Error('Missing synthetic editor fixture');e.innerHTML='<p>'+\(markerJSON)[0]+'</p>';e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('focusout',{bubbles:true}))})();void 0")
            try await wait("G04 content checkpoint \(marker)") {
                guard let state = try? self.snapshot() else { return false }
                return String(describing: state).contains(marker)
            }
        }

        func setBrief(_ marker: String, targetPages: Int = 1) async throws {
            let markerJSON = String(data: try JSONSerialization.data(withJSONObject: [marker]), encoding: .utf8)!
            _ = try await evaluate(controller.workspace, "(()=>{const root=document.querySelector('.brief-pane');if(!root)throw Error('Missing synthetic brief fixture');const field=label=>Array.from(root.querySelectorAll('label.field')).find(e=>e.querySelector('span')?.textContent===label)?.querySelector('input,textarea,select');const set=(e,value)=>{if(!e)throw Error('Missing brief field');const proto=e instanceof HTMLTextAreaElement?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(proto,'value')?.set?.call(e,value);e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}))};set(field('输出格式'),'html');set(field('希望记住的一句话 · 必填'),\(markerJSON)[0]);set(field('目标页数'),'\(targetPages)')})();void 0")
            try await wait("G04 brief checkpoint \(marker)") {
                guard let state = try? self.snapshot(), let draft = state["generationDraft"] as? [String: Any] else { return false }
                return draft["takeaway"] as? String == marker && draft["targetPages"] as? Int == targetPages
            }
        }

        func artifact(_ label: String, _ start: [String: Any], _ task: [String: Any]) async throws -> [String: Any] {
            guard let requestID = start["requestId"] as? String, let jobID = start["jobId"] as? String else { throw HostError.invalid("G04 identifiers incomplete") }
            let result = task["result"] as? [String: Any]
            let request: [String: Any] = ["kind": "generate", "documentRef": start["documentRef"] ?? "", "input": start["input"] ?? [:]]
            try persistArtifact(label, request: request, task: task, result: result)
            let preview = try await currentPreview()
            let value: [String: Any] = [
                "marker": start["marker"] ?? "", "requestId": requestID, "taskId": jobID,
                "resultId": result?["requestId"] ?? NSNull(), "taskStatus": task["status"] ?? "unknown",
                "inputVersion": start["inputVersion"] ?? NSNull(), "localPlan": start["localPlan"] ?? false,
                "previewPaths": result?["previewPaths"] ?? [], "previewRequestId": preview["requestId"] ?? "",
                "previewURL": preview["previewURL"] ?? "", "previewStale": preview["stale"] ?? false,
                "documentRef": start["documentRef"] ?? ""
            ]
            try await setScenario(label, value)
            return value
        }

        do {
            try FileManager.default.createDirectory(at: output, withIntermediateDirectories: true)
            guard !fm.fileExists(atPath: resultsURL.path), !fm.fileExists(atPath: privateRoot.path),
                  modelTarget.isAuthorizedQwen else {
                throw HostError.denied("G04 requires fresh output and the authorized Qwen target")
            }
            let owned = try FormalKeychainScope.create(directory: output, origin: modelTarget.origin)
            scope = owned
            let connectionID = UUID().uuidString.lowercased()
            try await owned.vault.set(secret, connectionID: connectionID, origin: modelTarget.origin)
            let configuration: [String: Any] = [
                "id": connectionID, "name": "Qwen generation race acceptance",
                "provider": modelTarget.provider, "protocol": "openai",
                "baseURL": modelTarget.baseURL, "credentialOrigin": modelTarget.origin,
                "model": modelTarget.model!, "timeoutMs": 120_000, "maxOutputTokens": 8_192
            ]
            try PublicModelStore(directory: privateRoot).save(configuration, setDefault: true)
            let workerHome = output.appendingPathComponent("WorkerHome")
            let workerTemp = output.appendingPathComponent("WorkerTemp")
            for directory in [workerHome, workerTemp] {
                try fm.createDirectory(at: directory, withIntermediateDirectories: false, attributes: [.posixPermissions: 0o700])
            }
            let host = try NativeHostServices(
                applicationRoot: privateRoot, resourceRoot: resources, credentialStore: owned.vault,
                credentialStorageDescription: "系统钥匙串（竞态验收专用临时条目）",
                credentialSaveAction: "保存到测试钥匙串",
                acceptancePolicy: ["maximumModelRequests": 6, "allowedModelOrigin": modelTarget.origin, "allowedModelPathPrefix": modelTarget.pathPrefix, "scope": "generation-race-v1"],
                workerEnvironment: ["HOME": workerHome.path, "CFFIXED_USER_HOME": workerHome.path, "TMPDIR": workerTemp.path]
            )
            service = host
            configureDisplay()
            controller = WorkspaceWindowController(workspaceRoot: resources.appendingPathComponent("Workspace"), hostServices: host, themePreferences: FormalTheme())
            controller.present()
            NSApp.activate(ignoringOtherApps: true)
            controller.window?.makeKeyAndOrderFront(nil)
            _ = NSRunningApplication.current.activate(options: [.activateAllWindows, .activateIgnoringOtherApps])
            try await wait("G04 actual Qwen workspace") {
                (try? await self.evaluate(self.controller.workspace, "!!document.querySelector('.workspace-grid')")) as? Bool == true
            }
            _ = try await evaluate(controller.workspace, "window.__nativeSmokeJobs={};window.__nativeSmokeHTTP=[];window.__nativeSmokeHTTPOutcomes=[];window.maviso.on('acceptance.http',x=>window.__nativeSmokeHTTP.push(x));window.maviso.on('acceptance.httpOutcome',x=>window.__nativeSmokeHTTPOutcomes.push(x));void 0")
            let publicModels = try Data(contentsOf: privateRoot.appendingPathComponent("models.json"))
            let pageHasCredentialField = (try await evaluate(controller.workspace, "!!document.querySelector('input[type=password]')")) as? Bool == true
            try await check("G04 real Qwen credential is confined to its owned Keychain item", !publicModels.contains(Data(secret.utf8)) && !pageHasCredentialField, "Public model configuration and React page contain no credential")
            evidence["transport"] = ["kind": "real_qwen", "controlledBoundaries": ["start_response_delay", "late_dom_completion", "duplicate_native_submission", "success_delivery_delay"]]
            try checkpoint()

            _ = try await evaluate(controller.workspace, """
            (()=>{
             window.__g04OriginalRequest=window.maviso.request.bind(window.maviso);
             window.__g04OriginalEmit=window.maviso.emit.bind(window.maviso);
             window.__g04Starts=[];window.__g04HTTP=[];window.__g04NativeCounts={};window.__g04SubmitAttempts=0;
             window.__g04ActiveGenerate=new Set();window.__g04MaximumActive=0;
             window.__g04Control={holdStartMarker:'',holdSuccessMarker:'',releaseStart:null,heldStart:null,heldSuccess:null};
             window.maviso.request=async(method,params={})=>{
              if(method!=='tasks.start'||params.kind!=='generate')return window.__g04OriginalRequest(method,params);
              const input=params.input??{},marker=input.plan?.title??input.brief?.takeaway??input.id;
              const record={marker,requestId:input.id,jobId:null,documentRef:params.documentRef??'',inputVersion:input.snapshot?.version??null,localPlan:!!input.plan,input:structuredClone(input),dispatchedAt:new Date().toISOString()};
              window.__g04Starts.push(record);
              const job=await window.__g04OriginalRequest(method,params);record.jobId=job.jobId;
              if(window.__g04Control.holdStartMarker===marker){
               window.__g04Control.holdStartMarker='';record.responseHeld=true;window.__g04Control.heldStart=record;
               await new Promise((resolve,reject)=>{const timer=setTimeout(()=>{record.responseHeld=false;record.holdError='timeout';reject(new Error('G04 held start timed out'))},15000);window.__g04Control.releaseStart=()=>{clearTimeout(timer);record.responseHeld=false;resolve()}});
              }
              return job;
             };
             window.maviso.emit=(type,payload)=>{
              if(type==='job.updated'&&payload?.kind==='generate'){
               if(['queued','running'].includes(payload.status)){window.__g04ActiveGenerate.add(payload.jobId);window.__g04MaximumActive=Math.max(window.__g04MaximumActive,window.__g04ActiveGenerate.size)}else window.__g04ActiveGenerate.delete(payload.jobId);
               const record=window.__g04Starts.find(x=>x.jobId===payload.jobId||x.requestId===payload.result?.requestId);
               if(payload.status==='succeeded'&&record&&window.__g04Control.holdSuccessMarker===record.marker){window.__g04Control.holdSuccessMarker='';window.__g04Control.heldSuccess=payload;return}
              }
              return window.__g04OriginalEmit(type,payload);
             };
             window.maviso.on('acceptance.http',x=>window.__g04HTTP.push(x));
            })();void 0
            """)

            try await newDocumentForAcceptance("G04 native new document")
            let priorMarker = runID + "-PRIOR"
            try await setContent(priorMarker)
            try await setBrief(priorMarker)
            try await formalStage(true)
            try await submit(priorMarker)
            let priorStart = try await startRecord(priorMarker)
            let priorTask = try await waitJob(priorStart["jobId"] as! String, "succeeded")
            let priorPreview = try await waitPreview(priorStart["requestId"] as! String)
            let priorScenario = try await artifact("prior", priorStart, priorTask)
            try await check("G04 prior generation publishes an actual rendered preview", priorTask["result"] as? [String: Any] != nil && priorPreview["imageReady"] as? Bool == true, "request=\(priorStart["requestId"] as? String ?? "") task=\(priorStart["jobId"] as? String ?? "")")
            try await captureRace("generation-race-01-prior-preview")

            try await formalStage(false)
            let cancelMarker = runID + "-CANCEL List integers slowly"
            try await setContent(cancelMarker)
            try await setBrief(cancelMarker)
            try await formalStage(true)
            _ = try await evaluate(controller.workspace, "window.__g04Control.holdStartMarker='\(cancelMarker)';void 0")
            // Hold the native start response while the real planner request remains in flight.
            try await submit(cancelMarker)
            let cancelStart = try await startRecord(cancelMarker)
            let cancelJobID = cancelStart["jobId"] as! String
            _ = try await nativeCall("tasks.cancel", ["jobId": cancelJobID])
            let cancelledTask = try await waitJob(cancelJobID, "cancelled")
            try await releaseStart()
            try await wait("G04 cancelled start response releases the UI slot", seconds: 15) {
                (try? await self.evaluate(self.controller.workspace, "!!document.querySelector('.brief-footer .button.primary')&&!document.querySelector('.brief-footer .button.primary').disabled")) as? Bool == true
            }
            let priorTaskAfterCancel = try await nativeRecord("tasks.get", ["jobId": priorStart["jobId"] as! String])
            let previewAfterCancel = try await waitPreview(unchanged: priorPreview)
            let noCancelledResult = cancelledTask["result"] == nil && cancelledTask["error"] as? [String: Any] != nil
            let priorRetained = priorTaskAfterCancel["status"] as? String == "succeeded" && (priorTaskAfterCancel["result"] as? [String: Any])?["requestId"] as? String == priorScenario["resultId"] as? String && previewAfterCancel["requestId"] as? String == priorPreview["requestId"] as? String
            try await check("G04 delayed generation cancels terminally without a result and retains the prior preview/task", noCancelledResult && priorRetained, "cancelled task=\(cancelJobID); prior request=\(priorScenario["requestId"] as? String ?? "")")
            _ = try await artifact("cancelled", cancelStart, cancelledTask)
            try await captureRace("generation-race-02-cancelled-prior-retained")

            var late = cancelledTask
            late["status"] = "succeeded"
            late["stage"] = "complete"
            late["updatedAt"] = ISO8601DateFormatter().string(from: Date())
            late.removeValue(forKey: "error")
            late["result"] = ["requestId": cancelStart["requestId"] ?? "", "inputVersion": cancelStart["inputVersion"] ?? 0, "plan": (priorTask["result"] as? [String: Any])?["plan"] ?? [:]]
            let lateJSON = String(data: try JSONSerialization.data(withJSONObject: late), encoding: .utf8)!
            _ = try await evaluate(controller.workspace, "window.__g04OriginalEmit('job.updated',\(lateJSON));void 0")
            await pause(500)
            let cancelledAfterLate = try await nativeRecord("tasks.get", ["jobId": cancelJobID])
            let previewAfterLate = try await waitPreview(unchanged: priorPreview)
            evidence["injectedLateCompletions"] = 1
            try await check("G04 injected late completion after cancel cannot replace the prior preview", cancelledAfterLate["status"] as? String == "cancelled" && cancelledAfterLate["result"] == nil && previewAfterLate["previewURL"] as? String == priorPreview["previewURL"] as? String, "Terminal task record and preview remained unchanged")
            try await setScenario("lateCompletion", ["taskId": cancelJobID, "requestId": cancelStart["requestId"] ?? "", "injectedStatus": "succeeded", "persistedStatus": cancelledAfterLate["status"] ?? "", "resultPresent": cancelledAfterLate["result"] != nil, "retainedPreviewRequestId": previewAfterLate["requestId"] ?? ""])
            try await captureRace("generation-race-03-late-completion-ignored")

            try await formalStage(false)
            let duplicateMarker = runID + "-DUPLICATE"
            try await setContent(duplicateMarker)
            try await setBrief(duplicateMarker)
            try await formalStage(true)
            let startsBeforeDuplicate = (try await json("JSON.stringify(window.__g04Starts)"))["starts"] as? [[String: Any]] ?? []
            _ = try await evaluate(controller.workspace, "window.__g04Control.holdStartMarker='\(duplicateMarker)';window.__g04SubmitAttempts=0;void 0")
            try await submit(duplicateMarker)
            let duplicateStart = try await startRecord(duplicateMarker)
            _ = try await evaluate(controller.workspace, "window.__g04SubmitAttempts=(window.__g04SubmitAttempts??0)+1;void 0")
            try await attemptNativeClick("document.querySelector('.brief-footer .button.primary')")
            await pause(500)
            let startsDuringDuplicate = (try await json("JSON.stringify(window.__g04Starts)"))["starts"] as? [[String: Any]] ?? []
            let duplicateDispatchDelta = startsDuringDuplicate.count - startsBeforeDuplicate.count
            let attempts = try await evaluate(controller.workspace, "window.__g04SubmitAttempts") as? Int ?? 0
            try await releaseStart()
            let duplicateTask = try await waitJob(duplicateStart["jobId"] as! String, "succeeded")
            let duplicatePreview = try await waitPreview(duplicateStart["requestId"] as! String)
            let duplicateScenario = try await artifact("duplicate", duplicateStart, duplicateTask)
            await pause(500)
            let startsAfterDuplicate = (try await json("JSON.stringify(window.__g04Starts)"))["starts"] as? [[String: Any]] ?? []
            try await syncCounts()
            let maximumActive = (evidence["counts"] as? [String: Any])?["maximumConcurrentGenerateStarts"] as? Int ?? 0
            try await check("G04 duplicate generate submission creates one task/request and no concurrent second start", attempts == 2 && duplicateDispatchDelta == 1 && startsAfterDuplicate.count == startsDuringDuplicate.count && maximumActive <= 1, "submission attempts=\(attempts), task dispatches=\(duplicateDispatchDelta), maximum active=\(maximumActive)")
            try await setScenario("duplicate", duplicateScenario.merging(["submissionAttempts": attempts, "taskDispatchDelta": duplicateDispatchDelta, "modelDispatchDelta": duplicateDispatchDelta, "maximumConcurrentStarts": maximumActive]) { _, new in new })
            try await captureRace("generation-race-04-duplicate-single-dispatch")

            try await formalStage(false)
            let staleMarker = runID + "-STALE"
            let newerMarker = runID + "-NEWER"
            try await setBrief(staleMarker)
            try await formalStage(true)
            _ = try await evaluate(controller.workspace, "window.__g04Control.holdSuccessMarker='\(staleMarker)';void 0")
            try await submit(staleMarker)
            let staleStart = try await startRecord(staleMarker)
            let staleJobID = staleStart["jobId"] as! String
            let staleTask = try await waitJob(staleJobID, "succeeded")
            try await wait("G04 stale success is held at the DOM fault boundary") {
                (try? await self.evaluate(self.controller.workspace, "!!window.__g04Control.heldSuccess")) as? Bool == true
            }
            try await formalStage(false)
            try await setContent(newerMarker)
            try await setBrief(newerMarker)
            guard let newerSnapshot = try snapshot(), let newerVersion = newerSnapshot["version"] as? Int else { throw HostError.unavailable("G04 newer document checkpoint missing") }
            try await formalStage(true)
            let heldSuccess = try await json("JSON.stringify(window.__g04Control.heldSuccess)")["heldSuccess"] as? [String: Any] ?? [:]
            let heldJSON = String(data: try JSONSerialization.data(withJSONObject: heldSuccess), encoding: .utf8)!
            _ = try await evaluate(controller.workspace, "window.__g04OriginalEmit('job.updated',\(heldJSON));void 0")
            try await wait("G04 stale completion reports the newer context") {
                guard let message = try? await self.evaluate(self.controller.workspace, "document.querySelector('.notice')?.textContent??''") as? String else { return false }
                return message.contains("任务已结束") && message.contains("请按当前内容重新生成")
            }
            let previewAfterStale = try await waitPreview(unchanged: duplicatePreview)
            _ = try await artifact("stale", staleStart, staleTask)
            try await check("G04 organizer edit and stale snapshot completion cannot publish over newer state", previewAfterStale["requestId"] as? String == duplicateScenario["requestId"] as? String && newerVersion > (staleStart["inputVersion"] as? Int ?? 0) && previewAfterStale["stale"] as? Bool == true, "stale input V\(staleStart["inputVersion"] as? Int ?? 0), current V\(newerVersion), retained request=\(duplicateScenario["requestId"] as? String ?? "")")
            try await setScenario("stale", ["requestId": staleStart["requestId"] ?? "", "taskId": staleJobID, "resultId": staleTask["result"] as? [String: Any] != nil ? staleStart["requestId"] ?? "" : NSNull(), "inputVersion": staleStart["inputVersion"] ?? 0, "newerDocumentVersion": newerVersion, "published": false, "retainedPreviewRequestId": previewAfterStale["requestId"] ?? ""])
            try await captureRace("generation-race-05-stale-snapshot-rejected")

            try await wait("G04 current generation control re-enabled") {
                guard let enabled = try? await self.evaluate(self.controller.workspace, "!!document.querySelector('.brief-footer .button.primary')&&!document.querySelector('.brief-footer .button.primary').disabled") as? Bool else { return false }
                return enabled
            }
            try await submit(newerMarker)
            let freshStart = try await startRecord(newerMarker)
            let freshTask = try await waitJob(freshStart["jobId"] as! String, "succeeded")
            let freshPreview = try await waitPreview(freshStart["requestId"] as! String)
            let freshScenario = try await artifact("fresh", freshStart, freshTask)
            try await check("G04 fresh generation publishes only the current organizer snapshot", freshPreview["requestId"] as? String == freshScenario["requestId"] as? String && freshPreview["requestId"] as? String != duplicateScenario["requestId"] as? String && freshPreview["stale"] as? Bool == false, "request=\(freshScenario["requestId"] as? String ?? "")")
            try await captureRace("generation-race-06-fresh-current-preview")

            let planMarker = runID + "-PLAN"
            try await clickNativeOnlyElement("Array.from(document.querySelectorAll('.preview-toolbar .segmented button')).find(e=>e.textContent==='编辑规划')")
            try await fillPublicField("本页标题", planMarker)
            let selector = "Array.from(document.querySelectorAll('.preview-pane button')).find(e=>e.textContent==='按修改后的规划生成')"
            try await wait("G04 edited-plan generation control enabled") {
                guard let enabled = try? await self.evaluate(self.controller.workspace, "(()=>{const e=\(selector);return !!e&&!e.disabled})()") as? Bool else { return false }
                return enabled
            }
            let startsBeforePlan = (try await json("JSON.stringify(window.__g04Starts)"))["starts"] as? [[String: Any]] ?? []
            try await submit(planMarker, expression: selector)
            let planStart = try await startRecord(planMarker)
            let planTask = try await waitJob(planStart["jobId"] as! String, "succeeded")
            let planPreview = try await waitPreview(planStart["requestId"] as! String)
            let planScenario = try await artifact("regenerated", planStart, planTask)
            let startsAfterPlan = (try await json("JSON.stringify(window.__g04Starts)"))["starts"] as? [[String: Any]] ?? []
            let planTaskDelta = startsAfterPlan.count - startsBeforePlan.count
            let planModelDelta = startsAfterPlan.filter { $0["localPlan"] as? Bool != true }.count - startsBeforePlan.filter { $0["localPlan"] as? Bool != true }.count
            let planTitle = ((planTask["result"] as? [String: Any])?["plan"] as? [String: Any])?["title"] as? String ?? ""
            try await check("G04 edited-plan regeneration replaces the preview locally without another model dispatch", planTaskDelta == 1 && planModelDelta == 0 && planPreview["requestId"] as? String == planScenario["requestId"] as? String && planPreview["requestId"] as? String != freshScenario["requestId"] as? String, "task delta=\(planTaskDelta), model dispatch delta=\(planModelDelta)")
            try await setScenario("regenerated", planScenario.merging(["taskDispatchDelta": planTaskDelta, "modelDispatchDelta": planModelDelta, "planTitle": planTitle]) { _, new in new })
            try await captureRace("generation-race-07-local-regeneration")
            let publicResultFiles = try fm.contentsOfDirectory(at: output, includingPropertiesForKeys: nil).filter { $0.lastPathComponent.hasPrefix("generation-race-") && $0.pathExtension == "json" }.sorted { $0.lastPathComponent < $1.lastPathComponent }
            for file in publicResultFiles {
                guard !(try Data(contentsOf: file)).contains(Data(secret.utf8)) else {
                    throw HostError.denied("G04 evidence unexpectedly contains the authorized credential")
                }
            }

            try await syncCounts()
            succeeded = true
            evidence["status"] = "passed"
            evidence["completedAt"] = ISO8601DateFormatter().string(from: Date())
            try checkpoint()
        } catch {
            let diagnostic = error as NSError
            var detail = diagnostic.localizedDescription
            if let exception = diagnostic.userInfo["WKJavaScriptExceptionMessage"] as? String { detail += "; " + exception }
            if let line = diagnostic.userInfo["WKJavaScriptExceptionLineNumber"] as? Int { detail += "; line " + String(line) }
            detail = detail.replacingOccurrences(of: #"/(?:Users|private/var|var/folders)/[^\s)\]}]+"#, with: "[path]", options: .regularExpression)
            evidence["status"] = "failed"
            evidence["failure"] = ["message": String(detail.prefix(500)), "domain": diagnostic.domain, "code": diagnostic.code]
            record("G04 generation race gate", false, String(detail.prefix(300)))
            try? checkpoint()
            if !secureSheetVisible() { try? await capture("generation-race-failure-diagnostic") }
            if let file = screenshots.last { raceScreenshots.append(file) }
        }
        if let requests = try? await actualHTTPRequests() {
            evidence["http"] = requests
            evidence["realNetworkRequests"] = requests.count
        } else {
            evidence["http"] = []
        }
        evidence["httpOutcomes"] = (try? await formalHTTPOutcomes()) ?? []
        for window in NSApp.windows where window.isVisible {
            for field in modelSecureFields(in: window) { field.stringValue = "" }
        }
        let workerStopped = await service?.stopOwnedFormalWorker(timeout: 5) ?? true
        let credentialCleaned = await scope?.cleanup() ?? true
        controller?.shutdown()
        if let originalMode { _ = CGDisplaySetDisplayMode(CGMainDisplayID(), originalMode, nil) }
        if workerStopped { try? fm.removeItem(at: privateRoot) }
        evidence["credentialCleanup"] = credentialCleaned ? "deleted and absent" : "cleanup_pending"
        evidence["workerStopped"] = workerStopped
        evidence["checks"] = checks.map { ["name": $0.name, "passed": $0.passed, "detail": $0.detail] as [String: Any] }
        evidence["screenshots"] = raceScreenshots
        if !credentialCleaned || !workerStopped || !checks.allSatisfy(\.passed) {
            succeeded = false
            evidence["status"] = "failed"
        }
        if let data = try? JSONSerialization.data(withJSONObject: evidence, options: [.prettyPrinted, .sortedKeys]) {
            try? data.write(to: resultsURL, options: .atomic)
        }
        exit(succeeded ? 0 : 1)
    }
}
