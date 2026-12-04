import AppKit
import Foundation
@testable import MavisoNative
import MavisoAcceptanceSupport

/// Secret-free, harness-presented export-directory panel preflight. It reuses the
/// exact common picker navigation/confirmation path without generation, model I/O,
/// product UI changes or NativeDialogs changes.
extension IntegrationVerifier{
    func runExportPickerPreflight()async throws{
        let approved=output.appendingPathComponent("approved-generated-export",isDirectory:true)
        try FileManager.default.createDirectory(at:approved,withIntermediateDirectories:true)
        guard let host=controller.window else{throw HostError.unavailable("Export panel preflight host missing")}

        // Exercise the R18 failure phase with real AppKit state: Finder owns the
        // foreground before the harness requests activation, and no panel exists yet.
        NSApp.deactivate()
        guard let external=NSRunningApplication.runningApplications(withBundleIdentifier:"com.apple.finder").first(where:{$0.processIdentifier != getpid()}) else{
            throw HostError.unavailable("Export panel preflight needs the running system Finder to establish real external frontmost ownership")
        }
        let externalActivationReturned=external.activate(options:[])
        try await wait("export pre-presentation preflight starts inactive",seconds:5){
            !NSApp.isActive && NSWorkspace.shared.frontmostApplication?.processIdentifier==external.processIdentifier
        }
        let beforePresentation=nativePanelPresentationObservation()
        guard activeNativePanel()==nil,
              !beforePresentation.applicationActive,
              !beforePresentation.frontmostIsHarness,
              beforePresentation.hostWindowVisible,
              !beforePresentation.hostWindowKey else{
            throw HostError.denied("Export panel preflight could not establish inactive, external-frontmost, visible non-key host state before presentation")
        }
        let beforePresentationDiagnostic:[String:Any]=[
            "applicationActive":beforePresentation.applicationActive,
            "externalActivationReturned":externalActivationReturned,
            "frontmostIsHarness":beforePresentation.frontmostIsHarness,
            "frontmostApplication":nativePanelFrontmostDiagnostic(),
            "hostWindowVisible":beforePresentation.hostWindowVisible,
            "hostWindowKey":beforePresentation.hostWindowKey,
            "panelClass":"none"
        ]
        try JSONSerialization.data(withJSONObject:beforePresentationDiagnostic,options:[.prettyPrinted,.sortedKeys])
            .write(to:output.appendingPathComponent("export-picker-before-presentation.json"),options:.atomic)
        try await prepareOwnedNativePanelPresentation()
        let afterPresentation=nativePanelPresentationObservation()
        let presentationActivationDiagnostic=lastNativePanelActivationDiagnostic ?? [:]
        guard afterPresentation.ready else{
            throw HostError.denied("Owned host did not recover strict foreground readiness before native panel presentation")
        }

        let panel=NSOpenPanel()
        panel.canChooseDirectories=true;panel.canChooseFiles=false;panel.allowsMultipleSelection=false
        panel.directoryURL=output
        defer{if panel.isVisible{panel.cancel(nil)}}
        var completed=false,response:NSApplication.ModalResponse = .cancel
        panel.beginSheetModal(for:host){result in
            Task{@MainActor in response=result;completed=true}
        }
        try await wait("export directory panel preflight appears"){self.activeNativePanel() === panel}

        // Reproduce the r10 application-inactive precondition against real AppKit,
        // not by changing SavePickerObservation or faking isKeyWindow. The normal
        // activation-enhanced navigation must recover from this actual state.
        NSApp.deactivate()
        let externalPanelActivationReturned=external.activate(options:[])
        try await wait("export directory panel preflight starts inactive",seconds:5){
            !NSApp.isActive && NSWorkspace.shared.frontmostApplication?.processIdentifier==external.processIdentifier
        }
        let before=savePickerObservation(panel)
        let beforeDiagnostic:[String:Any]=["applicationActive":before.applicationActive,
                                           "externalActivationReturned":externalPanelActivationReturned,
                                           "frontmostIsHarness":before.frontmostIsHarness,
                                           "frontmostApplication":nativePanelFrontmostDiagnostic(),
                                           "panelClass":savePickerWindowClass(panel),
                                           "panelVisible":before.mainPanel?.visible ?? false,
                                           "panelKey":before.mainPanel?.key ?? false,
                                           "panelOwned":before.mainPanel?.attachedToHostWindow ?? false]
        guard before.applicationActive==false,before.frontmostIsHarness==false,before.mainPanel?.visible==true,before.mainPanel?.key==false,before.mainPanel?.attachedToHostWindow==true else{
            throw HostError.denied("Export panel preflight could not establish its real inactive, non-key owned-panel precondition")
        }

        try await navigatePicker(panel,to:approved)
        try await waitForSavePickerReadiness("export directory panel preflight landed in approved directory",stage:.returnedToMainPanel,
                                             panel:panel,expectedDirectory:approved,seconds:10){
            SavePickerReadiness.landedDirectory($0,panelDirectory:panel.directoryURL,expectedDirectory:approved)
        }
        let after=savePickerObservation(panel)
        let activation=lastNativePanelActivationDiagnostic ?? [:]
        let directoryMatches=SavePickerReadiness.canonicalDirectory(panel.directoryURL ?? output)==SavePickerReadiness.canonicalDirectory(approved)
        let navigationReady=SavePickerReadiness.returnedToMainPanel(after).ready&&directoryMatches
        let evidence:[String:Any]=["beforeActivation":beforeDiagnostic,
                                   "beforePresentation":beforePresentationDiagnostic,
                                   "presentationActivation":presentationActivationDiagnostic,
                                   "afterPresentationActivation":["applicationActive":afterPresentation.applicationActive,
                                                                  "frontmostIsHarness":afterPresentation.frontmostIsHarness,
                                                                  "hostWindowVisible":afterPresentation.hostWindowVisible,
                                                                  "hostWindowKey":afterPresentation.hostWindowKey,
                                                                  "panelClass":"none"],
                                   "afterActivation":["applicationActive":after.applicationActive,
                                                       "frontmostIsHarness":after.frontmostIsHarness,
                                                       "panelVisible":after.mainPanel?.visible ?? false,
                                                       "panelKey":after.mainPanel?.key ?? false,
                                                       "panelOwned":after.mainPanel?.attachedToHostWindow ?? false],
                                   "activation":activation,"directoryMatches":directoryMatches,"panelClass":"open_panel"]
        try JSONSerialization.data(withJSONObject:evidence,options:[.prettyPrinted,.sortedKeys])
            .write(to:output.appendingPathComponent("export-picker-navigation-activation.json"))
        guard navigationReady else{throw HostError.denied("Export directory panel did not become active, owned, key and landed")}
        try await capture("export-directory-picker-preflight-ready")
        panel.directoryURL=approved
        try await confirmNativePanel(panel,captureScreenshots:false)
        try await wait("export directory panel preflight completion"){completed}
        let exact=panel.urls.contains(where:{AcceptancePath.matches($0,approved)})
        record("native export directory picker reactivates, navigates and grants the exact owned directory",
               completed&&response == .OK&&exact&&navigationReady&&afterPresentation.ready,
               "Real Finder foregrounding recovered the owned host before presentation; the separate owned panel reactivation retained strict readiness before Go-to-Folder and Return")
        guard completed,response == .OK,exact else{throw HostError.denied("Export directory preflight returned a different or cancelled grant")}
    }
}
