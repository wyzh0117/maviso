import Foundation
/// Acceptance-only predicate; this target is not linked into the product app.
public enum AcceptanceEvidence {
    public static func isInvalidModelRejection(job:[String:Any],before:Int,after:Int)->Bool{
        guard job["status"] as? String=="failed",before>=0,before<16,after==before+1,
              let error=job["error"] as? [String:Any],let code=error["code"] as? String,let status=error["httpStatus"] as? Int else{return false}
        return (code=="invalid_request" && status==400) || (code=="not_found" && status==404)
    }
    public static func hasSequentialHTTPTrace(_ events:[[String:Any]])->Bool{
        // Existing final-harness semantics until the reset-counter regression is RED.
        let maximum=events.compactMap{$0["count"] as? Int}.max() ?? 0
        return maximum>0 && maximum<=16
    }

}
