import CryptoKit
import XCTest
import MavisoAcceptanceSupport

final class FormalExportSyncTests: XCTestCase {
    private let oldNotice = "已导出到 Maviso-aaaaaaaa"
    private let newNotice = "已导出到 Maviso-bbbbbbbb"
    private let requestID = "bbbbbbbb-1111-2222-3333-444444444444"
    private var destinationName: String { "Maviso-" + String(requestID.prefix(8)) }
    private let payloads: [(String, String)] = [
        ("document.pptx", "approved pptx bytes"),
        ("style-guide.md", "PPTX SHA-256 binds the exported file"),
        ("arranged.html", "<p>approved arranged bytes</p>"),
    ]

    private func digest(_ text: String) -> String {
        SHA256.hash(data: Data(text.utf8)).map { String(format: "%02x", $0) }.joined()
    }

    private func files(_ payloads: [(String, String)]) -> [FormalExportFile] {
        payloads.map { FormalExportFile(relativePath: $0.0, sha256: digest($0.1)) }
    }

    private func syntheticFiles(_ count: Int) -> [FormalExportFile] {
        (0..<count).map { FormalExportFile(relativePath: String(format: "file-%02d.bin", $0),
                                          sha256: digest("synthetic-\($0)")) }
    }

    private func temporaryRoot() throws -> URL {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent("maviso-export-sync-" + UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        return root
    }

    private func approvedDirectory(_ root: URL) throws -> URL {
        let approved = root.appendingPathComponent("approved-generated-export", isDirectory: true)
        try FileManager.default.createDirectory(at: approved, withIntermediateDirectories: true)
        return approved
    }

    private func write(_ payloads: [(String, String)], to destination: URL) throws {
        try FileManager.default.createDirectory(at: destination, withIntermediateDirectories: true)
        for payload in payloads {
            let file = destination.appendingPathComponent(payload.0)
            try FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
            try Data(payload.1.utf8).write(to: file)
        }
    }

    private func workerReceipt(files: Any? = nil, pathLabel: String? = nil) -> [String: Any] {
        ["pathLabel": pathLabel ?? destinationName, "files": files ?? payloads.count]
    }

    /// Seeds one previous export folder exactly like the r5 run-01 scene: the persistent
    /// notice still says the previous export succeeded while a new request is starting.
    private func seededScene() throws -> (root: URL, approved: URL, sync: FormalExportSync) {
        let root = try temporaryRoot()
        let approved = try approvedDirectory(root)
        try write([("arranged.html", "previous export bytes")], to: approved.appendingPathComponent("Maviso-aaaaaaaa"))
        let baseline = try FormalExportBaseline.capture(approvedDirectory: approved, noticeText: oldNotice)
        let sync = try FormalExportSync(approvedDirectory: approved, destinationName: destinationName,
                                        requestID: requestID, files: files(payloads), baseline: baseline)
        return (root, approved, sync)
    }

    @discardableResult
    private func completedSync() throws -> (root: URL, approved: URL, sync: FormalExportSync) {
        let root = try temporaryRoot()
        let approved = try approvedDirectory(root)
        try write([("arranged.html", "previous export bytes")], to: approved.appendingPathComponent("Maviso-aaaaaaaa"))
        let baseline = try FormalExportBaseline.capture(approvedDirectory: approved, noticeText: oldNotice)
        let sync = try FormalExportSync(approvedDirectory: approved, destinationName: destinationName,
                                        requestID: requestID, files: files(payloads), baseline: baseline)
        try write(payloads, to: approved.appendingPathComponent(destinationName))
        XCTAssertEqual(sync.poll(noticeText: oldNotice), .waiting(.fileStability))
        XCTAssertEqual(sync.poll(noticeText: oldNotice), .waiting(.workerReceipt))
        try sync.recordWorkerReceipt(requestID: requestID, response: workerReceipt())
        XCTAssertEqual(sync.poll(noticeText: oldNotice), .complete)
        return (root, approved, sync)
    }

    // A failed auxiliary notice read (nil) or an absent/empty notice is neutral evidence.
    // It must never turn an already successful destination into notice_changed_without_destination.
    func testAuxiliaryNoticeReadFailureAndEmptyNoticeAreNeutral() throws {
        let (root, _, sync) = try completedSync()
        defer { try? FileManager.default.removeItem(at: root) }

        sync.observeNotice(nil)
        XCTAssertEqual(sync.observation?.noticeState, .unknown,
                       "a failed auxiliary notice read must be neutral, not changed_without_destination")
        XCTAssertNoThrow(try sync.confirmAuxiliaryNotice())
        XCTAssertEqual(sync.poll(noticeText: nil), .complete,
                       "a nil notice must not block an export whose worker receipt and files already passed")

        sync.observeNotice("")
        XCTAssertEqual(sync.observation?.noticeState, .unknown)
        XCTAssertNoThrow(try sync.confirmAuxiliaryNotice())

        XCTAssertEqual(sync.poll(noticeText: newNotice), .complete)
        XCTAssertEqual(sync.observation?.noticeState, .associatedWithDestination)
        try sync.confirmAuxiliaryNotice()
    }

    // The baseline notice read can fail independently of the current read. A nil baseline
    // must remain unknown, not collapse to "", or a later stale notice becomes a false
    // notice_changed_without_destination after the worker and file checks already passed.
    func testUnknownBaselineNoticeStaysNeutralForEveryCurrentValue() throws {
        let root = try temporaryRoot()
        defer { try? FileManager.default.removeItem(at: root) }
        let approved = try approvedDirectory(root)
        let baseline = try FormalExportBaseline.capture(approvedDirectory: approved, noticeText: nil)
        XCTAssertNil(baseline.noticeText, "a failed pre-click notice read must stay nil")
        let sync = try FormalExportSync(approvedDirectory: approved, destinationName: destinationName,
                                        requestID: requestID, files: files(payloads), baseline: baseline)

        XCTAssertEqual(sync.poll(noticeText: oldNotice), .waiting(.newDestinationDirectory))
        XCTAssertEqual(sync.observation?.noticeState, .unknown,
                       "an unreadable baseline must stay neutral when the current notice is the stale one")
        XCTAssertNoThrow(try sync.confirmAuxiliaryNotice())

        XCTAssertEqual(sync.poll(noticeText: nil), .waiting(.newDestinationDirectory))
        XCTAssertEqual(sync.observation?.noticeState, .unknown)
        XCTAssertNoThrow(try sync.confirmAuxiliaryNotice())

        XCTAssertEqual(sync.poll(noticeText: newNotice), .waiting(.newDestinationDirectory))
        XCTAssertEqual(sync.observation?.noticeState, .unknown,
                       "an unreadable baseline stays neutral for any later current value")
        XCTAssertNoThrow(try sync.confirmAuxiliaryNotice())

        // Prove nil is not the same as a successful read that returned an empty baseline.
        // An empty baseline plus a non-empty stale notice remains a real change.
        let emptyBaseline = FormalExportBaseline(existingDirectories: [], fileCounts: [:], noticeText: "")
        let emptySync = try FormalExportSync(approvedDirectory: approved, destinationName: destinationName,
                                             requestID: requestID, files: files(payloads), baseline: emptyBaseline)
        XCTAssertEqual(emptySync.poll(noticeText: oldNotice), .waiting(.newDestinationDirectory))
        XCTAssertEqual(emptySync.observation?.noticeState, .changedWithoutDestination)
        XCTAssertThrowsError(try emptySync.confirmAuxiliaryNotice()) { error in
            XCTAssertEqual((error as? FormalExportSyncFailure)?.category, .noticeChangedWithoutDestination)
        }

        // The completion gate itself is unchanged: files, two stable polls, worker receipt
        // and the final SHA/count verification must still all pass with the old notice.
        try write(payloads, to: approved.appendingPathComponent(destinationName))
        XCTAssertEqual(sync.poll(noticeText: oldNotice), .waiting(.fileStability))
        XCTAssertEqual(sync.poll(noticeText: oldNotice), .waiting(.workerReceipt))
        try sync.recordWorkerReceipt(requestID: requestID, response: workerReceipt())
        XCTAssertEqual(sync.poll(noticeText: oldNotice), .complete)
        XCTAssertEqual(sync.observation?.noticeState, .unknown)
        XCTAssertNoThrow(try sync.confirmAuxiliaryNotice())
        let verified = try sync.verify()
        XCTAssertEqual(verified.count, payloads.count)
        XCTAssertEqual(verified.map(\.sha256), files(payloads).map(\.sha256))
    }

    // Green counterpart of the RED assertion that a stable file set alone completed the
    // wait. Completion now also requires this request's resolved worker success receipt.
    func testStableFilesWaitForThisExportsWorkerReceipt() throws {
        let (root, approved, sync) = try seededScene()
        defer { try? FileManager.default.removeItem(at: root) }
        try write(payloads, to: approved.appendingPathComponent(destinationName))

        XCTAssertEqual(sync.poll(noticeText: oldNotice), .waiting(.fileStability))
        XCTAssertEqual(sync.poll(noticeText: oldNotice), .waiting(.workerReceipt))
        XCTAssertNil(sync.workerReceipt)
        let missing = sync.timeoutFailure()
        XCTAssertEqual(missing.waitObject, .workerReceipt)
        XCTAssertEqual(missing.category, .workerReceiptMissing)
        XCTAssertThrowsError(try sync.verify()) { error in
            XCTAssertEqual((error as? FormalExportSyncFailure)?.category, .workerReceiptMissing)
        }

        try sync.recordWorkerReceipt(requestID: requestID, response: workerReceipt())
        XCTAssertEqual(sync.workerReceipt, FormalExportWorkerReceipt(requestID: requestID,
                                                                     destinationName: destinationName,
                                                                     fileCount: payloads.count))
        XCTAssertEqual(sync.poll(noticeText: oldNotice), .complete)
        XCTAssertEqual(try sync.verify().map(\.relativePath), payloads.map(\.0))
    }

    func testWorkerReceiptMustMatchRequestDestinationAndFileCount() throws {
        let (root, approved, sync) = try seededScene()
        defer { try? FileManager.default.removeItem(at: root) }
        try write(payloads, to: approved.appendingPathComponent(destinationName))
        XCTAssertEqual(sync.poll(noticeText: oldNotice), .waiting(.fileStability))
        XCTAssertEqual(sync.poll(noticeText: oldNotice), .waiting(.workerReceipt))

        XCTAssertThrowsError(try sync.recordWorkerReceipt(requestID: "cccccccc-1111-2222-3333-444444444444",
                                                          response: workerReceipt())) { error in
            XCTAssertEqual((error as? FormalExportSyncFailure)?.category, .workerReceiptMismatch)
        }
        XCTAssertThrowsError(try sync.recordWorkerReceipt(requestID: requestID,
                                                          response: workerReceipt(pathLabel: "Maviso-aaaaaaaa"))) { error in
            XCTAssertEqual((error as? FormalExportSyncFailure)?.category, .workerReceiptMismatch)
        }
        XCTAssertThrowsError(try sync.recordWorkerReceipt(requestID: requestID,
                                                          response: workerReceipt(files: payloads.count + 1))) { error in
            XCTAssertEqual((error as? FormalExportSyncFailure)?.category, .workerReceiptMismatch)
        }
        XCTAssertThrowsError(try sync.recordWorkerReceipt(requestID: requestID, response: [:])) { error in
            XCTAssertEqual((error as? FormalExportSyncFailure)?.category, .workerReceiptMismatch)
        }
        XCTAssertNil(sync.workerReceipt, "no rejected receipt may complete the export")
        XCTAssertEqual(sync.poll(noticeText: oldNotice), .waiting(.workerReceipt))

        // Worker JSON numbers can bridge as NSNumber; the accepted receipt still matches exactly.
        try sync.recordWorkerReceipt(requestID: requestID,
                                     response: ["pathLabel": destinationName, "files": NSNumber(value: payloads.count)])
        XCTAssertEqual(sync.poll(noticeText: oldNotice), .complete)
    }

    // RED: the pre-fix harness treated any notice containing "导出" as completion. The
    // previous export's persistent notice therefore completed the wait before the worker
    // had created this request's folder, and the immediate file read failed.
    func testStaleNoticeDoesNotCompleteAndTheWaitObservesThisExportsNewFiles() throws {
        let (root, approved, sync) = try seededScene()
        defer { try? FileManager.default.removeItem(at: root) }

        XCTAssertEqual(sync.baseline.existingDirectories, ["Maviso-aaaaaaaa"])
        XCTAssertEqual(sync.baseline.fileCounts["Maviso-aaaaaaaa"], 1)

        XCTAssertEqual(sync.poll(noticeText: oldNotice), .waiting(.newDestinationDirectory),
                       "an unchanged previous-export notice must not complete a new export")
        XCTAssertEqual(sync.observation?.noticeState, .unchanged)
        XCTAssertThrowsError(try sync.verify()) { error in
            XCTAssertEqual((error as? FormalExportSyncFailure)?.category, .directoryMissing)
        }

        let destination = approved.appendingPathComponent(destinationName, isDirectory: true)
        try FileManager.default.createDirectory(at: destination, withIntermediateDirectories: true)
        XCTAssertEqual(sync.poll(noticeText: oldNotice), .waiting(.expectedFileSet))
        XCTAssertEqual(sync.observation?.presentFileCount, 0)

        try Data(payloads[0].1.utf8).write(to: destination.appendingPathComponent(payloads[0].0))
        XCTAssertEqual(sync.poll(noticeText: oldNotice), .waiting(.expectedFileSet))
        XCTAssertEqual(sync.observation?.presentFileCount, 1)

        try write(Array(payloads.dropFirst()), to: destination)
        XCTAssertEqual(sync.poll(noticeText: oldNotice), .waiting(.fileStability),
                       "files that appeared only on this poll are not yet observed as stable")
        XCTAssertEqual(sync.poll(noticeText: oldNotice), .waiting(.workerReceipt))
        try sync.recordWorkerReceipt(requestID: requestID, response: workerReceipt())
        XCTAssertEqual(sync.poll(noticeText: oldNotice), .complete)

        try sync.confirmAuxiliaryNotice()
        let verified = try sync.verify()
        XCTAssertEqual(verified.map(\.relativePath), payloads.map(\.0))
        XCTAssertEqual(verified.map(\.sha256), files(payloads).map(\.sha256))

        XCTAssertEqual(sync.poll(noticeText: newNotice), .complete)
        XCTAssertEqual(sync.observation?.noticeState, .associatedWithDestination)
        try sync.confirmAuxiliaryNotice()
    }

    func testChangedNoticeMustIdentifyThisExport() throws {
        let (root, _, sync) = try completedSync()
        defer { try? FileManager.default.removeItem(at: root) }

        XCTAssertEqual(sync.poll(noticeText: newNotice), .complete)
        XCTAssertEqual(sync.observation?.noticeState, .associatedWithDestination)
        try sync.confirmAuxiliaryNotice()

        sync.observeNotice(newNotice)
        XCTAssertEqual(sync.observation?.noticeState, .associatedWithDestination)
        try sync.confirmAuxiliaryNotice()

        sync.observeNotice("导出失败，请检查目标文件夹。")
        XCTAssertEqual(sync.observation?.noticeState, .changedWithoutDestination)
        XCTAssertThrowsError(try sync.confirmAuxiliaryNotice()) { error in
            XCTAssertEqual((error as? FormalExportSyncFailure)?.category, .noticeChangedWithoutDestination)
        }
    }

    func testDestinationThatExistedBeforeTheClickIsRejectedInsteadOfReused() throws {
        let root = try temporaryRoot()
        defer { try? FileManager.default.removeItem(at: root) }
        let approved = try approvedDirectory(root)
        try write(payloads, to: approved.appendingPathComponent(destinationName))
        let baseline = try FormalExportBaseline.capture(approvedDirectory: approved, noticeText: oldNotice)
        XCTAssertThrowsError(try FormalExportSync(approvedDirectory: approved, destinationName: destinationName,
                                                  requestID: requestID, files: files(payloads), baseline: baseline)) { error in
            let failure = error as? FormalExportSyncFailure
            XCTAssertEqual(failure?.stage, .baseline)
            XCTAssertEqual(failure?.waitObject, .newDestinationDirectory)
            XCTAssertEqual(failure?.category, .destinationExistedBeforeExport)
        }
    }

    func testDestinationNameMustBeDerivedFromThisRequest() throws {
        let root = try temporaryRoot()
        defer { try? FileManager.default.removeItem(at: root) }
        let approved = try approvedDirectory(root)
        let baseline = try FormalExportBaseline.capture(approvedDirectory: approved, noticeText: oldNotice)
        XCTAssertThrowsError(try FormalExportSync(approvedDirectory: approved, destinationName: "Maviso-aaaaaaaa",
                                                  requestID: requestID, files: files(payloads), baseline: baseline)) { error in
            XCTAssertEqual((error as? FormalExportSyncFailure)?.category, .manifestInvalid)
        }
        XCTAssertThrowsError(try FormalExportFormatContract(format: "md")) { error in
            XCTAssertEqual((error as? FormalExportSyncFailure)?.category, .manifestInvalid)
        }
    }

    func testTimeoutFailureNamesTheStageWaitObjectAndMissingCategoryWithoutPaths() throws {
        let (root, approved, sync) = try seededScene()
        defer { try? FileManager.default.removeItem(at: root) }

        XCTAssertEqual(sync.poll(noticeText: oldNotice), .waiting(.newDestinationDirectory))
        let noDirectory = sync.timeoutFailure()
        XCTAssertEqual(noDirectory.stage, .wait)
        XCTAssertEqual(noDirectory.waitObject, .newDestinationDirectory)
        XCTAssertEqual(noDirectory.category, .directoryMissing)
        XCTAssertTrue(noDirectory.timedOut)
        XCTAssertEqual(noDirectory.expectedFileCount, payloads.count)
        XCTAssertEqual(noDirectory.presentFileCount, 0)
        let noDirectoryMessage = noDirectory.errorDescription ?? ""
        XCTAssertFalse(noDirectoryMessage.contains(approved.path))
        XCTAssertFalse(noDirectoryMessage.contains(destinationName))
        XCTAssertFalse(noDirectoryMessage.contains("maviso-export-sync"))

        let destination = approved.appendingPathComponent(destinationName, isDirectory: true)
        try write([payloads[0]], to: destination)
        XCTAssertEqual(sync.poll(noticeText: oldNotice), .waiting(.expectedFileSet))
        let missingFiles = sync.timeoutFailure()
        XCTAssertEqual(missingFiles.waitObject, .expectedFileSet)
        XCTAssertEqual(missingFiles.category, .fileMissing)
        XCTAssertEqual(missingFiles.presentFileCount, 1)

        try write(Array(payloads.dropFirst()), to: destination)
        XCTAssertEqual(sync.poll(noticeText: oldNotice), .waiting(.fileStability))
        let unstable = sync.timeoutFailure()
        XCTAssertEqual(unstable.waitObject, .fileStability)
        XCTAssertEqual(unstable.category, .fileUnstable)
        XCTAssertEqual(unstable.presentFileCount, payloads.count)
        XCTAssertEqual(unstable.stableFileCount, 1, "the file observed on the previous poll is already stable; the two new files are not")
        XCTAssertFalse((unstable.errorDescription ?? "").contains(approved.path))
    }

    func testVerificationRejectsChangedBytesMissingFilesAndSymlinkEscapes() throws {
        do {
            let (root, _, sync) = try completedSync()
            defer { try? FileManager.default.removeItem(at: root) }
            let file = sync.destinationDirectory.appendingPathComponent(payloads[0].0)
            try Data("bytes changed after the validated copy".utf8).write(to: file)
            XCTAssertThrowsError(try sync.verify()) { error in
                XCTAssertEqual((error as? FormalExportSyncFailure)?.category, .hashMismatch)
            }
        }

        do {
            let (root, _, sync) = try completedSync()
            defer { try? FileManager.default.removeItem(at: root) }
            try FileManager.default.removeItem(at: sync.destinationDirectory.appendingPathComponent(payloads[2].0))
            XCTAssertThrowsError(try sync.verify()) { error in
                XCTAssertEqual((error as? FormalExportSyncFailure)?.category, .fileMissing)
            }
        }

        do {
            let root = try temporaryRoot()
            defer { try? FileManager.default.removeItem(at: root) }
            let approved = try approvedDirectory(root)
            let outside = root.appendingPathComponent("outside.bin")
            try Data(payloads[2].1.utf8).write(to: outside)
            let baseline = try FormalExportBaseline.capture(approvedDirectory: approved, noticeText: oldNotice)
            let sync = try FormalExportSync(approvedDirectory: approved, destinationName: destinationName,
                                            requestID: requestID, files: files(payloads), baseline: baseline)
            let destination = approved.appendingPathComponent(destinationName, isDirectory: true)
            try write(payloads, to: destination)
            XCTAssertEqual(sync.poll(noticeText: oldNotice), .waiting(.fileStability))
            XCTAssertEqual(sync.poll(noticeText: oldNotice), .waiting(.workerReceipt))
            try sync.recordWorkerReceipt(requestID: requestID, response: workerReceipt())
            XCTAssertEqual(sync.poll(noticeText: oldNotice), .complete)
            let escaped = destination.appendingPathComponent(payloads[2].0)
            try FileManager.default.removeItem(at: escaped)
            try FileManager.default.createSymbolicLink(at: escaped, withDestinationURL: outside)
            XCTAssertThrowsError(try sync.verify()) { error in
                XCTAssertEqual((error as? FormalExportSyncFailure)?.category, .pathOutsideDestination)
            }
        }
    }

    func testVerificationRejectsExtraFilesInTheDestination() throws {
        let (root, _, sync) = try completedSync()
        defer { try? FileManager.default.removeItem(at: root) }
        try Data("not part of the validated output".utf8)
            .write(to: sync.destinationDirectory.appendingPathComponent("unexpected.txt"))
        XCTAssertThrowsError(try sync.verify()) { error in
            guard let failure = error as? FormalExportSyncFailure else { return XCTFail("wrong error type") }
            XCTAssertEqual(failure.category, .unexpectedFile)
            XCTAssertEqual(failure.actualFileCount, payloads.count + 1)
        }
    }

    func testManifestValidationRejectsTraversalAbsolutePathsDuplicatesAndMalformedHashes() throws {
        let requestID = "abc12345"
        let entries: [[String: Any]] = payloads.map { ["relativePath": "outputs/" + requestID + "/" + $0.0, "sha256": digest($0.1)] }
        let manifest = try FormalExportFile.manifest(from: entries, requestID: requestID)
        XCTAssertEqual(manifest.map(\.relativePath), payloads.map(\.0))

        let rejected: [[[String: Any]]] = [
            [["relativePath": "outputs/other/document.pptx", "sha256": digest("x")]],
            [["relativePath": "outputs/" + requestID + "/../escape", "sha256": digest("x")]],
            [["relativePath": "outputs/" + requestID + "//etc/passwd", "sha256": digest("x")]],
            [["relativePath": "outputs/" + requestID + "/document.pptx", "sha256": String(repeating: "0", count: 63)]],
            [["relativePath": "outputs/" + requestID + "/document.pptx", "sha256": "ABC"]],
            [["relativePath": "outputs/" + requestID + "/document.pptx", "sha256": digest("a")],
             ["relativePath": "outputs/" + requestID + "/document.pptx", "sha256": digest("b")]],
            [],
        ]
        for bad in rejected {
            XCTAssertThrowsError(try FormalExportFile.manifest(from: bad, requestID: requestID)) { error in
                XCTAssertEqual((error as? FormalExportSyncFailure)?.category, .manifestInvalid)
            }
        }
        XCTAssertThrowsError(try FormalExportFile.manifest(from: entries, requestID: "abc/12345")) { error in
            XCTAssertEqual((error as? FormalExportSyncFailure)?.category, .manifestInvalid)
        }
    }

    // The format counts are an external contract, not a function of the manifest length.
    // Missing, extra, duplicate and unknown-format manifests must fail deterministically.
    func testFormatContractsRequireExactManifestCounts() throws {
        let expected: [(String, Int)] = [("pptx", 16), ("docx", 15), ("pdf", 15), ("html", 14)]
        for (format, count) in expected {
            XCTAssertEqual(FormalExportFormatContract.expectedFileCount(for: format), count)
            let contract = try FormalExportFormatContract(format: format)
            XCTAssertEqual(contract.expectedFileCount, count)
            XCTAssertEqual(try contract.validateManifest(syntheticFiles(count)).count, count)
        }

        for (format, delta) in [("pptx", -1), ("docx", 1), ("pdf", -1), ("html", 1)] {
            let contract = try FormalExportFormatContract(format: format)
            let count = contract.expectedFileCount + delta
            XCTAssertThrowsError(try contract.validateManifest(syntheticFiles(count))) { error in
                XCTAssertEqual((error as? FormalExportSyncFailure)?.category, .fileCountMismatch)
            }
        }

        let root = try temporaryRoot()
        defer { try? FileManager.default.removeItem(at: root) }
        let approved = try approvedDirectory(root)
        let baseline = try FormalExportBaseline.capture(approvedDirectory: approved, noticeText: oldNotice)
        XCTAssertThrowsError(try FormalExportSync(approvedDirectory: approved, destinationName: destinationName,
                                                  requestID: requestID, files: syntheticFiles(15), baseline: baseline,
                                                  expectedFileCount: 16)) { error in
            XCTAssertEqual((error as? FormalExportSyncFailure)?.category, .fileCountMismatch)
        }

        XCTAssertThrowsError(try FormalExportFormatContract(format: "unknown")) { error in
            XCTAssertEqual((error as? FormalExportSyncFailure)?.category, .manifestInvalid)
        }
    }

    func testBaselineCaptureFailsClosedWhenApprovedPathIsNotADirectory() throws {
        let root = try temporaryRoot()
        defer { try? FileManager.default.removeItem(at: root) }
        let notDirectory = root.appendingPathComponent("approved-generated-export")
        try Data("a file cannot contain the previous export folders".utf8).write(to: notDirectory)
        XCTAssertThrowsError(try FormalExportBaseline.capture(approvedDirectory: notDirectory, noticeText: oldNotice)) { error in
            XCTAssertEqual((error as? FormalExportSyncFailure)?.category, .baselineUnreadable)
        }
    }

    func testCustomNSErrorBridgeKeepsANonZeroCodeAndPathFreeStructuredDiagnostic() throws {
        let failure = FormalExportSyncFailure(stage: .wait, waitObject: .expectedFileSet, category: .fileMissing,
                                             timedOut: true, expectedFileCount: 16, presentFileCount: 15,
                                             stableFileCount: 15, elapsedMilliseconds: 60_001, noticeState: .unchanged,
                                             actualFileCount: 15)
        let native = failure as NSError
        XCTAssertEqual(native.domain, FormalExportSyncFailure.domain)
        XCTAssertEqual(native.code, 4)
        XCTAssertNotEqual(native.code, 0, "export sync diagnostics must not collapse to errorCode 0")
        XCTAssertEqual(native.userInfo["stage"] as? String, "wait")
        XCTAssertEqual(native.userInfo["waitObject"] as? String, "expected_files")
        XCTAssertEqual(native.userInfo["failureCategory"] as? String, "missing_file")
        XCTAssertEqual(native.userInfo["timedOut"] as? Bool, true)
        XCTAssertEqual(native.userInfo["expectedFileCount"] as? Int, 16)
        XCTAssertEqual(native.userInfo["actualFileCount"] as? Int, 15)
        let text = String(data: try JSONSerialization.data(withJSONObject: failure.diagnostic), encoding: .utf8) ?? ""
        XCTAssertFalse(text.contains("/"))
        XCTAssertFalse(text.contains("Maviso-"))
    }
}
