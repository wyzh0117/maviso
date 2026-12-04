import AppKit
import Foundation
@testable import MavisoNative
import MavisoAcceptanceSupport

/// Harness-only AppKit adapter for the deterministic activation coordinator.
/// Product windows, NativeDialogs and export/save implementations are not changed.
extension IntegrationVerifier{
    func nativePanelFrontmostDiagnostic()->[String:Any]{
        guard let frontmost=NSWorkspace.shared.frontmostApplication else{
            return ["bundleIdentifier":"unavailable","processIdentifier":-1,"isHarness":false]
        }
        let raw=frontmost.bundleIdentifier ?? "unavailable"
        // A public bundle identifier is an application identifier, not private user
        // content. Reject unexpected characters rather than persist arbitrary text.
        let bundle=raw.range(of:"^[A-Za-z0-9.-]{1,128}$",options:.regularExpression) != nil ? raw:"unavailable"
        let pid=Int(frontmost.processIdentifier)
        return ["bundleIdentifier":bundle,"processIdentifier":pid,"isHarness":pid==Int(getpid())]
    }

    func nativePanelAttemptsDiagnostic(_ attempts:[NativePanelActivationAttempt])->[[String:Any]]{
        attempts.map{["kind":$0.kind.rawValue,"poll":$0.poll,"requestReturned":$0.requestReturned]}
    }

    @discardableResult
    func persistNativePanelActivationDiagnostic(phase:String,waitTarget:String,status:NativePanelActivationStatus,
                                                observationCount:Int,attempts:[NativePanelActivationAttempt],deficiency:String,
                                                observation:SavePickerObservation?=nil,
                                                presentation:NativePanelPresentationObservation?=nil,
                                                panel:NSSavePanel?=nil)->[String:Any]{
        var diagnostic:[String:Any]=["phase":phase,"waitTarget":waitTarget,"status":status.rawValue,
                                     "observationCount":observationCount,"deficiency":deficiency,
                                     "activationAttempts":nativePanelAttemptsDiagnostic(attempts),
                                     "frontmostApplication":nativePanelFrontmostDiagnostic(),
                                     "hostWindowVisible":controller.window?.isVisible ?? false,
                                     "hostWindowKey":controller.window?.isKeyWindow ?? false,
                                     "keyWindowClass":NSApp.keyWindow.map{savePickerWindowClass($0)} ?? "none",
                                     "keyWindowVisible":NSApp.keyWindow?.isVisible ?? false]
        if let observation{
            diagnostic["applicationActive"]=observation.applicationActive
            diagnostic["frontmostIsHarness"]=observation.frontmostIsHarness
            diagnostic["mainPanel"]=savePickerWindowDiagnostic(observation.mainPanel)
        }else if let presentation{
            diagnostic["applicationActive"]=presentation.applicationActive
            diagnostic["frontmostIsHarness"]=presentation.frontmostIsHarness
        }
        if let panel{
            diagnostic["panelClass"]=savePickerWindowClass(panel)
            diagnostic["panelVisible"]=panel.isVisible
            diagnostic["panelKey"]=panel.isKeyWindow
            diagnostic["panelOwned"]=panel.sheetParent === controller.window
        }else{diagnostic["panelClass"]="none"}
        lastNativePanelActivationDiagnostic=diagnostic
        if let data=try? JSONSerialization.data(withJSONObject:diagnostic,options:[.prettyPrinted,.sortedKeys]){
            try? data.write(to:output.appendingPathComponent("native-panel-activation-diagnostic.json"))
        }
        return diagnostic
    }

    func nativePanelPresentationObservation()->NativePanelPresentationObservation{
        NativePanelPresentationObservation(applicationActive:NSApp.isActive,
                                           frontmostIsHarness:NSWorkspace.shared.frontmostApplication?.processIdentifier==getpid(),
                                           hostWindowVisible:controller.window?.isVisible ?? false,
                                           hostWindowKey:controller.window?.isKeyWindow ?? false)
    }

