import CryptoKit
import Foundation

/// Test-target only. Formal export completion is bound to one concrete export request
/// instead of the persistent workspace notice, which keeps the previous export's
/// "已导出到 …" text until the next report replaces it.
public struct FormalExportFile: Equatable, Sendable {
    public let relativePath: String
    public let sha256: String
    public init(relativePath: String, sha256: String) { self.relativePath = relativePath; self.sha256 = sha256 }

    /// Validates the validated-output manifest returned by the generation job and
    /// projects it onto the relative paths the worker writes below the export folder.
    public static func manifest(from entries: [[String: Any]], requestID: String) throws -> [FormalExportFile] {
        guard requestID.range(of: "^[A-Za-z0-9_-]{1,128}$", options: .regularExpression) != nil else {
            throw FormalExportSyncFailure.manifestInvalid()
        }
        let prefix = "outputs/" + requestID + "/"
        var files: [FormalExportFile] = []
        var seen: Set<String> = []
        for entry in entries {
            guard let path = entry["relativePath"] as? String, path.hasPrefix(prefix),
                  let sha256 = entry["sha256"] as? String else { throw FormalExportSyncFailure.manifestInvalid() }
            let relative = String(path.dropFirst(prefix.count))
            guard !relative.isEmpty, !relative.hasPrefix("/"), !relative.contains("\\"), !relative.contains("\0"),
                  !relative.split(separator: "/", omittingEmptySubsequences: false).contains(".."),
                  sha256.range(of: "^[0-9a-f]{64}$", options: .regularExpression) != nil,
                  seen.insert(relative).inserted else { throw FormalExportSyncFailure.manifestInvalid() }
            files.append(FormalExportFile(relativePath: relative, sha256: sha256))
        }
        guard !files.isEmpty else { throw FormalExportSyncFailure.manifestInvalid() }
        return files
    }
}

/// The validated outputs for the six-page formal plans are fixed by format. These
/// counts are the independent contract: they are asserted against the manifest and
/// then against the files actually enumerated in the export folder, so a manifest
/// cannot prove itself by its own length.
public struct FormalExportFormatContract: Equatable, Sendable {
    public static let expectedFileCounts: [String: Int] = ["pptx": 16, "docx": 15, "pdf": 15, "html": 14]
    public let format: String
    public let expectedFileCount: Int

    public init(format: String) throws {
        guard let count = Self.expectedFileCounts[format] else { throw FormalExportSyncFailure.manifestInvalid() }
        self.format = format
        self.expectedFileCount = count
    }

    public static func expectedFileCount(for format: String) -> Int? { expectedFileCounts[format] }

    /// Asserts the manifest length against the format contract before any bytes are trusted.
    @discardableResult
    public func validateManifest(_ files: [FormalExportFile]) throws -> [FormalExportFile] {
        guard files.count == expectedFileCount else {
            throw FormalExportSyncFailure(stage: .manifest, waitObject: .verification, category: .fileCountMismatch,
                                          timedOut: false, expectedFileCount: expectedFileCount,
                                          presentFileCount: files.count)
        }
        return files
    }
}

/// Snapshot taken immediately before the export click: the export folders the owned
/// destination already contained, their ordinary-file counts, and the notice text.
/// The folder for this request must not exist in this snapshot.
public struct FormalExportBaseline: Sendable {
    public let existingDirectories: Set<String>
    public let fileCounts: [String: Int]
    public let noticeText: String?

    public init(existingDirectories: Set<String>, fileCounts: [String: Int], noticeText: String?) {
        self.existingDirectories = existingDirectories
        self.fileCounts = fileCounts
        self.noticeText = noticeText
    }

