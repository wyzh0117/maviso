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
        for data in [try diagnosis(code:"invalid_plan"),try diagnosis(schema:"other.schema"),try Data("not json".utf8)]{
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
