import XCTest
@testable import MavisoAcceptanceSupport
final class AcceptanceEvidenceTests:XCTestCase{
    private func failed(_ code:String,_ status:Int?=nil)->[String:Any]{var error:[String:Any]=["code":code];if let status{error["httpStatus"]=status};return ["status":"failed","error":error]}
    func testProviderRejectionRequiresNewActualHTTPAndMatching400Or404(){
        XCTAssertTrue(AcceptanceEvidence.isInvalidModelRejection(job:failed("invalid_request",400),before:8,after:9))
        XCTAssertTrue(AcceptanceEvidence.isInvalidModelRejection(job:failed("not_found",404),before:8,after:9))
        XCTAssertFalse(AcceptanceEvidence.isInvalidModelRejection(job:failed("acceptance_budget"),before:16,after:16))
        XCTAssertFalse(AcceptanceEvidence.isInvalidModelRejection(job:failed("network"),before:8,after:9))
        XCTAssertFalse(AcceptanceEvidence.isInvalidModelRejection(job:failed("invalid_request",400),before:8,after:8))
        XCTAssertFalse(AcceptanceEvidence.isInvalidModelRejection(job:failed("invalid_request",401),before:8,after:9))
        XCTAssertFalse(AcceptanceEvidence.isInvalidModelRejection(job:failed("not_found"),before:8,after:9))
        XCTAssertFalse(AcceptanceEvidence.isInvalidModelRejection(job:failed("invalid_request",400),before:8,after:10))
        XCTAssertTrue(AcceptanceEvidence.isInvalidModelRejection(job:failed("invalid_request",400),before:16,after:17))
        XCTAssertFalse(AcceptanceEvidence.isInvalidModelRejection(job:failed("invalid_request",400),before:17,after:18))
    }
    func testOfficePreviewFailureDiagnosticKeepsOnlyTheValidatedSafeEnvelope(){
        let raw="导入预览失败：Office preview convert failed (exit 71; signal none; permission-denial-marker) /Users/private/source.docx"
        XCTAssertEqual(AcceptanceEvidence.officePreviewFailureDiagnostic(raw),"Office preview convert failed (exit 71; signal none; permission-denial-marker)")
        XCTAssertNil(AcceptanceEvidence.officePreviewFailureDiagnostic("Office preview convert failed (exit 9999; signal none; no-stderr)"))
        XCTAssertNil(AcceptanceEvidence.officePreviewFailureDiagnostic("Office preview convert failed (exit 71; signal none; permission-denial-marker) /Users/private/source.docx".replacingOccurrences(of:"permission-denial-marker",with:"secret-token")))
    }
    func testHTTPBudgetEvidenceRejectsResetCountersGapsAndMissingLedger(){
        func events(_ counts:[Int])->[[String:Any]]{counts.map{["count":$0,"maximum":17]}}
        XCTAssertTrue(AcceptanceEvidence.hasSequentialHTTPTrace(events([1,2,3])))
        XCTAssertFalse(AcceptanceEvidence.hasSequentialHTTPTrace(events([1,2,1,2])))
        XCTAssertFalse(AcceptanceEvidence.hasSequentialHTTPTrace(events([1,3])))
        XCTAssertFalse(AcceptanceEvidence.hasSequentialHTTPTrace(events([])))
        XCTAssertTrue(AcceptanceEvidence.hasSequentialHTTPTrace(events(Array(1...17))))
        XCTAssertFalse(AcceptanceEvidence.hasSequentialHTTPTrace(events(Array(1...18))))
    }

