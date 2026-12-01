import Foundation
import CoreGraphics
import Darwin

/// Test-only watchdog. Never enabled in a credential-bearing/full acceptance run.
func startPreflightWatchdog(output:URL,seconds:Double=180){
    let ownPID=getpid(),environment=SubprocessEnvironmentForDiagnostics()
    DispatchQueue.global(qos:.utility).asyncAfter(deadline:.now()+seconds){
        let stage=(try? String(contentsOf:output.appendingPathComponent("runtime-stage.txt"),encoding:.utf8)) ?? "unknown"
        let windows=(CGWindowListCopyWindowInfo(.optionOnScreenOnly,kCGNullWindowID) as? [[String:Any]] ?? []).filter{($0[kCGWindowOwnerPID as String] as? Int)==Int(ownPID)}
        var index=0
        for window in windows{
            guard index<3,let id=window[kCGWindowNumber as String] as? Int,let bounds=window[kCGWindowBounds as String] as? [String:Any],(bounds["Width"] as? Double ?? 0)>400 else{continue}
            let capture=Process();capture.executableURL=URL(fileURLWithPath:"/usr/sbin/screencapture");capture.arguments=["-x","-o","-l",String(id),output.appendingPathComponent("watchdog-window-\(index).png").path];capture.environment=environment;capture.standardOutput=FileHandle.nullDevice;capture.standardError=FileHandle.nullDevice
            if (try? capture.run()) != nil{for _ in 0..<40{if !capture.isRunning{break};usleep(100_000)};if capture.isRunning{kill(capture.processIdentifier,SIGKILL)}}
            index+=1
        }
        let result:[String:Any]=["status":"failed","reason":"preflight watchdog: blocked native operation","lastStage":stage,"deadlineSeconds":seconds]
        if let data=try? JSONSerialization.data(withJSONObject:result,options:[.prettyPrinted,.sortedKeys]){try? data.write(to:output.appendingPathComponent("watchdog-results.json"))}
        fputs("FAIL preflight watchdog after \(Int(seconds))s; last stage: \(stage)\n",stderr);fflush(stderr);exit(124)
    }
}
private func SubprocessEnvironmentForDiagnostics()->[String:String]{["PATH":"/usr/bin:/bin:/usr/sbin:/sbin","HOME":FileManager.default.homeDirectoryForCurrentUser.path,"TMPDIR":NSTemporaryDirectory(),"LANG":"en_US.UTF-8"]}

/// Formal-only acceptance has the same finite ceiling as full acceptance but runs outside
/// `run()`, so it needs its own watchdog. `DispatchQueue.global` keeps this independent of
/// the main actor and main queue: the bug this guards against froze that queue while the
/// NSApplication run loop stayed alive. The watchdog is a last resort; it only reports a
/// sanitized last stage after the deadline and never masks a normal failure path.
func startFormalOnlyWatchdog(output:URL,seconds:Double=720){
    DispatchQueue.global(qos:.utility).asyncAfter(deadline:.now()+seconds){
        let stage=String(((try? String(contentsOf:output.appendingPathComponent("runtime-stage.txt"),encoding:.utf8)) ?? "unknown").prefix(200))
        let result:[String:Any]=["status":"failed","reason":"formal-only acceptance watchdog: native operation deadline","lastStage":stage,"deadlineSeconds":seconds]
        if let data=try? JSONSerialization.data(withJSONObject:result,options:[.prettyPrinted,.sortedKeys]){try? data.write(to:output.appendingPathComponent("watchdog-results.json"))}
        fputs("FAIL formal-only native acceptance exceeded its finite deadline; sanitized diagnostic saved.\n",stderr);fflush(stderr);exit(124)
    }
}

/// Full acceptance has a hard ceiling even if a synchronous AppKit input stalls.
/// No image, window enumeration, environment or credential inspection is allowed.
func startFullAcceptanceWatchdog(output:URL,seconds:Double=720){
    DispatchQueue.global(qos:.utility).asyncAfter(deadline:.now()+seconds){
        let stage=String(((try? String(contentsOf:output.appendingPathComponent("runtime-stage.txt"),encoding:.utf8)) ?? "unknown").prefix(200))
        let result:[String:Any]=["status":"failed","reason":"full acceptance watchdog: native operation deadline","lastStage":stage,"deadlineSeconds":seconds]
        if let data=try? JSONSerialization.data(withJSONObject:result,options:[.prettyPrinted,.sortedKeys]){try? data.write(to:output.appendingPathComponent("watchdog-results.json"))}
        fputs("FAIL full native acceptance exceeded its finite deadline; sanitized diagnostic saved.\n",stderr);fflush(stderr);exit(124)
    }
}