    public static func capture(approvedDirectory: URL, noticeText: String?) throws -> FormalExportBaseline {
        let manager = FileManager.default
        var isDirectory: ObjCBool = false
        var directories: Set<String> = []
        var counts: [String: Int] = [:]
        if manager.fileExists(atPath: approvedDirectory.path, isDirectory: &isDirectory) {
            guard isDirectory.boolValue else { throw FormalExportSyncFailure.baselineUnreadable() }
            let children: [URL]
            do { children = try manager.contentsOfDirectory(at: approvedDirectory, includingPropertiesForKeys: [.isDirectoryKey], options: []) }
            catch { throw FormalExportSyncFailure.baselineUnreadable() }
            for child in children {
                let values: URLResourceValues
                do { values = try child.resourceValues(forKeys: [.isDirectoryKey]) }
                catch { throw FormalExportSyncFailure.baselineUnreadable() }
                guard values.isDirectory == true else { continue }
                directories.insert(child.lastPathComponent)
                let names: [String]
                do { names = try manager.contentsOfDirectory(atPath: child.path) }
                catch { throw FormalExportSyncFailure.baselineUnreadable() }
                counts[child.lastPathComponent] = names.filter { name in
                    var childIsDirectory: ObjCBool = false
                    return manager.fileExists(atPath: child.appendingPathComponent(name).path, isDirectory: &childIsDirectory) && !childIsDirectory.boolValue
                }.count
            }
        }
        return FormalExportBaseline(existingDirectories: directories, fileCounts: counts, noticeText: noticeText)
    }
}

public enum FormalExportStage: String, Sendable {
    case baseline
    case manifest
    case wait
    case verify
}

public enum FormalExportWaitObject: String, Sendable {
    case newDestinationDirectory = "new_export_directory"
    case expectedFileSet = "expected_files"
    case fileStability = "file_stability"
    case workerReceipt = "worker_receipt"
    case exportNotice = "export_notice"
    case verification = "verification"
}

public enum FormalExportFailureCategory: String, Sendable {
    case manifestInvalid = "manifest_invalid"
    case destinationExistedBeforeExport = "destination_existed_before_export"
    case directoryMissing = "missing_directory"
    case fileMissing = "missing_file"
    case fileUnstable = "file_unstable"
    case hashMismatch = "hash_mismatch"
    case pathOutsideDestination = "path_outside_destination"
    case noticeChangedWithoutDestination = "notice_changed_without_destination"
    case workerReceiptMissing = "worker_receipt_missing"
    case workerReceiptMismatch = "worker_receipt_mismatch"
    case fileCountMismatch = "file_count_mismatch"
    case unexpectedFile = "unexpected_file"
    case baselineUnreadable = "baseline_unreadable"
}

public enum FormalExportNoticeState: String, Sendable {
    case absent
    case unknown
    case unchanged
    case associatedWithDestination = "associated_with_destination"
    case changedWithoutDestination = "changed_without_destination"

    init(baseline: String?, current: String?, destinationName: String) {
        // A failed pre-click read is not the same as a successful read that returned "".
        // Once the baseline is unknown, every later current value is neutral auxiliary
        // evidence and must never turn a successful destination into a false change failure.
        guard let rawBaseline = baseline else { self = .unknown; return }
        let baselineText = rawBaseline.trimmingCharacters(in: .whitespacesAndNewlines)
        // A failed current read is also neutral evidence.
        guard let rawCurrent = current else { self = .unknown; return }
        let currentText = rawCurrent.trimmingCharacters(in: .whitespacesAndNewlines)
        if currentText.isEmpty { self = baselineText.isEmpty ? .absent : .unknown }
        else if currentText == baselineText { self = .unchanged }
        else if currentText.contains(destinationName) { self = .associatedWithDestination }
        else { self = .changedWithoutDestination }
    }
}

public enum FormalExportCompletion: Equatable, Sendable {
    case waiting(FormalExportWaitObject)
    case complete
    public var isComplete: Bool { self == .complete }
    public var waitObject: FormalExportWaitObject { switch self { case .waiting(let value): return value; case .complete: return .verification } }
}

public struct FormalExportObservation: Equatable, Sendable {
    public let destinationPresent: Bool
    public let expectedFileCount: Int
    public let presentFileCount: Int
    public let stableFileCount: Int
    public let noticeState: FormalExportNoticeState
}

/// Sanitized, path-free export-sync failure. It conforms to CustomNSError so the
/// NSError bridge keeps a non-zero code and user info instead of the generic
/// errorCode 0 that a bridged plain Swift enum produced.
public struct FormalExportSyncFailure: Error, LocalizedError, CustomNSError, Sendable {
    public static let domain = "MavisoFormalExportSyncErrorDomain"
    public let stage: FormalExportStage
    public let waitObject: FormalExportWaitObject
    public let category: FormalExportFailureCategory
    public let timedOut: Bool
    public let expectedFileCount: Int
    public let presentFileCount: Int
    public let stableFileCount: Int
    public let elapsedMilliseconds: Int
    public let noticeState: FormalExportNoticeState
    public let actualFileCount: Int

