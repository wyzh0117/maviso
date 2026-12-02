import XCTest
import Darwin
import MavisoAcceptanceSupport

final class FormalPlanDiagnosisArtifactTests:XCTestCase{
    private func workspace()throws->(root:URL,output:URL,home:URL){
        let root=FileManager.default.temporaryDirectory.appendingPathComponent("maviso-plan-diagnosis-"+UUID().uuidString,isDirectory:true)
        let output=root.appendingPathComponent("output",isDirectory:true),home=output.appendingPathComponent("WorkerHome",isDirectory:true)
        try FileManager.default.createDirectory(at:home,withIntermediateDirectories:true,attributes:[.posixPermissions:0o700])
        return(root,output,home)
    }
    private func diagnosis(schema:String=FormalPlanDiagnosisArtifact.schema,code:String="unsupported_body")throws->Data{
        let object:[String:Any]=["schema":schema,"code":code,"firstFailure":["pageId":"page-decoded","pageIndex":4,"itemIndex":0,"raw":"EXAMPLE Definition &amp; Meaning - Merriam-Webster","normalized":"EXAMPLE Definition &amp; Meaning - Merriam-Webster","flags":["htmlEntities":true]]]
        return try JSONSerialization.data(withJSONObject:object,options:[.sortedKeys])
    }
    private func source(_ home:URL)->URL{home.appendingPathComponent(FormalPlanDiagnosisArtifact.fileName)}
    private func destination(_ output:URL)->URL{output.appendingPathComponent(FormalPlanDiagnosisArtifact.fileName)}
    private func writeActualNodeDiagnosis(_ mode:String,home:URL)throws{
        let repository=URL(fileURLWithPath:#filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        let probe=repository.appendingPathComponent("tests/fixtures/generation/plan-diagnosis-node-probe.ts")
        let process=Process(),errors=Pipe();process.executableURL=URL(fileURLWithPath:"/usr/bin/env")
        process.arguments=["node",probe.path,mode,home.path];process.standardError=errors
        try process.run();process.waitUntilExit()
        let detail=String(decoding:errors.fileHandleForReading.readDataToEndOfFile(),as:UTF8.self)
        XCTAssertEqual(process.terminationStatus,0,"offline Node \(mode) probe failed: \(detail)")
    }

    func testCopiesSupportedDiagnosisAsPrivateOrdinaryFile()throws{
        let(root,output,home)=try workspace();defer{try? FileManager.default.removeItem(at:root)}
        let bytes=try diagnosis();try bytes.write(to:source(home))
        XCTAssertEqual(try FormalPlanDiagnosisArtifact.copy(workerHome:home,output:output),.copied)
        XCTAssertEqual(try Data(contentsOf:destination(output)),bytes)
        XCTAssertEqual(try Data(contentsOf:source(home)),bytes,"the worker HOME source must remain intact for cleanup")
        let attributes=try FileManager.default.attributesOfItem(atPath:destination(output).path)
        XCTAssertEqual((attributes[.posixPermissions] as? NSNumber)?.intValue,0o600)
        XCTAssertEqual((attributes[.type] as? FileAttributeType),.typeRegular)
    }
    func testAbsentDiagnosisProducesNoArtifact()throws{
        let(root,output,home)=try workspace();defer{try? FileManager.default.removeItem(at:root)}
        XCTAssertEqual(try FormalPlanDiagnosisArtifact.copy(workerHome:home,output:output),.absent)
        XCTAssertFalse(FileManager.default.fileExists(atPath:destination(output).path))
    }
    func testRejectsSymlinkAndOversizedSourceWithoutCreatingDestination()throws{
        let(root,output,home)=try workspace();defer{try? FileManager.default.removeItem(at:root)}
        let outside=root.appendingPathComponent("outside.json");try diagnosis().write(to:outside)
        try FileManager.default.createSymbolicLink(at:source(home),withDestinationURL:outside)
        XCTAssertThrowsError(try FormalPlanDiagnosisArtifact.copy(workerHome:home,output:output))
        XCTAssertFalse(FileManager.default.fileExists(atPath:destination(output).path))
        try? FileManager.default.removeItem(at:source(home))
        let oversized=Data(repeating:0x20,count:Int(FormalPlanDiagnosisArtifact.maximumBytes)+1)
        try oversized.write(to:source(home))
        XCTAssertThrowsError(try FormalPlanDiagnosisArtifact.copy(workerHome:home,output:output))
        XCTAssertFalse(FileManager.default.fileExists(atPath:destination(output).path))
    }
    func testRejectsMalformedOrUnsupportedDiagnosis()throws{
        let(root,output,home)=try workspace();defer{try? FileManager.default.removeItem(at:root)}
        let isolatedSurrogate=Data(#"{"schema":"maviso.formal.plan-rejection.v1","code":"unsupported_body","firstFailure":{"pageId":"\ud800","pageIndex":0,"itemIndex":0}}"#.utf8)
        for data in [try diagnosis(code:"invalid_plan"),try diagnosis(schema:"other.schema"),Data("not json".utf8),isolatedSurrogate]{
            try data.write(to:source(home))
            XCTAssertThrowsError(try FormalPlanDiagnosisArtifact.copy(workerHome:home,output:output))
            XCTAssertFalse(FileManager.default.fileExists(atPath:destination(output).path))
        }
    }
    func testRejectsSymlinkedOutputRoot()throws{
        let(root,output,home)=try workspace();defer{try? FileManager.default.removeItem(at:root)}
        try diagnosis().write(to:source(home))
        let alias=root.appendingPathComponent("output-alias");try FileManager.default.createSymbolicLink(at:alias,withDestinationURL:output)
        XCTAssertThrowsError(try FormalPlanDiagnosisArtifact.copy(workerHome:home,output:alias))
        XCTAssertFalse(FileManager.default.fileExists(atPath:destination(output).path))
    }
    func testDoesNotOverwriteAnExistingDestination()throws{
        let(root,output,home)=try workspace();defer{try? FileManager.default.removeItem(at:root)}
        try diagnosis().write(to:source(home))
        let previous=Data("previous evidence".utf8);try previous.write(to:destination(output))
        XCTAssertThrowsError(try FormalPlanDiagnosisArtifact.copy(workerHome:home,output:output))
        XCTAssertEqual(try Data(contentsOf:destination(output)),previous)
    }
    func testCopiesActualNodeOrdinaryUnicodeDiagnosis()throws{
        let(root,output,home)=try workspace();defer{try? FileManager.default.removeItem(at:root)}
        try writeActualNodeDiagnosis("ordinary",home:home)
        XCTAssertEqual(try FormalPlanDiagnosisArtifact.copy(workerHome:home,output:output),.copied)
        let data=try Data(contentsOf:destination(output)),object=try XCTUnwrap(try JSONSerialization.jsonObject(with:data) as? [String:Any])
        XCTAssertLessThanOrEqual(data.count,Int(FormalPlanDiagnosisArtifact.maximumBytes));XCTAssertNotEqual(object["truncated"] as? Bool,true)
        let first=try XCTUnwrap(object["firstFailure"] as? [String:Any]),failures=try XCTUnwrap(object["allFailures"] as? [[String:Any]])
        XCTAssertEqual(first["raw"] as? String,String(repeating:"a",count:599)+"😀tail")
        XCTAssertEqual(failures.first?["raw"] as? String,String(repeating:"a",count:599)+"😀…[truncated]")
        XCTAssertEqual(failures.first?["rawTruncated"] as? Bool,true)
    }
    func testCopiesActualNodeSlimUnicodeDiagnosisAtByteLimitFallback()throws{
        let(root,output,home)=try workspace();defer{try? FileManager.default.removeItem(at:root)}
        try writeActualNodeDiagnosis("slim",home:home)
        XCTAssertEqual(try FormalPlanDiagnosisArtifact.copy(workerHome:home,output:output),.copied)
        let data=try Data(contentsOf:destination(output)),object=try XCTUnwrap(try JSONSerialization.jsonObject(with:data) as? [String:Any])
        XCTAssertLessThanOrEqual(data.count,Int(FormalPlanDiagnosisArtifact.maximumBytes));XCTAssertEqual(object["truncated"] as? Bool,true)
        let truncation=try XCTUnwrap(object["truncation"] as? [String:Any]),originalBytes=try XCTUnwrap(truncation["originalBytes"] as? NSNumber)
        XCTAssertGreaterThan(originalBytes.int64Value,Int64(FormalPlanDiagnosisArtifact.maximumBytes))
        let first=try XCTUnwrap(object["firstFailure"] as? [String:Any]),raw=try XCTUnwrap(first["raw"] as? String)
        XCTAssertTrue(raw.contains("😀"));XCTAssertEqual(first["rawTruncated"] as? Bool,true)
    }
    func testRejectsFIFOSourceWithoutWaitingForAWriter()throws{
        let(root,output,home)=try workspace();defer{try? FileManager.default.removeItem(at:root)}
        let fifo=source(home)
        XCTAssertEqual(Darwin.mkfifo(fifo.path,mode_t(S_IRUSR|S_IWUSR)),0)
        let started=ProcessInfo.processInfo.systemUptime
        XCTAssertThrowsError(try FormalPlanDiagnosisArtifact.copy(workerHome:home,output:output))
        XCTAssertLessThan(ProcessInfo.processInfo.systemUptime-started,0.2,"a FIFO source must be rejected without blocking")
        XCTAssertFalse(FileManager.default.fileExists(atPath:destination(output).path))
    }
}
