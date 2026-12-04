import Foundation
import CryptoKit
/// Acceptance-only predicate; this target is not linked into the product app.
public enum AcceptanceEvidence {
    public static func isInvalidModelRejection(job:[String:Any],before:Int,after:Int)->Bool{
        guard job["status"] as? String=="failed",before>=0,before<17,after==before+1,
              let error=job["error"] as? [String:Any],let code=error["code"] as? String,let status=error["httpStatus"] as? Int else{return false}
        return (code=="invalid_request" && status==400) || (code=="not_found" && status==404)
    }
    public static func officePreviewFailureDiagnostic(_ notice:String)->String?{
        let pattern = #"Office preview (?:version|convert) failed \(exit (?:[0-9]{1,3}|unknown); signal (?:SIG[A-Z0-9]{1,10}|none); (?:permission-denial-marker|unclassified-stderr|no-stderr)\)"#
        guard let range=notice.range(of:pattern,options:.regularExpression) else{return nil}
        return String(notice[range].prefix(240))
    }
    public static func hasSequentialHTTPTrace(_ events:[[String:Any]])->Bool{
        guard !events.isEmpty,events.count<=17 else{return false}
        return events.enumerated().allSatisfy{index,event in event["count"] as? Int==index+1 && event["maximum"] as? Int==17}
    }

    public static func generationRaceUnobservedOutcomeCounts(http:[[String:Any]],outcomes:[[String:Any]])->[Int]{
        let outcomeCounts=Set(outcomes.compactMap{$0["count"] as? Int})
        return http.compactMap{$0["count"] as? Int}.filter{!outcomeCounts.contains($0)}
    }

    public static func generationRaceInputSnapshotSHA256(_ snapshot:Any)->String?{
        guard JSONSerialization.isValidJSONObject(snapshot),let data=try? JSONSerialization.data(withJSONObject:snapshot,options:[.sortedKeys]) else{return nil}
        return SHA256.hash(data:data).map{String(format:"%02x",$0)}.joined()
    }

