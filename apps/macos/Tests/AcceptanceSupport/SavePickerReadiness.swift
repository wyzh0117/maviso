import ApplicationServices
import Foundation

/// Test support only: pure facts and predicates for a native save/open panel.
/// No predicate here reads or reports a path, filename or field value; the value
/// is used in memory for exact comparison and never embedded in diagnostics.
public enum SavePickerFocusTarget:String,Equatable{
    case filename="save_filename"
    case folderPath="go_to_folder_path"
    case search="search"
    case otherText="other_text"
    case other="other"
    case none="none"

    public init(accessibilityIdentifier:String?,role:String?){
        switch accessibilityIdentifier{
        case "saveAsNameTextField":self = .filename
        case "PathTextField":self = .folderPath
        case "Search":self = .search
        default:
            if role==kAXTextFieldRole as String || role==kAXTextAreaRole as String{self = .otherText}
            else if accessibilityIdentifier != nil{self = .other}
            else{self = .none}
        }
    }
}

public struct SavePickerPanelFacts:Equatable{
    public var windowNumber:Int
    public var visible:Bool
    public var key:Bool
    public var attachedToHostWindow:Bool
    public var attachedToMainPanel:Bool
    public init(windowNumber:Int,visible:Bool,key:Bool,attachedToHostWindow:Bool,attachedToMainPanel:Bool){
        self.windowNumber=windowNumber;self.visible=visible;self.key=key
        self.attachedToHostWindow=attachedToHostWindow;self.attachedToMainPanel=attachedToMainPanel
    }
}

public struct SavePickerFocusFacts:Equatable{
    public var target:SavePickerFocusTarget
    public var enabled:Bool
    public var value:String?
    public init(target:SavePickerFocusTarget,enabled:Bool,value:String?){
        self.target=target;self.enabled=enabled;self.value=value
    }
}

public struct SavePickerObservation:Equatable{
    public var applicationActive:Bool
    public var frontmostIsHarness:Bool
    public var hostWindowNumber:Int
    public var mainPanel:SavePickerPanelFacts?
    public var navigationSheet:SavePickerPanelFacts?
    public var focused:SavePickerFocusFacts
    public var visibleMainPanelCount:Int
    public var visibleNavigationSheetCount:Int
    public init(applicationActive:Bool,frontmostIsHarness:Bool,hostWindowNumber:Int,
                mainPanel:SavePickerPanelFacts?,navigationSheet:SavePickerPanelFacts?,
                focused:SavePickerFocusFacts,visibleMainPanelCount:Int,visibleNavigationSheetCount:Int){
        self.applicationActive=applicationActive;self.frontmostIsHarness=frontmostIsHarness
        self.hostWindowNumber=hostWindowNumber;self.mainPanel=mainPanel;self.navigationSheet=navigationSheet
        self.focused=focused;self.visibleMainPanelCount=visibleMainPanelCount
        self.visibleNavigationSheetCount=visibleNavigationSheetCount
    }
}

public enum SavePickerStage:String,Equatable{
    case mainPanel="main_panel"
    case goToFolder="go_to_folder"
    case pathCommitted="path_committed"
    case returnedToMainPanel="returned_to_main_panel"
    case filenameReady="filename_ready"
    case targetVerified="target_verified"
}

public enum SavePickerDeficiency:String,Equatable{
    case applicationNotActive
    case applicationNotFrontmost
    case mainPanelMissing
    case mainPanelNotVisible
    case mainPanelNotKey
    case mainPanelNotOwned
    case ambiguousMainPanel
    case navigationSheetMissing
    case navigationSheetNotVisible
    case navigationSheetNotKey
    case navigationSheetNotOwned
    case navigationSheetAmbiguous
    case navigationSheetStillVisible
    case pathFieldMissing
    case pathFieldNotFocused
    case pathFieldDisabled
    case pathValueMissing
    case pathValueMismatch
    case filenameFieldNotFocused
    case filenameFieldDisabled
    case filenameValueMismatch
    case targetDirectoryMismatch
    case targetFilenameMismatch
    case targetPathMismatch
}

public struct SavePickerReadinessResult:Equatable{
    public var ready:Bool
    public var deficiency:SavePickerDeficiency?
    public init(ready:Bool,deficiency:SavePickerDeficiency?=nil){
        self.ready=ready;self.deficiency=deficiency
    }
}

