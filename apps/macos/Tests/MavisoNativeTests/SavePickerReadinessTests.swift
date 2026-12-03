import XCTest
import MavisoAcceptanceSupport

final class SavePickerReadinessTests:XCTestCase{
    private let hostWindow=101,mainPanelWindow=202,navigationWindow=303

    private func observation(mainVisible:Bool=true,mainKey:Bool=true,mainOwned:Bool=true,
                             navigationVisible:Bool=false,navigationKey:Bool=false,navigationOwned:Bool=true,
                             focus:SavePickerFocusTarget = .filename,focusEnabled:Bool=true,
                             focusValue:String?="formal-roundtrip.html",
                             appActive:Bool=true,frontmost:Bool=true,
                             visibleMainPanels:Int=1,visibleNavigationSheets:Int?=nil)->SavePickerObservation{
        let main=SavePickerPanelFacts(windowNumber:mainPanelWindow,visible:mainVisible,key:mainKey,
                                      attachedToHostWindow:mainOwned,attachedToMainPanel:false)
        let navigation=navigationVisible ? SavePickerPanelFacts(windowNumber:navigationWindow,visible:true,key:navigationKey,
                                                                attachedToHostWindow:false,attachedToMainPanel:navigationOwned):nil
        return SavePickerObservation(applicationActive:appActive,frontmostIsHarness:frontmost,hostWindowNumber:hostWindow,mainPanel:main,navigationSheet:navigation,
                                     focused:SavePickerFocusFacts(target:focus,enabled:focusEnabled,value:focusValue),
                                     visibleMainPanelCount:visibleMainPanels,
                                     visibleNavigationSheetCount:visibleNavigationSheets ?? (navigationVisible ? 1:0))
    }

    /// The pre-fix activeNativePanel predicate: visible and attached to the host window.
    /// It deliberately ignores key-window ownership, matching ImportGate before this fix.
    private func legacyAppearancePredicate(_ observation:SavePickerObservation)->Bool{
        guard let main=observation.mainPanel else{return false}
        return main.visible&&main.attachedToHostWindow
    }

    func testLegacyVisibleAppearanceWouldProceedBeforeTheSavePanelBecomesKey(){
        let premature=observation(mainKey:false,focus:.filename,focusValue:"formal-roundtrip.html")
        XCTAssertTrue(legacyAppearancePredicate(premature),"the old visible+sheetParent check must accept this state")
        let readiness=SavePickerReadiness.mainPanel(premature)
        XCTAssertFalse(readiness.ready,"a visible but non-key save panel is not a safe navigation surface")
        XCTAssertEqual(readiness.deficiency,.mainPanelNotKey)
    }

    func testVisibleSavePanelWithoutGoToFolderNeverAuthorizesPathInput(){
        let missing=observation(navigationVisible:false,focus:.filename,focusValue:"formal-roundtrip.html")
        XCTAssertTrue(legacyAppearancePredicate(missing))
        let readiness=SavePickerReadiness.goToFolder(missing)
        XCTAssertFalse(readiness.ready,"the filename field is not the Go-to-Folder path field")
        XCTAssertEqual(readiness.deficiency,.navigationSheetMissing)
    }

    func testGoToFolderSheetVisibleButNotKeyNeverAuthorizesPathInput(){
        let notKey=observation(navigationVisible:true,navigationKey:false,focus:.folderPath,focusValue:"/tmp/owned/saved-synthetic")
        let readiness=SavePickerReadiness.goToFolder(notKey)
        XCTAssertFalse(readiness.ready)
        XCTAssertEqual(readiness.deficiency,.navigationSheetNotKey)
    }

    func testFilenameFocusCannotBeMistakenForTheGoToFolderPathField(){
        let wrongFocus=observation(navigationVisible:true,navigationKey:true,focus:.filename,focusValue:"/tmp/owned/saved-synthetic")
        let readiness=SavePickerReadiness.goToFolder(wrongFocus)
        XCTAssertFalse(readiness.ready,"typing the path into the filename field is the r8 regression")
        XCTAssertEqual(readiness.deficiency,.pathFieldNotFocused)
    }