    func testGenerationRaceRequiresSixOrderedBoundDispatchesAndRetrySemantics(){
        let snapshot:[String:Any] = ["version":9,"content":"cancel input"]
        let digest=AcceptanceEvidence.generationRaceInputSnapshotSHA256(snapshot)!
        let names=["prior","cancelled","cancelRetry","duplicate","stale","fresh"]
        let scenarios=Dictionary(uniqueKeysWithValues:names.enumerated().map{index,name in
            let requestID=name+"-request",taskID=name+"-task",cancelled=name=="cancelled"
            var value:[String:Any] = ["requestId":requestID,"taskId":taskID,"inputVersion":cancelled || name=="cancelRetry" ? 9:index+5,"localPlan":false,"httpCount":index+1,"httpDispatchDelta":1,"taskStatus":cancelled ? "cancelled":"succeeded","resultId":cancelled ? NSNull():requestID,"previewRequestId":cancelled ? "prior-request":requestID]
            if name=="cancelled"{value["dispatchObservedBeforeCancel"]=true;value["inputSnapshotSHA256"]=digest}
            if name=="cancelRetry"{value.merge(["retryOfRequestId":"cancelled-request","retryOfTaskId":"cancelled-task","preRetryPreviewRequestId":"prior-request","preRetryPriorTaskStatus":"succeeded","postRetryLatePreviewRequestId":requestID,"postRetryLateTaskStatus":"cancelled","inputSnapshotSHA256":digest]){_,new in new}}
            if name=="duplicate"{value.merge(["submissionAttempts":2,"taskDispatchDelta":1,"secondSubmissionHTTPDelta":0,"maximumConcurrentStarts":1]){_,new in new}}
            return(name,value)
        })
        var bound=scenarios
        bound["stale"]!["previewRequestId"]="duplicate-request"
        bound["stale"]!["previewStale"]=true
        bound["fresh"]!["previewStale"]=false
        bound["lateCompletion"]=["requestId":"cancelled-request","taskId":"cancelled-task","httpDispatchDelta":0,"injectionCount":2,"persistedStatus":"cancelled","postRetryRetainedPreviewRequestId":"cancelRetry-request"]
        bound["regenerated"]=["requestId":"regenerated-request","taskId":"regenerated-task","resultId":"regenerated-request","previewRequestId":"regenerated-request","localPlan":true,"taskStatus":"succeeded","taskDispatchDelta":1,"modelDispatchDelta":0,"httpDispatchDelta":0]
        let http=(1...6).map{["count":$0,"maximum":6,"method":"POST","path":"/compatible-mode/v1/chat/completions"] as [String:Any]}
        let outcomes=(1...6).map{count -> [String:Any] in
            ["count":count,"maximum":6,"method":"POST","path":"/compatible-mode/v1/chat/completions","phase":count==2 ? "transport_failure":"response_headers","httpStatus":count==2 ? NSNull():200 as Any,"errorCategory":count==2 ? "cancelled" as Any:NSNull(),"elapsedMs":count]
        }
        let counts:[String:Any] = ["generateTaskDispatches":7,"modelGenerationDispatches":6,"localPlanRegenerations":1,"observedModelHTTPDispatches":6,"cancelRequests":1,"injectedLateCompletions":2,"maximumConcurrentGenerateStarts":1,"activeGenerateStarts":0]
        XCTAssertEqual(AcceptanceEvidence.generationRaceInputSnapshotSHA256(snapshot),digest)
        XCTAssertTrue(AcceptanceEvidence.hasExactGenerationRaceLedger(http:http,outcomes:outcomes,realNetworkRequests:6,counts:counts,scenarios:bound))

        var shortHTTP=http;shortHTTP.removeLast()
        XCTAssertFalse(AcceptanceEvidence.hasExactGenerationRaceLedger(http:shortHTTP,outcomes:outcomes,realNetworkRequests:6,counts:counts,scenarios:bound))
        var missingDispatch=bound;var cancelled=missingDispatch["cancelled"]!;cancelled["dispatchObservedBeforeCancel"]=false;missingDispatch["cancelled"]=cancelled
        XCTAssertFalse(AcceptanceEvidence.hasExactGenerationRaceLedger(http:http,outcomes:outcomes,realNetworkRequests:6,counts:counts,scenarios:missingDispatch))
        var wrongSnapshot=bound;var retry=wrongSnapshot["cancelRetry"]!;retry["inputSnapshotSHA256"]=String(repeating:"0",count:64);wrongSnapshot["cancelRetry"]=retry
        XCTAssertFalse(AcceptanceEvidence.hasExactGenerationRaceLedger(http:http,outcomes:outcomes,realNetworkRequests:6,counts:counts,scenarios:wrongSnapshot))
        var localDispatch=bound;var regenerated=localDispatch["regenerated"]!;regenerated["httpDispatchDelta"]=1;localDispatch["regenerated"]=regenerated
        XCTAssertFalse(AcceptanceEvidence.hasExactGenerationRaceLedger(http:http,outcomes:outcomes,realNetworkRequests:6,counts:counts,scenarios:localDispatch))
    }

    func testGenerationRaceFailureCaptureListsDispatchesWithoutOutcomes(){
        let http=(1...5).map{["count":$0,"maximum":6,"method":"POST","path":"/compatible-mode/v1/chat/completions"] as [String:Any]}
        let outcomes=(1...4).map{["count":$0,"maximum":6,"method":"POST","path":"/compatible-mode/v1/chat/completions"] as [String:Any]}
        XCTAssertEqual(AcceptanceEvidence.generationRaceUnobservedOutcomeCounts(http:http,outcomes:outcomes),[5])
        XCTAssertEqual(AcceptanceEvidence.generationRaceUnobservedOutcomeCounts(http:Array(http.prefix(4)),outcomes:outcomes),[])
    }

}
