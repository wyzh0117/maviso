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

/// Formal-only acceptance runs outside `run()`, so it needs its own watchdog.
/// `DispatchQueue.global` keeps this independent of the main actor and main queue: the bug
/// this guards against froze that queue while the NSApplication run loop stayed alive.
///
/// The deadline is an IDLE deadline, not a whole-run budget. A legitimate formal run takes
/// well over the original fixed 720 s (the measured r4 run reached the PDF export after
/// ~700 s of real work with only 11 of its 17 permitted requests spent), so a single fixed
/// timer aborted a healthy run mid-flow. Progress therefore refreshes the timer, and only a
/// genuinely stalled stage can reach it.
///
/// Values, and why:
/// - `idleSeconds = 600`: the longest legitimate gap between recorded stages is a single
///   generation job, whose own terminal wait is 420 s (FormalLiveGate.swift:49). 600 s keeps
///   a 180 s margin over that, so a slow-but-alive job is never killed by the watchdog; only
///   a stage that stops reporting entirely reaches it.
/// - `hardCeilingSeconds = 7200`: the r4 measurement is ~700 s for 11 of 17 requests, i.e.
///   roughly 1200-1600 s for a complete run. 7200 s is a 4-6x margin, and it is the only
///   absolute bound because the outer runner has no timeout of its own. It exists purely so
///   that a flow which keeps touching the heartbeat but never finishes still terminates.
/// - Timers use `ProcessInfo.systemUptime`, which does not advance while the machine sleeps;
///   a run suspended by sleep therefore resumes its remaining budget rather than expiring.
func startFormalOnlyWatchdog(output:URL,idleSeconds:Double=600,hardCeilingSeconds:Double=7200){
    FormalOnlyWatchdog.shared.start(output:output,idleSeconds:idleSeconds,hardCeilingSeconds:hardCeilingSeconds)
}

/// Owns the formal-only watchdog state so that progress can be reported from the flow while
/// the timer itself stays off the main queue. All mutable state is guarded by `lock`; the
/// expiry path only reads already-written files and never touches AppKit.
final class FormalOnlyWatchdog: @unchecked Sendable {
    static let shared=FormalOnlyWatchdog()
    private let lock=NSLock()
    private var output:URL?
    private var idleSeconds:Double=600
    private var hardCeilingSeconds:Double=7200
    private var armedAt:Double=0
    private var lastProgressAt:Double=0
    private var generation=0
    private var expired=false

    private init(){}

    func start(output:URL,idleSeconds:Double,hardCeilingSeconds:Double){
        lock.lock()
        self.output=output;self.idleSeconds=idleSeconds;self.hardCeilingSeconds=hardCeilingSeconds
        armedAt=ProcessInfo.processInfo.systemUptime;lastProgressAt=armedAt
        generation+=1;expired=false
        let token=generation
        lock.unlock()
        schedule(generation:token)
    }

    /// Records forward progress and re-arms the idle deadline. Cheap, non-blocking and safe
    /// to call from any stage boundary.
    func progress(){
        lock.lock()
        guard output != nil,!expired else{lock.unlock();return}
        lastProgressAt=ProcessInfo.processInfo.systemUptime
        generation+=1
        let token=generation
        lock.unlock()
        schedule(generation:token)
    }

    private func schedule(generation token:Int){
        lock.lock()
        let idle=idleSeconds,ceiling=hardCeilingSeconds,started=armedAt
        lock.unlock()
        let now=ProcessInfo.processInfo.systemUptime
        let idleDeadline=now+idle
        let ceilingDeadline=started+ceiling
        let fireAt=min(idleDeadline,ceilingDeadline)
        let delay=max(0,fireAt-now)
        DispatchQueue.global(qos:.utility).asyncAfter(deadline:.now()+delay){[weak self] in
            self?.evaluate(generation:token)
        }
    }

    private func evaluate(generation token:Int){
        lock.lock()
        guard let output,generation==token,!expired else{lock.unlock();return}
        let now=ProcessInfo.processInfo.systemUptime
        let idleRemaining=lastProgressAt+idleSeconds-now
        let ceilingRemaining=armedAt+hardCeilingSeconds-now
        if idleRemaining>0 && ceilingRemaining>0{
            // A newer stage arrived between scheduling and firing; wait for the earlier bound.
            lock.unlock()
            schedule(generation:token)
            return
        }
        expired=true
        let reason=ceilingRemaining<=0 ? "formal-only acceptance watchdog: absolute run ceiling reached":"formal-only acceptance watchdog: no progress within the idle deadline"
        let idle=idleSeconds,ceiling=hardCeilingSeconds
        lock.unlock()
        let stage=String(((try? String(contentsOf:output.appendingPathComponent("runtime-stage.txt"),encoding:.utf8)) ?? "unknown").prefix(200))
        let result:[String:Any]=["status":"failed","reason":reason,"lastStage":stage,"idleSeconds":idle,"hardCeilingSeconds":ceiling]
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
