import XCTest
import MavisoAcceptanceSupport

@MainActor final class NativePanelActivationTests:XCTestCase{
    private func observation(appActive:Bool=false,frontmost:Bool=false,hostVisible:Bool=true,
                             panelVisible:Bool=true,panelOwned:Bool=true,panelKey:Bool=false)->SavePickerObservation{
        let main=SavePickerPanelFacts(windowNumber:202,visible:panelVisible,key:panelKey,
                                      attachedToHostWindow:panelOwned,attachedToMainPanel:false)
        return SavePickerObservation(applicationActive:appActive,frontmostIsHarness:frontmost,hostWindowNumber:101,
                                     mainPanel:main,navigationSheet:nil,
                                     focused:SavePickerFocusFacts(target:.filename,enabled:true,value:"synthetic.html"),
                                     visibleMainPanelCount:panelVisible ? 1:0,visibleNavigationSheetCount:0)
    }

    private func needsPanelKey(_ observation:SavePickerObservation)->Bool{
        guard observation.applicationActive,observation.frontmostIsHarness,
              observation.visibleMainPanelCount==1,let panel=observation.mainPanel else{return false}
        return panel.visible&&panel.attachedToHostWindow && !panel.key
    }

    func testInactiveVisibleNonKeyPanelBecomesReadyOnlyAfterRealActivationAndKeyRequests()async{
        var state=observation()
        var activationRequests=0,keyRequests=0
        let result=await NativePanelActivationCoordinator.run(maxPolls:5,
            observe:{state},
            readiness:{SavePickerReadiness.mainPanel($0).ready},
            needsApplicationActivation:{!$0.applicationActive || !$0.frontmostIsHarness},
            needsPanelKey:{self.needsPanelKey($0)},
            activateApplication:{
                activationRequests+=1
                state=self.observation(appActive:true,frontmost:true,panelKey:false)
                return true
            },
            makePanelKey:{
                keyRequests+=1
                state=self.observation(appActive:true,frontmost:true,panelKey:true)
                return true
            },pause:{})
        XCTAssertTrue(result.ready)
        XCTAssertEqual(result.observationCount,3)
        XCTAssertEqual(activationRequests,1)
        XCTAssertEqual(keyRequests,1)
        XCTAssertEqual(result.attempts.map(\.kind),[.application,.panelKey])
        XCTAssertTrue(SavePickerReadiness.mainPanel(result.lastObservation!).ready)
    }

    func testPresentationActivationIsRepeatedWhenPanelAppearsInactive()async{
        var presentation=NativePanelPresentationObservation(applicationActive:false,frontmostIsHarness:false,
                                                             hostWindowVisible:true,hostWindowKey:false)
        var activationRequests=0
        let before=await NativePanelActivationCoordinator.run(maxPolls:3,activationKind:.applicationAndHost,
            observe:{presentation},readiness:{$0.ready},
            needsApplicationActivation:{!$0.ready},needsPanelKey:{_ in false},
            activateApplication:{
                activationRequests+=1
                presentation=NativePanelPresentationObservation(applicationActive:true,frontmostIsHarness:true,
                                                                 hostWindowVisible:true,hostWindowKey:true)
                return true
            },makePanelKey:{false},pause:{})
        XCTAssertTrue(before.ready)
        XCTAssertEqual(activationRequests,1)
        XCTAssertEqual(before.attempts.map(\.kind),[.applicationAndHost])

        // Presenting the remote AppKit panel may be followed by an inactive/non-key state.
        // That is a new owned-panel phase and receives exactly one new activation request.
        var panel=observation()
        var panelKeyRequests=0
        let after=await NativePanelActivationCoordinator.run(maxPolls:4,
            observe:{panel},readiness:{SavePickerReadiness.mainPanel($0).ready},
            needsApplicationActivation:{!$0.applicationActive || !$0.frontmostIsHarness},
            needsPanelKey:{self.needsPanelKey($0)},
            activateApplication:{
                activationRequests+=1
                panel=self.observation(appActive:true,frontmost:true,panelKey:false)
                return true
            },makePanelKey:{
                panelKeyRequests+=1
                panel=self.observation(appActive:true,frontmost:true,panelKey:true)
                return true
            },pause:{})
        XCTAssertTrue(after.ready)
        XCTAssertEqual(activationRequests,2)
        XCTAssertEqual(panelKeyRequests,1)
    }

    func testPersistentExternalFrontmostTimesOutWithoutForgingPanelKey()async{
        var state=observation(appActive:true,frontmost:false,panelKey:false)
        var activationRequests=0,keyRequests=0
        let result=await NativePanelActivationCoordinator.run(maxPolls:4,
            observe:{state},readiness:{SavePickerReadiness.mainPanel($0).ready},
            needsApplicationActivation:{!$0.applicationActive || !$0.frontmostIsHarness},
            needsPanelKey:{self.needsPanelKey($0)},
            activateApplication:{
                activationRequests+=1
                // Simulate an external process continuously retaining frontmost ownership.
                state=self.observation(appActive:true,frontmost:false,panelKey:false)
                return true
            },makePanelKey:{keyRequests+=1;return true},pause:{})
        XCTAssertFalse(result.ready)
        XCTAssertEqual(result.status,.timedOut)
        XCTAssertEqual(result.observationCount,4)
        XCTAssertEqual(activationRequests,1,"one bounded phase attempt, not blind retry")
        XCTAssertEqual(keyRequests,0,"a non-frontmost app must never be treated as key-ready")
        XCTAssertEqual(SavePickerReadiness.mainPanel(result.lastObservation!).deficiency,.applicationNotFrontmost)
    }

    func testWrongOwnedPanelIsNeverPromotedToKeyByActivationPolicy()async{
        let state=observation(appActive:true,frontmost:true,panelOwned:false,panelKey:false)
        var keyRequests=0
        let result=await NativePanelActivationCoordinator.run(maxPolls:2,
            observe:{state},readiness:{SavePickerReadiness.mainPanel($0).ready},
            needsApplicationActivation:{!$0.applicationActive || !$0.frontmostIsHarness},
            needsPanelKey:{self.needsPanelKey($0)},
            activateApplication:{true},makePanelKey:{keyRequests+=1;return true},pause:{})
        XCTAssertFalse(result.ready)
        XCTAssertEqual(keyRequests,0)
        XCTAssertEqual(SavePickerReadiness.mainPanel(result.lastObservation!).deficiency,.mainPanelNotOwned)
    }
}