    public static func hasExactGenerationRaceLedger(http:[[String:Any]],outcomes:[[String:Any]],realNetworkRequests:Int,counts:[String:Any],scenarios:[String:Any])->Bool{
        let path="/compatible-mode/v1/chat/completions"
        let remote=["prior","cancelled","cancelRetry","duplicate","stale","fresh"]
        guard http.count==6,outcomes.count==6,realNetworkRequests==6,
              counts["generateTaskDispatches"] as? Int==7,
              counts["modelGenerationDispatches"] as? Int==6,
              counts["localPlanRegenerations"] as? Int==1,
              counts["observedModelHTTPDispatches"] as? Int==6,
              counts["cancelRequests"] as? Int==1,
              counts["maximumConcurrentGenerateStarts"] as? Int==1,
              counts["activeGenerateStarts"] as? Int==0,
              counts["injectedLateCompletions"] as? Int==2 else{return false}
        for (index,name) in remote.enumerated(){
            guard let request=http[safe:index],let outcome=outcomes[safe:index],
                  request["count"] as? Int==index+1,request["maximum"] as? Int==6,
                  request["method"] as? String=="POST",request["path"] as? String==path,
                  outcome["count"] as? Int==index+1,outcome["maximum"] as? Int==6,
                  outcome["method"] as? String=="POST",outcome["path"] as? String==path,
                  (outcome["elapsedMs"] as? Int ?? -1) >= 0,
                  let scenario=scenarios[name] as? [String:Any],
                  scenario["httpCount"] as? Int==index+1,scenario["httpDispatchDelta"] as? Int==1,
                  scenario["localPlan"] as? Bool==false,
                  let requestID=scenario["requestId"] as? String,!requestID.isEmpty,
                  let taskID=scenario["taskId"] as? String,!taskID.isEmpty,
                  scenario["taskStatus"] as? String==(name=="cancelled" ? "cancelled":"succeeded") else{return false}
            if name=="cancelled"{
                guard outcome["phase"] as? String=="transport_failure",outcome["httpStatus"] is NSNull,outcome["errorCategory"] as? String=="cancelled" else{return false}
            }else{
                guard outcome["phase"] as? String=="response_headers",
                      let status=outcome["httpStatus"] as? Int,(200..<300).contains(status),outcome["errorCategory"] is NSNull else{return false}
            }
        }
        guard let prior=scenarios["prior"] as? [String:Any],let cancelled=scenarios["cancelled"] as? [String:Any],
              let retry=scenarios["cancelRetry"] as? [String:Any],let duplicate=scenarios["duplicate"] as? [String:Any],
              let stale=scenarios["stale"] as? [String:Any],let fresh=scenarios["fresh"] as? [String:Any],
              let late=scenarios["lateCompletion"] as? [String:Any],let regenerated=scenarios["regenerated"] as? [String:Any],
              let priorRequest=prior["requestId"] as? String,let cancelledRequest=cancelled["requestId"] as? String,
              let cancelledTask=cancelled["taskId"] as? String,let retryRequest=retry["requestId"] as? String,
              let retryTask=retry["taskId"] as? String,let duplicateRequest=duplicate["requestId"] as? String,
              let staleRequest=stale["requestId"] as? String,let freshRequest=fresh["requestId"] as? String,
              let regeneratedRequest=regenerated["requestId"] as? String,
              Set([priorRequest,cancelledRequest,retryRequest,duplicateRequest,staleRequest,freshRequest]).count==6,
              cancelled["dispatchObservedBeforeCancel"] as? Bool==true,
              cancelled["previewRequestId"] as? String==priorRequest,
              cancelled["resultId"] is NSNull,
              let cancelledSnapshot=cancelled["inputSnapshotSHA256"] as? String,
              cancelledSnapshot.range(of:#"^[0-9a-f]{64}$"#,options:.regularExpression) != nil,
              retry["retryOfRequestId"] as? String==cancelledRequest,
              retry["retryOfTaskId"] as? String==cancelledTask,
              retryRequest != cancelledRequest,retryTask != cancelledTask,
              retry["inputVersion"] as? Int==cancelled["inputVersion"] as? Int,
              retry["inputSnapshotSHA256"] as? String==cancelledSnapshot,
              prior["resultId"] as? String==priorRequest,prior["previewRequestId"] as? String==priorRequest,
              retry["resultId"] as? String==retryRequest,retry["previewRequestId"] as? String==retryRequest,
              retry["preRetryPreviewRequestId"] as? String==priorRequest,
              retry["preRetryPriorTaskStatus"] as? String=="succeeded",
              retry["postRetryLatePreviewRequestId"] as? String==retryRequest,
              retry["postRetryLateTaskStatus"] as? String=="cancelled",
              duplicate["submissionAttempts"] as? Int==2,duplicate["taskDispatchDelta"] as? Int==1,
              duplicate["secondSubmissionHTTPDelta"] as? Int==0,duplicate["maximumConcurrentStarts"] as? Int==1,
              duplicate["resultId"] as? String==duplicateRequest,duplicate["previewRequestId"] as? String==duplicateRequest,
              stale["resultId"] as? String==staleRequest,stale["previewRequestId"] as? String==duplicateRequest,
              stale["previewStale"] as? Bool==true,
              fresh["resultId"] as? String==freshRequest,fresh["previewRequestId"] as? String==freshRequest,
              fresh["previewStale"] as? Bool==false,
              late["requestId"] as? String==cancelledRequest,late["taskId"] as? String==cancelledTask,
              late["httpDispatchDelta"] as? Int==0,late["injectionCount"] as? Int==2,
              late["persistedStatus"] as? String=="cancelled",late["postRetryRetainedPreviewRequestId"] as? String==retryRequest,
              regenerated["localPlan"] as? Bool==true,regenerated["taskStatus"] as? String=="succeeded",
              regenerated["taskDispatchDelta"] as? Int==1,regenerated["modelDispatchDelta"] as? Int==0,
              regenerated["httpDispatchDelta"] as? Int==0,regenerated["resultId"] as? String==regeneratedRequest,
              regenerated["previewRequestId"] as? String==regeneratedRequest else{return false}
        return true
    }

}

private extension Collection{
    subscript(safe index:Index)->Element?{indices.contains(index) ? self[index]:nil}
}
