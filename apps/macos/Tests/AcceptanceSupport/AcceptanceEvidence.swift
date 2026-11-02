import Foundation
/// Acceptance-only predicate; this target is not linked into the product app.
public enum AcceptanceEvidence {
    public static func isInvalidModelRejection(job:[String:Any],before:Int,after:Int)->Bool{
        guard job["status"] as? String=="failed",before>=0,before<16,after==before+1,
              let error=job["error"] as? [String:Any],let code=error["code"] as? String,let status=error["httpStatus"] as? Int else{return false}
        return (code=="invalid_request" && status==400) || (code=="not_found" && status==404)
    }
    public static func officePreviewFailureDiagnostic(_ notice:String)->String?{
        let pattern = #"Office preview (?:version|convert) failed \(exit (?:[0-9]{1,3}|unknown); signal (?:SIG[A-Z0-9]{1,10}|none); (?:permission-denial-marker|unclassified-stderr|no-stderr)\)"#
        guard let range=notice.range(of:pattern,options:.regularExpression) else{return nil}
        return String(notice[range].prefix(240))
    }
    public static func hasSequentialHTTPTrace(_ events:[[String:Any]])->Bool{
        guard !events.isEmpty,events.count<=16 else{return false}
        return events.enumerated().allSatisfy{index,event in event["count"] as? Int==index+1 && event["maximum"] as? Int==16}
    }

}