private func ready()->SavePickerReadinessResult{SavePickerReadinessResult(ready:true)}
private func blocked(_ deficiency:SavePickerDeficiency)->SavePickerReadinessResult{SavePickerReadinessResult(ready:false,deficiency:deficiency)}

public enum SavePickerReadiness{
    // Exact canonical paths are computed for comparison only; they are never
    // copied into a diagnostic. Standardization keeps a directory slash from
    // turning the correct destination into a false mismatch.
    public static func canonicalDirectory(_ url:URL)->String{
        url.standardizedFileURL.resolvingSymlinksInPath().standardizedFileURL.path
    }
    public static func canonicalPath(_ value:String)->String?{
        guard !value.isEmpty else{return nil}
        let url=URL(fileURLWithPath:value)
        guard url.isFileURL else{return nil}
        return url.resolvingSymlinksInPath().standardizedFileURL.path
    }
    private static func fileIdentity(_ url:URL)->(directory:String,filename:String){
        let standardized=url.standardizedFileURL
        return (canonicalDirectory(standardized.deletingLastPathComponent()),standardized.lastPathComponent)
    }

    public static func mainPanel(_ observation:SavePickerObservation)->SavePickerReadinessResult{
        guard observation.applicationActive else{return blocked(.applicationNotActive)}
        guard observation.frontmostIsHarness else{return blocked(.applicationNotFrontmost)}
        guard let main=observation.mainPanel else{return blocked(.mainPanelMissing)}
        guard observation.visibleMainPanelCount<=1 else{return blocked(.ambiguousMainPanel)}
        guard main.visible else{return blocked(.mainPanelNotVisible)}
        guard main.attachedToHostWindow else{return blocked(.mainPanelNotOwned)}
        guard main.key else{return blocked(.mainPanelNotKey)}
        return ready()
    }

    /// The Go-to-Folder child sheet is a separate native sheet attached to the
    /// save/open panel. It must be the key, the path field must own focus and
    /// the field must be enabled before any path character is posted.
    public static func goToFolder(_ observation:SavePickerObservation)->SavePickerReadinessResult{
        guard observation.applicationActive else{return blocked(.applicationNotActive)}
        guard observation.frontmostIsHarness else{return blocked(.applicationNotFrontmost)}
        guard let main=observation.mainPanel else{return blocked(.mainPanelMissing)}
        guard observation.visibleMainPanelCount<=1 else{return blocked(.ambiguousMainPanel)}
        guard main.visible else{return blocked(.mainPanelNotVisible)}
        guard main.attachedToHostWindow else{return blocked(.mainPanelNotOwned)}
        guard let navigation=observation.navigationSheet else{return blocked(.navigationSheetMissing)}
        guard observation.visibleNavigationSheetCount==1 else{return blocked(.navigationSheetAmbiguous)}
        guard navigation.visible else{return blocked(.navigationSheetNotVisible)}
        guard navigation.attachedToMainPanel else{return blocked(.navigationSheetNotOwned)}
        guard navigation.key else{return blocked(.navigationSheetNotKey)}
        guard observation.focused.target == .folderPath else{return blocked(.pathFieldNotFocused)}
        guard observation.focused.enabled else{return blocked(.pathFieldDisabled)}
        guard observation.focused.value != nil else{return blocked(.pathFieldMissing)}
        return ready()
    }

    public static func pathFieldCommitted(_ observation:SavePickerObservation,expectedPath:String)->SavePickerReadinessResult{
        let base=goToFolder(observation)
        guard base.ready else{return base}
        guard let value=observation.focused.value else{return blocked(.pathValueMissing)}
        guard let actual=canonicalPath(value),let expected=canonicalPath(expectedPath) else{return blocked(.pathValueMissing)}
        guard actual==expected else{return blocked(.pathValueMismatch)}
        return ready()
    }