    func testDisabledGoToFolderPathFieldNeverAuthorizesPathInput(){
        let disabled=observation(navigationVisible:true,navigationKey:true,focus:.folderPath,focusEnabled:false,focusValue:"/tmp/owned/saved-synthetic")
        let readiness=SavePickerReadiness.goToFolder(disabled)
        XCTAssertFalse(readiness.ready)
        XCTAssertEqual(readiness.deficiency,.pathFieldDisabled)
    }

    func testPathFieldMustContainExactExpectedPathBeforeSubmit(){
        let exact=observation(navigationVisible:true,navigationKey:true,focus:.folderPath,focusValue:"/tmp/owned/saved-synthetic")
        XCTAssertTrue(SavePickerReadiness.pathFieldCommitted(exact,expectedPath:"/tmp/owned/saved-synthetic").ready)
        let trailingSlash=observation(navigationVisible:true,navigationKey:true,focus:.folderPath,focusValue:"/tmp/owned/saved-synthetic/")
        XCTAssertTrue(SavePickerReadiness.pathFieldCommitted(trailingSlash,expectedPath:"/tmp/owned/saved-synthetic").ready,
                      "a directory slash is spelling, not a different path")
        let oneCharacterWrong=observation(navigationVisible:true,navigationKey:true,focus:.folderPath,focusValue:"/tmp/owned/saved-syntheti")
        let readiness=SavePickerReadiness.pathFieldCommitted(oneCharacterWrong,expectedPath:"/tmp/owned/saved-synthetic")
        XCTAssertFalse(readiness.ready)
        XCTAssertEqual(readiness.deficiency,.pathValueMismatch)
    }

    func testSaveTargetRequiresExactDirectoryFilenameAndURLBeforeReturn(){
        let directory=URL(fileURLWithPath:"/tmp/maviso-owned/saved-synthetic",isDirectory:true)
        let expected=directory.appendingPathComponent("formal-roundtrip.html")
        let readyObservation=observation(navigationVisible:false,focus:.filename,focusValue:"formal-roundtrip.html")
        func target(panelDirectory:URL?=directory,panelFilename:String="formal-roundtrip.html",panelURL:URL?=expected,
                    filenameFieldValue:String?="formal-roundtrip.html")->SavePickerReadinessResult{
            SavePickerReadiness.saveTarget(readyObservation,panelDirectory:panelDirectory,panelFilename:panelFilename,panelURL:panelURL,
                                           filenameFieldValue:filenameFieldValue,expectedDirectory:directory,
                                           expectedFilename:"formal-roundtrip.html",expectedSave:expected)
        }
        XCTAssertTrue(target().ready)
        XCTAssertTrue(SavePickerReadiness.landedDirectory(readyObservation,panelDirectory:directory,expectedDirectory:directory).ready)
        XCTAssertEqual(SavePickerReadiness.landedDirectory(readyObservation,panelDirectory:URL(fileURLWithPath:"/tmp/maviso-owned/other",isDirectory:true),expectedDirectory:directory).deficiency,.targetDirectoryMismatch)
        let wrongDirectory=target(panelDirectory:URL(fileURLWithPath:"/tmp/maviso-owned/approved-generated-export",isDirectory:true),
                                  panelURL:URL(fileURLWithPath:"/tmp/maviso-owned/approved-generated-export/formal-roundtrip.html"))
        XCTAssertFalse(wrongDirectory.ready)
        XCTAssertEqual(wrongDirectory.deficiency,.targetDirectoryMismatch)
        let wrongFilename=target(panelFilename:"roundtrip.html",panelURL:directory.appendingPathComponent("roundtrip.html"),filenameFieldValue:"roundtrip.html")
        XCTAssertFalse(wrongFilename.ready)
        XCTAssertEqual(wrongFilename.deficiency,.targetFilenameMismatch)
        let wrongURL=target(panelURL:URL(fileURLWithPath:"/tmp/maviso-owned/saved-synthetic/:Users:youngi:formal-roundtrip.html"))
        XCTAssertFalse(wrongURL.ready)
        XCTAssertEqual(wrongURL.deficiency,.targetPathMismatch)
    }

