import Foundation
/// Acceptance-only predicate; this target is not linked into the product app.
public enum AcceptanceEvidence {
    public static func isInvalidModelRejection(job:[String:Any],before:Int,after:Int)->Bool{
        // Existing gate semantics, retained until the regression is observed RED.
        job["status"] as? String == "failed"
    }
}