    public init(stage: FormalExportStage, waitObject: FormalExportWaitObject, category: FormalExportFailureCategory,
                timedOut: Bool, expectedFileCount: Int = 0, presentFileCount: Int = 0, stableFileCount: Int = 0,
                elapsedMilliseconds: Int = 0, noticeState: FormalExportNoticeState = .absent,
                actualFileCount: Int = 0) {
        self.stage = stage
        self.waitObject = waitObject
        self.category = category
        self.timedOut = timedOut
        self.expectedFileCount = expectedFileCount
        self.presentFileCount = presentFileCount
        self.stableFileCount = stableFileCount
        self.elapsedMilliseconds = elapsedMilliseconds
        self.noticeState = noticeState
        self.actualFileCount = actualFileCount
    }

    public static func manifestInvalid() -> FormalExportSyncFailure {
        FormalExportSyncFailure(stage: .manifest, waitObject: .verification, category: .manifestInvalid, timedOut: false)
    }

    public static func baselineUnreadable() -> FormalExportSyncFailure {
        FormalExportSyncFailure(stage: .baseline, waitObject: .verification, category: .baselineUnreadable, timedOut: false)
    }

    /// Deliberately excludes absolute paths, file names and notice text: only the
    /// stage, the bounded wait object, the missing/unstable/hash category and counts.
    public var errorDescription: String? {
        "Export sync failed at \(stage.rawValue) (wait: \(waitObject.rawValue), category: \(category.rawValue), "
            + "timedOut: \(timedOut), expectedFiles: \(expectedFileCount), presentFiles: \(presentFileCount), "
            + "stableFiles: \(stableFileCount), actualFiles: \(actualFileCount))"
    }

    public static var errorDomain: String { domain }

    public var errorCode: Int {
        switch category {
        case .manifestInvalid: return 1
        case .destinationExistedBeforeExport: return 2
        case .directoryMissing: return 3
        case .fileMissing: return 4
        case .fileUnstable: return 5
        case .hashMismatch: return 6
        case .pathOutsideDestination: return 7
        case .noticeChangedWithoutDestination: return 8
        case .workerReceiptMissing: return 9
        case .workerReceiptMismatch: return 10
        case .fileCountMismatch: return 11
        case .unexpectedFile: return 12
        case .baselineUnreadable: return 13
        }
    }

    public var diagnostic: [String: Any] {
        ["stage": stage.rawValue, "waitObject": waitObject.rawValue, "failureCategory": category.rawValue,
         "timedOut": timedOut, "expectedFileCount": expectedFileCount, "presentFileCount": presentFileCount,
         "stableFileCount": stableFileCount, "actualFileCount": actualFileCount,
         "elapsedMs": elapsedMilliseconds, "noticeState": noticeState.rawValue]
    }

    public var errorUserInfo: [String: Any] { diagnostic }
}

public struct FormalExportWorkerReceipt: Equatable, Sendable {
    public let requestID: String
    public let destinationName: String
    public let fileCount: Int

    public init(requestID: String, destinationName: String, fileCount: Int) {
        self.requestID = requestID
        self.destinationName = destinationName
        self.fileCount = fileCount
    }

    /// Parses the resolved `outputs.save` bridge result: the worker returns
    /// {pathLabel: basename(destination), files: validatedOutputCount} only after every
    /// copy and digest check succeeded. A missing, cancelled or failed request has no
    /// such result, so it can never fabricate a success receipt.
    public static func parse(response: Any?, requestID: String) -> FormalExportWorkerReceipt? {
        guard let body = response as? [String: Any], let pathLabel = body["pathLabel"] as? String,
              !pathLabel.isEmpty else { return nil }
        let count: Int
        if let value = body["files"] as? Int { count = value }
        else if let value = body["files"] as? NSNumber { count = value.intValue }
        else { return nil }
        guard count >= 0 else { return nil }
        return FormalExportWorkerReceipt(requestID: requestID, destinationName: pathLabel, fileCount: count)
    }
}

public struct FormalExportVerification: Sendable {
    public let relativePath: String
    public let sha256: String
    public let fileURL: URL
    public init(relativePath: String, sha256: String, fileURL: URL) {
        self.relativePath = relativePath
        self.sha256 = sha256
        self.fileURL = fileURL
    }
}