    public static func returnedToMainPanel(_ observation:SavePickerObservation)->SavePickerReadinessResult{
        guard observation.applicationActive else{return blocked(.applicationNotActive)}
        guard observation.frontmostIsHarness else{return blocked(.applicationNotFrontmost)}
        guard let main=observation.mainPanel else{return blocked(.mainPanelMissing)}
        guard observation.visibleMainPanelCount<=1 else{return blocked(.ambiguousMainPanel)}
        guard main.visible else{return blocked(.mainPanelNotVisible)}
        guard main.attachedToHostWindow else{return blocked(.mainPanelNotOwned)}
        guard main.key else{return blocked(.mainPanelNotKey)}
        if let navigation=observation.navigationSheet,navigation.visible{return blocked(.navigationSheetStillVisible)}
        return ready()
    }

    /// After Go-to-Folder returns, prove the panel really landed in the reviewed
    /// directory before the harness assigns any programmatic directory value.
    public static func landedDirectory(_ observation:SavePickerObservation,panelDirectory:URL?,expectedDirectory:URL)->SavePickerReadinessResult{
        let base=returnedToMainPanel(observation)
        guard base.ready else{return base}
        guard let panelDirectory else{return blocked(.targetDirectoryMismatch)}
        guard canonicalDirectory(panelDirectory)==canonicalDirectory(expectedDirectory) else{return blocked(.targetDirectoryMismatch)}
        return ready()
    }

    public static func filenameField(_ observation:SavePickerObservation)->SavePickerReadinessResult{
        let base=returnedToMainPanel(observation)
        guard base.ready else{return base}
        guard observation.focused.target == .filename else{return blocked(.filenameFieldNotFocused)}
        guard observation.focused.enabled else{return blocked(.filenameFieldDisabled)}
        return ready()
    }

    public static func filenameFieldValue(_ observation:SavePickerObservation,expectedFilename:String)->SavePickerReadinessResult{
        let base=filenameField(observation)
        guard base.ready else{return base}
        guard let value=observation.focused.value,value==expectedFilename else{return blocked(.filenameValueMismatch)}
        return ready()
    }

    /// Pre-submit target contract: the reviewed save panel must still be key,
    /// the filename field must contain the exact reviewed name, and the panel's
    /// directory/URL identity must equal the expected owned output. A path in
    /// the filename field therefore cannot reach the save service.
    public static func saveTarget(_ observation:SavePickerObservation,panelDirectory:URL?,panelFilename:String,panelURL:URL?,
                                  filenameFieldValue:String?,expectedDirectory:URL,expectedFilename:String,expectedSave:URL)->SavePickerReadinessResult{
        let base=filenameField(observation)
        guard base.ready else{return base}
        guard let panelDirectory else{return blocked(.targetDirectoryMismatch)}
        guard canonicalDirectory(panelDirectory)==canonicalDirectory(expectedDirectory) else{return blocked(.targetDirectoryMismatch)}
        guard panelFilename==expectedFilename else{return blocked(.targetFilenameMismatch)}
        guard let filenameFieldValue,filenameFieldValue==expectedFilename else{return blocked(.targetFilenameMismatch)}
        guard let panelURL else{return blocked(.targetPathMismatch)}
        let actual=fileIdentity(panelURL),expected=fileIdentity(expectedSave)
        guard actual.directory==expected.directory,actual.filename==expected.filename else{return blocked(.targetPathMismatch)}
        return ready()
    }

    /// Pure equivalent of a bounded poll: iterate the observed states and only
    /// become ready when a state satisfies the contract. An exhausted sequence
    /// keeps the last observed deficiency, which is what the integration wait
    /// records on timeout.
    public static func sequence(_ observations:[SavePickerObservation],stage:SavePickerStage,expectedPath:String?=nil)->SavePickerReadinessResult{
        for observation in observations{
            let result=evaluate(observation,stage:stage,expectedPath:expectedPath)
            if result.ready{return result}
        }
        if let last=observations.last{return evaluate(last,stage:stage,expectedPath:expectedPath)}
        return blocked(.mainPanelMissing)
    }

    public static func evaluate(_ observation:SavePickerObservation,stage:SavePickerStage,expectedPath:String?=nil)->SavePickerReadinessResult{
        switch stage{
        case .mainPanel:return mainPanel(observation)
        case .goToFolder:return goToFolder(observation)
        case .pathCommitted:return pathFieldCommitted(observation,expectedPath:expectedPath ?? "")
        case .returnedToMainPanel:return returnedToMainPanel(observation)
        case .filenameReady:return filenameField(observation)
        case .targetVerified:return filenameField(observation)
        }
    }
}