    /// Request activation before presenting an owned save/open/export panel. A second
    /// request is bounded to the midpoint of this existing wait; readiness still comes
    /// only from real AppKit/frontmost observations.
    func prepareOwnedNativePanelPresentation(seconds:Int=10)async throws{
        guard controller.window != nil else{throw HostError.unavailable("Owned native panel host window missing")}
        let name="owned native panel presentation activation"
        let maxPolls=seconds*10
        let result=await NativePanelActivationCoordinator.run(maxPolls:maxPolls,activationKind:.applicationAndHost,
            retryApplicationActivationAtPoll:maxPolls/2+1,
            observe:{self.nativePanelPresentationObservation()},readiness:{$0.ready},
            needsApplicationActivation:{!$0.applicationActive || !$0.frontmostIsHarness},
            needsPanelKey:{$0.applicationActive && $0.frontmostIsHarness && $0.hostWindowVisible && !$0.hostWindowKey},
            activateApplication:{
                guard let host=self.controller.window,host.isVisible,
                      host.attachedSheet==nil,NSApp.modalWindow==nil,self.activeNativePanel()==nil else{return false}
                host.orderFrontRegardless()
                NSApp.activate()
                return true
            },makePanelKey:{
                guard let host=self.controller.window,host.isVisible else{return false}
                host.makeKeyAndOrderFront(nil)
                return host.isVisible && host.isKeyWindow
            },pause:{await self.pause(100)})
        let last=result.lastObservation ?? nativePanelPresentationObservation()
        let deficiency=last.applicationActive==false ? "applicationNotActive":last.frontmostIsHarness==false ? "applicationNotFrontmost":last.hostWindowVisible==false ? "hostWindowNotVisible":last.hostWindowKey==false ? "hostWindowNotKey":"none"
        persistNativePanelActivationDiagnostic(phase:"before_presentation",waitTarget:name,status:result.status,
                                               observationCount:result.observationCount,attempts:result.attempts,
                                               deficiency:deficiency,presentation:last)
        guard result.ready else{throw HostError.unavailable("Timed out: "+name)}
    }

    /// Activation-enhanced overload; all existing callers without an activation
    /// argument retain their original observe-only bounded wait. activateOnce is
    /// used only at the owned main-panel boundary before navigation/confirmation.
    func waitForSavePickerReadiness(_ name:String,stage:SavePickerStage,panel:NSSavePanel,expectedPath:String?=nil,
                                    expectedDirectory:URL?=nil,expectedFilename:String?=nil,expectedSave:URL?=nil,seconds:Int=10,
                                    activation:NativePanelReadinessActivation,
                                    _ readiness:@escaping (SavePickerObservation)->SavePickerReadinessResult)async throws{
        if activation == .observeOnly{
            try await waitForSavePickerReadiness(name,stage:stage,panel:panel,expectedPath:expectedPath,
                expectedDirectory:expectedDirectory,expectedFilename:expectedFilename,expectedSave:expectedSave,seconds:seconds){readiness($0)}
            return
        }
        var last=savePickerObservation(panel)
        let activated=await NativePanelActivationCoordinator.run(maxPolls:seconds*10,
            observe:{self.savePickerObservation(panel)},readiness:{readiness($0).ready},
            needsApplicationActivation:{!$0.applicationActive || !$0.frontmostIsHarness},
            needsPanelKey:{observation in
                guard observation.applicationActive,observation.frontmostIsHarness,
                      observation.visibleMainPanelCount==1,let main=observation.mainPanel else{return false}
                return main.visible&&main.attachedToHostWindow && !main.key
            },
            activateApplication:{
                NSApp.activate(ignoringOtherApps:true)
                return NSRunningApplication.current.activate(options:[.activateAllWindows,.activateIgnoringOtherApps])
            },makePanelKey:{panel.makeKey();return true},pause:{await self.pause(100)})
        last=activated.lastObservation ?? savePickerObservation(panel)
        let readinessResult=readiness(last)
        let diagnostic=persistNativePanelActivationDiagnostic(phase:"after_presentation",waitTarget:name,
                                           status:activated.status,observationCount:activated.observationCount,
                                           attempts:activated.attempts,deficiency:readinessResult.deficiency?.rawValue ?? "none",
                                           observation:last,panel:panel)
        if activated.ready{return}
        recordSavePickerDiagnostic(waitTarget:name,stage:stage,panel:panel,observation:last,result:readinessResult,
                                   expectedPath:expectedPath,expectedDirectory:expectedDirectory,expectedFilename:expectedFilename,
                                   expectedSave:expectedSave,panelActivation:diagnostic)
        throw HostError.unavailable("Timed out: "+name)
    }
}