/// Test-target only. Bounded-wait state for one outputs.save request.
public final class FormalExportSync {
    public let approvedDirectory: URL
    public let destinationDirectory: URL
    public let destinationName: String
    public let requestID: String
    public let expectedFileCount: Int
    public let files: [FormalExportFile]
    public let baseline: FormalExportBaseline
    public private(set) var observation: FormalExportObservation?
    public private(set) var workerReceipt: FormalExportWorkerReceipt?
    public private(set) var completion: FormalExportCompletion = .waiting(.newDestinationDirectory)
    private var lastSignatures: [String: FileSignature] = [:]
    private let startedAt = ProcessInfo.processInfo.systemUptime

    private struct FileSignature: Equatable {
        let size: Int
        let modified: Date?
    }

    public init(approvedDirectory: URL, destinationName: String, requestID: String,
                files: [FormalExportFile], baseline: FormalExportBaseline,
                expectedFileCount: Int? = nil) throws {
        let approved = approvedDirectory.standardizedFileURL
        let destination = approved.appendingPathComponent(destinationName, isDirectory: true).standardizedFileURL
        guard requestID.range(of: "^[A-Za-z0-9_-]{1,128}$", options: .regularExpression) != nil,
              destinationName == "Maviso-" + String(requestID.prefix(8)),
              destinationName.range(of: "^Maviso-[0-9A-Za-z]{1,32}$", options: .regularExpression) != nil,
              destination.path.hasPrefix(approved.path + "/"), !files.isEmpty else {
            throw FormalExportSyncFailure(stage: .baseline, waitObject: .newDestinationDirectory,
                                          category: .manifestInvalid, timedOut: false)
        }
        let contractCount = expectedFileCount ?? files.count
        guard files.count == contractCount else {
            throw FormalExportSyncFailure(stage: .manifest, waitObject: .verification, category: .fileCountMismatch,
                                          timedOut: false, expectedFileCount: contractCount,
                                          presentFileCount: files.count)
        }
        guard !baseline.existingDirectories.contains(destinationName) else {
            throw FormalExportSyncFailure(stage: .baseline, waitObject: .newDestinationDirectory,
                                          category: .destinationExistedBeforeExport, timedOut: false,
                                          expectedFileCount: files.count,
                                          presentFileCount: baseline.fileCounts[destinationName] ?? 0,
                                          stableFileCount: 0, elapsedMilliseconds: 0, noticeState: .unchanged)
        }
        self.approvedDirectory = approved
        self.destinationDirectory = destination
        self.destinationName = destinationName
        self.requestID = requestID
        self.expectedFileCount = contractCount
        self.files = files
        self.baseline = baseline
    }

    public var isComplete: Bool { completion.isComplete }

    /// Records the only worker success evidence this harness is allowed to trust: the
    /// resolved outputs.save bridge result for this requestId. The response observer sees
    /// the worker's return value before it is delivered to the page, so a failed, cancelled
    /// or mismatched save has no receipt and can never complete the wait.
    public func recordWorkerReceipt(requestID: String, response: Any?) throws {
        guard requestID == self.requestID,
              let receipt = FormalExportWorkerReceipt.parse(response: response, requestID: requestID),
              receipt.destinationName == destinationName,
              receipt.fileCount == files.count else {
            throw failure(stage: .wait, waitObject: .workerReceipt, category: .workerReceiptMismatch, timedOut: false)
        }
        workerReceipt = receipt
    }

