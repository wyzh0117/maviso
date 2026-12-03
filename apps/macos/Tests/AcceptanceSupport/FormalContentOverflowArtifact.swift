import Foundation
import MavisoNative

/// Fixed content_overflow schema; all file I/O is shared with the approved plan
/// diagnosis copier rather than maintaining a second filesystem implementation.
public enum FormalContentOverflowArtifact{
    public static let fileName="content-overflow-diagnosis.json"
    public static let schema="maviso.formal.content-overflow.v1"
    public static let maximumBytes:UInt64=262144
    public typealias Outcome=FormalDiagnosisCopyOutcome

    public static func copy(workerHome:URL,output:URL)throws->Outcome{
        try FormalBoundedDiagnosisArtifact.copy(workerHome:workerHome,output:output,fileName:fileName,maximumBytes:maximumBytes,validate:validate)
    }
    private static func validate(_ data:Data)throws{
        guard let object=try? JSONSerialization.jsonObject(with:data) as? [String:Any],
              object["schema"] as? String==schema,object["code"] as? String=="content_overflow",
              let collection=object["collection"] as? [String:Any],collection["algorithm"] as? String=="layoutPage.units.v1",
              let guardObject=object["guard"] as? [String:Any],guardObject["version"] as? String=="content-overflow.strict-guard.v1",
              let first=object["firstFailure"] as? [String:Any],
              let pageId=first["pageId"] as? String,!pageId.isEmpty,
              first["pageIndex"] as? Int != nil,first["itemIndex"] as? Int != nil,
              let kind=first["kind"] as? String,["text","table","media"].contains(kind),
              first["projected"] as? Bool==false,
              first["measuredHeight"] as? NSNumber != nil,first["availableBefore"] as? NSNumber != nil,
              first["endY"] as? NSNumber != nil,first["overflowBy"] as? NSNumber != nil else{
            throw HostError.invalid("Formal content-overflow diagnosis has an unsupported schema or firstFailure")
        }
    }
}
