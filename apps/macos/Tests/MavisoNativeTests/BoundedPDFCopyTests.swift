import XCTest
@testable import MavisoNative

final class BoundedPDFCopyTests:XCTestCase {
    func testRejectsOversizedPDFBeforeCreatingDestination() throws {
        let root=FileManager.default.temporaryDirectory.appendingPathComponent("maviso-pdf-copy-\(UUID().uuidString)",isDirectory:true)
        try FileManager.default.createDirectory(at:root,withIntermediateDirectories:true)
        defer{try? FileManager.default.removeItem(at:root)}
        let source=root.appendingPathComponent("large.pdf"),destination=root.appendingPathComponent("preview.pdf")
        try Data([0x25,0x50,0x44,0x46]).write(to:source)
        let file=try FileHandle(forWritingTo:source);try file.truncate(atOffset:BoundedPDFCopy.maximumBytes+1);try file.close()
        XCTAssertThrowsError(try BoundedPDFCopy.copy(source:source,destination:destination))
        XCTAssertFalse(FileManager.default.fileExists(atPath:destination.path))
        XCTAssertEqual((try FileManager.default.attributesOfItem(atPath:source.path)[.size] as? NSNumber)?.uint64Value,BoundedPDFCopy.maximumBytes+1)
    }

    func testCopiesSmallSourceWithoutChangingIt() throws {
        let root=FileManager.default.temporaryDirectory.appendingPathComponent("maviso-pdf-copy-\(UUID().uuidString)",isDirectory:true)
        try FileManager.default.createDirectory(at:root,withIntermediateDirectories:true)
        defer{try? FileManager.default.removeItem(at:root)}
        let source=root.appendingPathComponent("source.pdf"),destination=root.appendingPathComponent("preview.pdf"),bytes=Data("synthetic preview source".utf8)
        try bytes.write(to:source)
        try BoundedPDFCopy.copy(source:source,destination:destination)
        XCTAssertEqual(try Data(contentsOf:destination),bytes)
        XCTAssertEqual(try Data(contentsOf:source),bytes)
        XCTAssertEqual((try FileManager.default.attributesOfItem(atPath:destination.path)[.posixPermissions] as? NSNumber)?.intValue,0o600)
    }

    func testRefusesSymlinkSourceAndDoesNotCreateDestination() throws {
        let root=FileManager.default.temporaryDirectory.appendingPathComponent("maviso-pdf-copy-\(UUID().uuidString)",isDirectory:true)
        try FileManager.default.createDirectory(at:root,withIntermediateDirectories:true)
        defer{try? FileManager.default.removeItem(at:root)}
        let original=root.appendingPathComponent("original.pdf"),link=root.appendingPathComponent("link.pdf"),destination=root.appendingPathComponent("preview.pdf")
        try Data("synthetic source".utf8).write(to:original)
        try FileManager.default.createSymbolicLink(at:link,withDestinationURL:original)
        XCTAssertThrowsError(try BoundedPDFCopy.copy(source:link,destination:destination))
        XCTAssertFalse(FileManager.default.fileExists(atPath:destination.path))
        XCTAssertEqual(try Data(contentsOf:original),Data("synthetic source".utf8))
    }

    func testExistingDestinationIsNeverTruncatedOrRemovedOnFailure() throws {
        let root=FileManager.default.temporaryDirectory.appendingPathComponent("maviso-pdf-copy-\(UUID().uuidString)",isDirectory:true)
        try FileManager.default.createDirectory(at:root,withIntermediateDirectories:true)
        defer{try? FileManager.default.removeItem(at:root)}
        let source=root.appendingPathComponent("source.pdf"),destination=root.appendingPathComponent("preview.pdf"),existing=Data("previous preview".utf8)
        try Data("new source".utf8).write(to:source)
        try existing.write(to:destination)
        XCTAssertThrowsError(try BoundedPDFCopy.copy(source:source,destination:destination))
        XCTAssertEqual(try Data(contentsOf:destination),existing)
        XCTAssertEqual(try Data(contentsOf:source),Data("new source".utf8))
    }

    func testFIFOIsRejectedWithoutWaitingForAWriter()throws{
        let root=FileManager.default.temporaryDirectory.appendingPathComponent("maviso-fifo-preview-"+UUID().uuidString,isDirectory:true)
        try FileManager.default.createDirectory(at:root,withIntermediateDirectories:true)
        defer{try? FileManager.default.removeItem(at:root)}
        let fifo=root.appendingPathComponent("blocked.pdf"),destination=root.appendingPathComponent("copy.pdf")
        XCTAssertEqual(Darwin.mkfifo(fifo.path,mode_t(S_IRUSR|S_IWUSR)),0)
        let path=fifo.path
        // Bound the old blocking implementation without hanging the test runner.
        DispatchQueue.global().asyncAfter(deadline:.now()+0.4){let fd=Darwin.open(path,O_WRONLY|O_NONBLOCK|O_CLOEXEC);if fd>=0{_ = Darwin.close(fd)}}
        let start=ProcessInfo.processInfo.systemUptime
        XCTAssertThrowsError(try BoundedPDFCopy.copy(source:fifo,destination:destination))
        XCTAssertLessThan(ProcessInfo.processInfo.systemUptime-start,0.2,"FIFO validation cannot wait for a writer on the native main actor")
        XCTAssertFalse(FileManager.default.fileExists(atPath:destination.path))
    }

}
