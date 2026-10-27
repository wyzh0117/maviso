import Foundation
import CryptoKit
import MavisoNative

extension IntegrationVerifier {
    func checkSanitizerBoundary()async throws{
        mark("real WebKit production sanitizer boundary")
        let directory=URL(fileURLWithPath:FileManager.default.currentDirectoryPath).appendingPathComponent("dist/native-acceptance")
        let bundle=try Data(contentsOf:directory.appendingPathComponent("sanitizer-probe.js"))
        let hashes=try Data(contentsOf:directory.appendingPathComponent("sanitizer-probe-hashes.json"))
        guard bundle.count<500_000,let script=String(data:bundle,encoding:.utf8),let expected=try JSONSerialization.jsonObject(with:hashes) as? [String:String],expected["dist/native-acceptance/sanitizer-probe.js"]==SHA256.hash(data:bundle).map({String(format:"%02x",$0)}).joined() else{throw HostError.invalid("Test-only sanitizer probe hash mismatch")}
        try hashes.write(to:output.appendingPathComponent("sanitizer-probe-hashes.json"))
        _=try await evaluate(controller.workspace,script+"\n;void 0")
        guard let json=try await evaluate(controller.workspace,"JSON.stringify(__mavisoSanitizerProbe.cases())") as? String,let data=json.data(using:.utf8),let result=try JSONSerialization.jsonObject(with:data) as? [String:Any],let cases=result["checks"] as? [[String:Any]],cases.count==4 else{throw HostError.invalid("Test-only sanitizer boundary did not return its real WebKit cases")}
        try data.write(to:output.appendingPathComponent("sanitizer-boundary.json"))
        for item in cases{record(item["name"] as? String ?? "Sanitizer boundary",item["passed"] as? Bool==true)}
        guard cases.allSatisfy({$0["passed"] as? Bool==true}) else{throw HostError.unavailable("Production inline image sanitizer boundary failed; exact stage outputs saved")}
    }
}
