import Foundation

/// Test-support facts for activating the harness before an owned native panel is presented.
/// No window title, path, field value or other user content is represented here.
public struct NativePanelPresentationObservation:Equatable{
    public var applicationActive:Bool
    public var frontmostIsHarness:Bool
    public var hostWindowVisible:Bool
    public var hostWindowKey:Bool
    public init(applicationActive:Bool,frontmostIsHarness:Bool,hostWindowVisible:Bool,hostWindowKey:Bool){
        self.applicationActive=applicationActive;self.frontmostIsHarness=frontmostIsHarness
        self.hostWindowVisible=hostWindowVisible;self.hostWindowKey=hostWindowKey
    }
    public var ready:Bool{applicationActive&&frontmostIsHarness&&hostWindowVisible&&hostWindowKey}
}

public enum NativePanelActivationAttemptKind:String,Equatable{
    case applicationAndHost="application_and_host"
    case application="application"
    case panelKey="panel_key"
    case hostWindowKey="host_window_key"
}

public struct NativePanelActivationAttempt:Equatable{
    public var kind:NativePanelActivationAttemptKind
    public var poll:Int
    /// For NSRunningApplication.activate this is its Boolean return. For a void
    /// AppKit request it means only that the request was issued, never that key
    /// state was fabricated; readiness still requires a later real observation.
    public var requestReturned:Bool
    public init(kind:NativePanelActivationAttemptKind,poll:Int,requestReturned:Bool){
        self.kind=kind;self.poll=poll;self.requestReturned=requestReturned
    }
}

public enum NativePanelActivationStatus:String,Equatable{
    case ready
    case timedOut="timed_out"
}

public struct NativePanelActivationResult<Observation>{
    public var status:NativePanelActivationStatus
    public var observationCount:Int
    public var lastObservation:Observation?
    public var attempts:[NativePanelActivationAttempt]
    public var ready:Bool{status == .ready}
}

/// Narrow, deterministic bounded-wait engine used only by the integration harness.
/// The AppKit adapter supplies real observations and real activation requests. This
/// engine never changes an observation itself and cannot turn a request result into
/// readiness: only the injected strict readiness predicate can end the wait.
public enum NativePanelReadinessActivation{
    case observeOnly
    case activateOnce
}

public enum NativePanelActivationCoordinator{
    @MainActor public static func run<Observation>(
        maxPolls:Int,
        activationKind:NativePanelActivationAttemptKind = .application,
        retryApplicationActivationAtPoll:Int? = nil,
        observe:@MainActor ()async->Observation,
        readiness:@MainActor (Observation)->Bool,
        needsApplicationActivation:@MainActor (Observation)->Bool,
        needsPanelKey:@MainActor (Observation)->Bool,
        activateApplication:@MainActor ()async->Bool,
        makePanelKey:@MainActor ()async->Bool,
        pause:@MainActor ()async->Void
    )async->NativePanelActivationResult<Observation>{
        precondition(maxPolls>0,"Native panel activation requires a positive poll bound")
        if let retryApplicationActivationAtPoll{
            precondition(retryApplicationActivationAtPoll>1&&retryApplicationActivationAtPoll<=maxPolls,
                         "A bounded activation retry must follow the first poll and stay inside the poll budget")
        }
        var applicationActivationCount=0,didRequestPanelKey=false
        var attempts:[NativePanelActivationAttempt]=[]
        var last:Observation?
        for poll in 1...maxPolls{
            let current=await observe();last=current
            if readiness(current){
                return NativePanelActivationResult(status:.ready,observationCount:poll,lastObservation:current,attempts:attempts)
            }
            let shouldActivate=needsApplicationActivation(current) &&
                (applicationActivationCount==0 ||
                 (applicationActivationCount==1 && retryApplicationActivationAtPoll==poll))
            if shouldActivate{
                applicationActivationCount+=1
                let returned=await activateApplication()
                attempts.append(NativePanelActivationAttempt(kind:activationKind,poll:poll,requestReturned:returned))
            }else if !didRequestPanelKey&&needsPanelKey(current){
                didRequestPanelKey=true
                let returned=await makePanelKey()
                let kind:NativePanelActivationAttemptKind=activationKind == .applicationAndHost ? .hostWindowKey:.panelKey
                attempts.append(NativePanelActivationAttempt(kind:kind,poll:poll,requestReturned:returned))
            }
            if poll<maxPolls{await pause()}
        }
        return NativePanelActivationResult(status:.timedOut,observationCount:maxPolls,lastObservation:last,attempts:attempts)
    }
}
