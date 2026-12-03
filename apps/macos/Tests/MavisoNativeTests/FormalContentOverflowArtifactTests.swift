import XCTest
import Darwin
import MavisoAcceptanceSupport

final class FormalContentOverflowArtifactTests:XCTestCase{
    private func workspace()throws->(root:URL,output:URL,home:URL){
        let root=FileManager.default.temporaryDirectory.appendingPathComponent("maviso-content-overflow-"+UUID().uuidString,isDirectory:true)
        let output=root.appendingPathComponent("output",isDirectory:true),home=output.appendingPathComponent("WorkerHome",isDirectory:true)
        try FileManager.default.createDirectory(at:home,withIntermediateDirectories:true,attributes:[.posixPermissions:0o700])
        return(root,output,home)
    }
    private func diagnosis(schema:String=FormalContentOverflowArtifact.schema,code:String="content_overflow")throws->Data{
        let object:[String:Any]=["schema":schema,"code":code,"collection":["algorithm":"layoutPage.units.v1"],"guard":["version":"content-overflow.strict-guard.v1"],"firstFailure":["pageId":"page-a","pageIndex":0,"itemIndex":0,"kind":"text","projected":false,"y":1.4125,"measuredHeight":8.0,"availableBefore":5.2375,"endY":9.4125,"overflowBy":2.7625]]
        return try JSONSerialization.data(withJSONObject:object,options:[.sortedKeys])
    }
    private func source(_ home:URL)->URL{home.appendingPathComponent(FormalContentOverflowArtifact.fileName)}
    private func destination(_ output:URL)->URL{output.appendingPathComponent(FormalContentOverflowArtifact.fileName)}
    private func writeActualNodeDiagnosis(_ mode:String,home:URL)throws{
        let repository=URL(fileURLWithPath:#filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        let probe=repository.appendingPathComponent("tests/fixtures/generation/content-overflow-diagnosis-node-probe.ts")
        let process=Process(),errors=Pipe();process.executableURL=URL(fileURLWithPath:"/usr/bin/env");process.arguments=["node",probe.path,mode,home.path];process.standardError=errors
        try process.run();process.waitUntilExit();let detail=String(decoding:errors.fileHandleForReading.readDataToEndOfFile(),as:UTF8.self)
        XCTAssertEqual(process.terminationStatus,0,"offline Node \(mode) probe failed: \(detail)")
    }
    func testCopiesSupportedDiagnosisAsPrivateOrdinaryFile()throws{
        let(root,output,home)=try workspace();defer{try? FileManager.default.removeItem(at:root)};let bytes=try diagnosis();try bytes.write(to:source(home))
        XCTAssertEqual(try FormalContentOverflowArtifact.copy(workerHome:home,output:output),.copied);XCTAssertEqual(try Data(contentsOf:destination(output)),bytes);XCTAssertEqual(try Data(contentsOf:source(home)),bytes)
        let attributes=try FileManager.default.attributesOfItem(atPath:destination(output).path);XCTAssertEqual((attributes[.posixPermissions] as? NSNumber)?.intValue,0o600);XCTAssertEqual((attributes[.type] as? FileAttributeType),.typeRegular)
    }
    func testAbsentDiagnosisProducesNoArtifact()throws{
        let(root,output,home)=try workspace();defer{try? FileManager.default.removeItem(at:root)};XCTAssertEqual(try FormalContentOverflowArtifact.copy(workerHome:home,output:output),.absent);XCTAssertFalse(FileManager.default.fileExists(atPath:destination(output).path))
    }
    func testRejectsSymlinkOversizedAndEmptySources()throws{
        let(root,output,home)=try workspace();defer{try? FileManager.default.removeItem(at:root)};let outside=root.appendingPathComponent("outside.json");try diagnosis().write(to:outside);try FileManager.default.createSymbolicLink(at:source(home),withDestinationURL:outside)
        XCTAssertThrowsError(try FormalContentOverflowArtifact.copy(workerHome:home,output:output));XCTAssertFalse(FileManager.default.fileExists(atPath:destination(output).path));try FileManager.default.removeItem(at:source(home))
        try Data(repeating:0x20,count:Int(FormalContentOverflowArtifact.maximumBytes)+1).write(to:source(home));XCTAssertThrowsError(try FormalContentOverflowArtifact.copy(workerHome:home,output:output));try FileManager.default.removeItem(at:source(home));try Data().write(to:source(home));XCTAssertThrowsError(try FormalContentOverflowArtifact.copy(workerHome:home,output:output))
    }
    func testRejectsMalformedWrongSchemaCodeAndIsolatedSurrogate()throws{
        let(root,output,home)=try workspace();defer{try? FileManager.default.removeItem(at:root)}
        let isolated=Data(#"{"schema":"maviso.formal.content-overflow.v1","code":"content_overflow","collection":{"algorithm":"layoutPage.units.v1"},"guard":{"version":"content-overflow.strict-guard.v1"},"firstFailure":{"pageId":"\ud800","pageIndex":0,"itemIndex":0,"kind":"text","projected":false,"measuredHeight":8,"overflowBy":1}}"#.utf8)
        for data in [try diagnosis(code:"invalid_plan"),try diagnosis(schema:"other.schema"),Data("not json".utf8),isolated]{try data.write(to:source(home));XCTAssertThrowsError(try FormalContentOverflowArtifact.copy(workerHome:home,output:output));XCTAssertFalse(FileManager.default.fileExists(atPath:destination(output).path))}
    }
    func testRejectsSymlinkedRootsAndNeverOverwritesDestination()throws{
        let(root,output,home)=try workspace();defer{try? FileManager.default.removeItem(at:root)};try diagnosis().write(to:source(home));let alias=root.appendingPathComponent("output-alias");try FileManager.default.createSymbolicLink(at:alias,withDestinationURL:output)
        XCTAssertThrowsError(try FormalContentOverflowArtifact.copy(workerHome:home,output:alias));let previous=Data("previous evidence".utf8);try previous.write(to:destination(output));XCTAssertThrowsError(try FormalContentOverflowArtifact.copy(workerHome:home,output:output));XCTAssertEqual(try Data(contentsOf:destination(output)),previous)
    }
    func testRejectsSymlinkedHomeAndDestinationWithoutTouchingOutside()throws{
        let(root,output,home)=try workspace();defer{try? FileManager.default.removeItem(at:root)};try diagnosis().write(to:source(home))
        let homeAlias=root.appendingPathComponent("home-alias");try FileManager.default.createSymbolicLink(at:homeAlias,withDestinationURL:home);XCTAssertThrowsError(try FormalContentOverflowArtifact.copy(workerHome:homeAlias,output:output))
        let outside=root.appendingPathComponent("outside.json"),previous=Data("outside sentinel".utf8);try previous.write(to:outside);try FileManager.default.createSymbolicLink(at:destination(output),withDestinationURL:outside)
        XCTAssertThrowsError(try FormalContentOverflowArtifact.copy(workerHome:home,output:output));XCTAssertEqual(try Data(contentsOf:outside),previous)
    }
    func testRejectsFIFOSourceWithoutBlocking()throws{
        let(root,output,home)=try workspace();defer{try? FileManager.default.removeItem(at:root)};let fifo=source(home);XCTAssertEqual(Darwin.mkfifo(fifo.path,mode_t(S_IRUSR|S_IWUSR)),0);let started=ProcessInfo.processInfo.systemUptime
        XCTAssertThrowsError(try FormalContentOverflowArtifact.copy(workerHome:home,output:output));XCTAssertLessThan(ProcessInfo.processInfo.systemUptime-started,0.2);XCTAssertFalse(FileManager.default.fileExists(atPath:destination(output).path))
    }
    func testCopiesActualNodeUnicodeDiagnosis()throws{
        let(root,output,home)=try workspace();defer{try? FileManager.default.removeItem(at:root)};try writeActualNodeDiagnosis("ordinary",home:home);XCTAssertEqual(try FormalContentOverflowArtifact.copy(workerHome:home,output:output),.copied)
        let data=try Data(contentsOf:destination(output)),object=try XCTUnwrap(try JSONSerialization.jsonObject(with:data) as? [String:Any]);XCTAssertLessThanOrEqual(data.count,Int(FormalContentOverflowArtifact.maximumBytes));XCTAssertNotEqual(object["truncated"] as? Bool,true)
        let first=try XCTUnwrap(object["firstFailure"] as? [String:Any]),text=try XCTUnwrap(first["text"] as? [String:Any]);XCTAssertEqual(first["pageId"] as? String,"page-0");XCTAssertEqual(first["projected"] as? Bool,false);XCTAssertEqual(text["windowTruncated"] as? Bool,true);XCTAssertTrue((text["window"] as? String)?.contains("👨‍👩‍👧‍👦")==true)
        let pages=try XCTUnwrap(object["pages"] as? [[String:Any]]);XCTAssertEqual(pages.count,1)
    }
    func testCopiesActualNodeSlimFallbackAtByteLimit()throws{
        let(root,output,home)=try workspace();defer{try? FileManager.default.removeItem(at:root)};try writeActualNodeDiagnosis("slim",home:home);XCTAssertEqual(try FormalContentOverflowArtifact.copy(workerHome:home,output:output),.copied)
        let data=try Data(contentsOf:destination(output)),object=try XCTUnwrap(try JSONSerialization.jsonObject(with:data) as? [String:Any]);XCTAssertLessThanOrEqual(data.count,Int(FormalContentOverflowArtifact.maximumBytes));XCTAssertEqual(object["truncated"] as? Bool,true)
        let truncation=try XCTUnwrap(object["truncation"] as? [String:Any]),original=try XCTUnwrap(truncation["originalBytes"] as? NSNumber);XCTAssertGreaterThan(original.int64Value,Int64(FormalContentOverflowArtifact.maximumBytes));let first=try XCTUnwrap(object["firstFailure"] as? [String:Any]);XCTAssertEqual(first["pageId"] as? String,"page-0");XCTAssertNotNil(first["overflowBy"] as? NSNumber)
    }
}