    /// One bounded-wait poll. The caller owns the deadline; this method only records the
    /// current stage, so a timeout can explain exactly which object was still missing.
    /// Completion is the baseline-diff new folder plus its expected files observed as
    /// readable and unchanged across two polls plus this request's worker success receipt.
    /// The old notice is never a completion signal.
    @discardableResult
    public func poll(noticeText: String?) -> FormalExportCompletion {
        let noticeState = FormalExportNoticeState(baseline: baseline.noticeText, current: noticeText, destinationName: destinationName)
        var isDirectory: ObjCBool = false
        let destinationPresent = FileManager.default.fileExists(atPath: destinationDirectory.path, isDirectory: &isDirectory) && isDirectory.boolValue
        var presentFileCount = 0
        var stableFileCount = 0
        var signatures: [String: FileSignature] = [:]
        if destinationPresent {
            for file in files {
                let url = destinationDirectory.appendingPathComponent(file.relativePath)
                guard let values = try? url.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey, .contentModificationDateKey, .isReadableKey]),
                      values.isRegularFile == true,
                      let size = values.fileSize, size > 0, values.isReadable != false else { continue }
                presentFileCount += 1
                let signature = FileSignature(size: size, modified: values.contentModificationDate)
                signatures[file.relativePath] = signature
                if lastSignatures[file.relativePath] == signature { stableFileCount += 1 }
            }
        }
        lastSignatures = signatures
        observation = FormalExportObservation(destinationPresent: destinationPresent, expectedFileCount: files.count,
                                              presentFileCount: presentFileCount, stableFileCount: stableFileCount,
                                              noticeState: noticeState)
        if !destinationPresent {
            completion = .waiting(.newDestinationDirectory)
        } else if presentFileCount < files.count {
            completion = .waiting(.expectedFileSet)
        } else if stableFileCount < files.count {
            completion = .waiting(.fileStability)
        } else if workerReceipt == nil {
            completion = .waiting(.workerReceipt)
        } else {
            completion = .complete
        }
        return completion
    }

    /// Refreshes only the auxiliary notice observation after the export is verified.
    /// Artifact completion is already decided by poll(); this lets the harness confirm
    /// that a notice which did change names this export, while a stale notice is ignored.
    public func observeNotice(_ noticeText: String?) {
        let noticeState = FormalExportNoticeState(baseline: baseline.noticeText, current: noticeText, destinationName: destinationName)
        guard let observation else {
            self.observation = FormalExportObservation(destinationPresent: false, expectedFileCount: files.count,
                                                       presentFileCount: 0, stableFileCount: 0, noticeState: noticeState)
            return
        }
        self.observation = FormalExportObservation(destinationPresent: observation.destinationPresent,
                                                   expectedFileCount: observation.expectedFileCount,
                                                   presentFileCount: observation.presentFileCount,
                                                   stableFileCount: observation.stableFileCount,
                                                   noticeState: noticeState)
    }

    /// Auxiliary notice evidence is never a completion gate; if it changed it must identify
    /// this export. An unchanged (stale) notice carries no information and is ignored.
    public func confirmAuxiliaryNotice() throws {
        guard observation?.noticeState != .changedWithoutDestination else {
            throw failure(stage: .wait, waitObject: .exportNotice, category: .noticeChangedWithoutDestination, timedOut: false)
        }
    }

    public func verify() throws -> [FormalExportVerification] {
        guard completion.isComplete else {
            throw failure(stage: .verify, waitObject: completion.waitObject,
                          category: Self.category(for: completion.waitObject), timedOut: false)
        }
        var verified: [FormalExportVerification] = []
        for file in files {
            let resolved = destinationDirectory.appendingPathComponent(file.relativePath).resolvingSymlinksInPath().standardizedFileURL
            guard resolved.path.hasPrefix(destinationDirectory.path + "/") else {
                throw failure(stage: .verify, waitObject: .verification, category: .pathOutsideDestination, timedOut: false)
            }
            guard let values = try? resolved.resourceValues(forKeys: [.isRegularFileKey, .isReadableKey]),
                  values.isRegularFile == true, values.isReadable != false else {
                throw failure(stage: .verify, waitObject: .verification, category: .fileMissing, timedOut: false)
            }
            let bytes: Data
            do { bytes = try Data(contentsOf: resolved) } catch {
                throw failure(stage: .verify, waitObject: .verification, category: .fileMissing, timedOut: false)
            }
            let digest = SHA256.hash(data: bytes).map { String(format: "%02x", $0) }.joined()
            guard digest == file.sha256 else {
                throw failure(stage: .verify, waitObject: .verification, category: .hashMismatch, timedOut: false)
            }
            verified.append(FormalExportVerification(relativePath: file.relativePath, sha256: digest, fileURL: resolved))
        }
        // The worker removes the whole destination on any later failure; never report a
        // verified export whose request-scoped folder or expected files disappeared again.
        for file in files {
            let resolved = destinationDirectory.appendingPathComponent(file.relativePath).resolvingSymlinksInPath().standardizedFileURL
            guard resolved.path.hasPrefix(destinationDirectory.path + "/"),
                  (try? resolved.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile) == true else {
                throw failure(stage: .verify, waitObject: .verification, category: .fileMissing, timedOut: false)
            }
        }
        // Independent actual-export check: enumerate the folder itself instead of trusting
        // the manifest length. A missing expected file is caught above; any extra regular
        // file or symlink is rejected here, and the resulting count must equal the format contract.
        let actualPaths = try enumerateActualFilePaths()
        let expectedPaths = Set(files.map(\.relativePath))
        guard actualPaths.allSatisfy(expectedPaths.contains) else {
            throw failure(stage: .verify, waitObject: .verification, category: .unexpectedFile, timedOut: false,
                          actualFileCount: actualPaths.count)
        }
        guard actualPaths.count == expectedFileCount else {
            throw failure(stage: .verify, waitObject: .verification, category: .fileCountMismatch, timedOut: false,
                          actualFileCount: actualPaths.count)
        }
        return verified
    }

    private func enumerateActualFilePaths() throws -> [String] {
        guard let enumerator = FileManager.default.enumerator(
            at: destinationDirectory,
            includingPropertiesForKeys: [.isDirectoryKey, .isRegularFileKey, .isSymbolicLinkKey],
            options: []
        ) else {
            throw failure(stage: .verify, waitObject: .verification, category: .fileMissing, timedOut: false)
        }
        var paths: [String] = []
        for case let url as URL in enumerator {
            let values: URLResourceValues
            do {
                values = try url.resourceValues(forKeys: [.isDirectoryKey, .isRegularFileKey, .isSymbolicLinkKey])
            } catch {
                throw failure(stage: .verify, waitObject: .verification, category: .fileMissing, timedOut: false,
                              actualFileCount: paths.count)
            }
            if values.isDirectory == true { continue }
            guard values.isRegularFile == true, values.isSymbolicLink != true else {
                throw failure(stage: .verify, waitObject: .verification, category: .unexpectedFile, timedOut: false,
                              actualFileCount: paths.count + 1)
            }
            let standardized = url.standardizedFileURL.path
            guard standardized.hasPrefix(destinationDirectory.path + "/") else {
                throw failure(stage: .verify, waitObject: .verification, category: .pathOutsideDestination, timedOut: false,
                              actualFileCount: paths.count)
            }
            paths.append(String(standardized.dropFirst(destinationDirectory.path.count + 1)))
        }
        return paths
    }

    public func timeoutFailure() -> FormalExportSyncFailure {
        let waitObject: FormalExportWaitObject
        let category: FormalExportFailureCategory
        if observation?.destinationPresent != true {
            waitObject = .newDestinationDirectory
            category = .directoryMissing
        } else if (observation?.presentFileCount ?? 0) < files.count {
            waitObject = .expectedFileSet
            category = .fileMissing
        } else if (observation?.stableFileCount ?? 0) < files.count {
            waitObject = .fileStability
            category = .fileUnstable
        } else if workerReceipt == nil {
            waitObject = .workerReceipt
            category = .workerReceiptMissing
        } else {
            waitObject = .verification
            category = .fileUnstable
        }
        return failure(stage: .wait, waitObject: waitObject, category: category, timedOut: true)
    }

    private static func category(for waitObject: FormalExportWaitObject) -> FormalExportFailureCategory {
        switch waitObject {
        case .newDestinationDirectory: return .directoryMissing
        case .expectedFileSet: return .fileMissing
        case .fileStability: return .fileUnstable
        case .workerReceipt: return .workerReceiptMissing
        case .exportNotice: return .noticeChangedWithoutDestination
        case .verification: return .fileMissing
        }
    }

    private func failure(stage: FormalExportStage, waitObject: FormalExportWaitObject,
                         category: FormalExportFailureCategory, timedOut: Bool,
                         actualFileCount: Int = 0) -> FormalExportSyncFailure {
        FormalExportSyncFailure(stage: stage, waitObject: waitObject, category: category, timedOut: timedOut,
                                expectedFileCount: expectedFileCount,
                                presentFileCount: observation?.presentFileCount ?? 0,
                                stableFileCount: observation?.stableFileCount ?? 0,
                                elapsedMilliseconds: Int((ProcessInfo.processInfo.systemUptime - startedAt) * 1000),
                                noticeState: observation?.noticeState ?? .absent,
                                actualFileCount: actualFileCount)
    }
}
