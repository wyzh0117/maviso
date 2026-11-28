import AppKit
import CoreGraphics
import Foundation
import Darwin
import MavisoNative

extension IntegrationVerifier {
    func runShippedLauncherSmoke()async{
        var child:Process?,ownedDataRoot:URL?,ownedHome:URL?
        do{
            try FileManager.default.createDirectory(at:output,withIntermediateDirectories:true)
            guard let raw=argument("--app") else{throw HostError.invalid("Require extracted product app")}
            let appURL=URL(fileURLWithPath:raw).resolvingSymlinksInPath(),executable=appURL.appendingPathComponent("Contents/MacOS/Maviso")
            guard appURL.path.contains("Relocated 满视 Workspace"),let bundle=Bundle(url:appURL),bundle.bundleIdentifier=="app.maviso.Maviso",bundle.object(forInfoDictionaryKey:"MavisoProofOnly") as? Bool==false else{throw HostError.invalid("Shipped launcher smoke requires the actual extracted full product bundle")}
            let isolatedHome=output.appendingPathComponent("launcher-home-\(UUID().uuidString)",isDirectory:true)
            try FileManager.default.createDirectory(at:isolatedHome,withIntermediateDirectories:true,attributes:[.posixPermissions:0o700])
            let dataRoot=isolatedHome.appendingPathComponent("Library/Application Support/Maviso",isDirectory:true)
            guard !FileManager.default.fileExists(atPath:dataRoot.path) else{throw HostError.denied("Shipped-launch smoke refuses pre-existing Maviso application data")}
            ownedDataRoot=dataRoot;ownedHome=isolatedHome;configureDisplay()
            let process=Process();process.executableURL=executable;process.environment=SubprocessEnvironment.utility(overrides:["HOME":isolatedHome.path,"CFFIXED_USER_HOME":isolatedHome.path]);process.standardOutput=FileHandle.nullDevice;process.standardError=FileHandle.nullDevice;child=process;try process.run()
            var windowID:Int?
            try await wait("actual shipped Maviso process owns a visible window",seconds:30){
                guard process.isRunning else{return false}
                let windows=CGWindowListCopyWindowInfo(.optionOnScreenOnly,kCGNullWindowID) as? [[String:Any]] ?? []
                windowID=windows.first{window in
                    guard (window[kCGWindowOwnerPID as String] as? Int)==Int(process.processIdentifier),let bounds=window[kCGWindowBounds as String] as? [String:Any] else{return false}
                    return (bounds["Width"] as? Double ?? 0)>800 && (bounds["Height"] as? Double ?? 0)>500
                }?[kCGWindowNumber as String] as? Int
                return windowID != nil
            }
            guard let windowID,let running=NSRunningApplication(processIdentifier:process.processIdentifier) else{throw HostError.unavailable("Shipped application window missing")}
            record("actual shipped executable launches from extracted ZIP",process.isRunning && running.bundleIdentifier=="app.maviso.Maviso" && running.bundleURL?.resolvingSymlinksInPath()==appURL)
            await pause(1800)
            let capture=Process();capture.executableURL=URL(fileURLWithPath:"/usr/sbin/screencapture");capture.arguments=["-x","-o","-l",String(windowID),output.appendingPathComponent("shipped-app-launch.png").path];capture.environment=SubprocessEnvironment.utility();try capture.run();try await waitForProcess(capture)
            record("actual shipped process window captured",capture.terminationStatus==0 && NSImage(contentsOf:output.appendingPathComponent("shipped-app-launch.png")) != nil)
            guard running.terminate() else{throw HostError.unavailable("Actual application refused its normal quit request")}
            try await wait("shipped application confirms normal quit",seconds:20){!process.isRunning}
            record("shipped application exits through native quit lifecycle",process.terminationStatus==0)
        }catch{record("shipped launcher smoke",false,error.localizedDescription)}
        if let child,child.isRunning{child.terminate();await pause(500);if child.isRunning{kill(child.processIdentifier,SIGKILL);await pause(200)}}
        if let ownedDataRoot{do{if FileManager.default.fileExists(atPath:ownedDataRoot.path){try FileManager.default.removeItem(at:ownedDataRoot)};record("synthetic shipped-launch data cleaned",true)}catch{record("synthetic shipped-launch data cleaned",false)}}
        if let ownedHome{do{if FileManager.default.fileExists(atPath:ownedHome.path){try FileManager.default.removeItem(at:ownedHome)};record("synthetic shipped-launch HOME cleaned",true)}catch{record("synthetic shipped-launch HOME cleaned",false)}}
        if let originalMode{_=CGDisplaySetDisplayMode(CGMainDisplayID(),originalMode,nil)}
        let passed=checks.allSatisfy(\.passed),evidence:[String:Any]=["status":passed ? "passed":"failed","scope":"actual shipped executable and Info.plist from actual ZIP in Unicode/space location; no live credentials","checks":checks.map{["name":$0.name,"passed":$0.passed,"detail":$0.detail] as [String:Any]}]
        if let data=try? JSONSerialization.data(withJSONObject:evidence,options:[.prettyPrinted,.sortedKeys]){try? data.write(to:output.appendingPathComponent("launcher-results.json"))}
        exit(passed ? 0:1)
    }
}
