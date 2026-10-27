import Foundation
/// Acceptance-only predicate; this target is not linked into the product app.
public enum AcceptanceEvidence {
    public static func isInvalidModelRejection(job:[String:Any],before:Int,after:Int)->Bool{
        guard job["status"] as? String=="failed",before>=0,before<16,after==before+1,
              let error=job["error"] as? [String:Any],let code=error["code"] as? String,let status=error["httpStatus"] as? Int else{return false}
        return (code=="invalid_request" && status==400) || (code=="not_found" && status==404)
    }
    public static func hasSequentialHTTPTrace(_ events:[[String:Any]])->Bool{
        guard !events.isEmpty,events.count<=16 else{return false}
        return events.enumerated().allSatisfy{index,event in event["count"] as? Int==index+1 && event["maximum"] as? Int==16}
    }

}