    func testNormalSavePickerSequenceReachesEveryStageInOrder(){
        let expectedPath="/tmp/owned/saved-synthetic"
        let main=observation(mainVisible:true,mainKey:true,focus:.filename,focusValue:"formal-roundtrip.html")
        XCTAssertTrue(SavePickerReadiness.mainPanel(main).ready)
        let folder=observation(navigationVisible:true,navigationKey:true,focus:.folderPath,focusValue:expectedPath)
        XCTAssertTrue(SavePickerReadiness.goToFolder(folder).ready)
        XCTAssertTrue(SavePickerReadiness.pathFieldCommitted(folder,expectedPath:expectedPath).ready)
        let returned=observation(navigationVisible:false,focus:.filename,focusValue:"formal-roundtrip.html")
        XCTAssertTrue(SavePickerReadiness.returnedToMainPanel(returned).ready)
        let directory=URL(fileURLWithPath:expectedPath,isDirectory:true)
        let expected=directory.appendingPathComponent("formal-roundtrip.html")
        XCTAssertTrue(SavePickerReadiness.saveTarget(returned,panelDirectory:directory,panelFilename:"formal-roundtrip.html",panelURL:expected,
                                                     filenameFieldValue:"formal-roundtrip.html",expectedDirectory:directory,
                                                     expectedFilename:"formal-roundtrip.html",expectedSave:expected).ready)
    }

    func testBoundedSequenceThatNeverBecomesReadyEndsInTimeoutDeficiency(){
        let expectedPath="/tmp/owned/saved-synthetic"
        let neverReady=[
            observation(mainKey:false,focus:.filename,focusValue:"formal-roundtrip.html"),
            observation(mainKey:false,focus:.search,focusValue:nil)
        ]
        let timedOut=SavePickerReadiness.sequence(neverReady,stage:.goToFolder,expectedPath:expectedPath)
        XCTAssertFalse(timedOut.ready,"a bounded wait over these observations must time out")
        XCTAssertEqual(timedOut.deficiency,.navigationSheetMissing)
        let eventuallyReady=neverReady+[observation(navigationVisible:true,navigationKey:true,focus:.folderPath,focusValue:expectedPath)]
        XCTAssertTrue(SavePickerReadiness.sequence(eventuallyReady,stage:.goToFolder,expectedPath:expectedPath).ready)
    }

    func testInactiveVisibleNonKeyPanelAlwaysExhaustsWaitOnlyPolling(){
        let blocked=observation(mainKey:false,appActive:false,frontmost:false)
        let result=SavePickerReadiness.sequence(Array(repeating:blocked,count:100),stage:.mainPanel)
        XCTAssertFalse(result.ready,"wait-only polling cannot change App activation or panel key ownership")
        XCTAssertEqual(result.deficiency,.applicationNotActive)
    }

    func testFocusClassificationRecognizesOnlyKnownPickerFields(){
        XCTAssertEqual(SavePickerFocusTarget(accessibilityIdentifier:"saveAsNameTextField",role:"AXTextField"),.filename)
        XCTAssertEqual(SavePickerFocusTarget(accessibilityIdentifier:"PathTextField",role:"AXTextField"),.folderPath)
        XCTAssertEqual(SavePickerFocusTarget(accessibilityIdentifier:"Search",role:"AXTextField"),.search)
        XCTAssertEqual(SavePickerFocusTarget(accessibilityIdentifier:"otherField",role:"AXTextField"),.otherText)
        XCTAssertEqual(SavePickerFocusTarget(accessibilityIdentifier:nil,role:"AXButton"),.none)
    }
}
