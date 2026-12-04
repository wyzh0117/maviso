import Foundation

/// Acceptance-only hold for one stale generation's terminal WebView poll response.
@MainActor public final class GenerationRaceStalePollGate {
    public private(set) var jobID: String?
    public private(set) var inputVersion: Int?
    public private(set) var mutationVersion: Int?
    public private(set) var heldResponseCount = 0
    public private(set) var releasedResponseCount = 0
    public private(set) var overflowed = false
    public private(set) var isReleased = false
    public var pendingResponseCount: Int { continuations.count }

    private let maximumPendingResponses: Int
    private var continuations: [CheckedContinuation<Void, Never>] = []

    public init(maximumPendingResponses: Int = 64) {
        self.maximumPendingResponses = max(1, maximumPendingResponses)
    }

    @discardableResult public func arm(jobID: String, inputVersion: Int) -> Bool {
        guard !jobID.isEmpty, self.jobID == nil, !isReleased else { return false }
        self.jobID = jobID
        self.inputVersion = inputVersion
        return true
    }

    public func holdIfNeeded(jobID: String, status: String) async {
        guard !isReleased, jobID == self.jobID, status == "succeeded" else { return }
        heldResponseCount += 1
        await withCheckedContinuation { continuation in
            continuations.append(continuation)
            if continuations.count > maximumPendingResponses {
                overflowed = true
                releaseForCleanup()
            }
        }
        releasedResponseCount += 1
    }

    @discardableResult public func confirmMutation(newerVersion: Int) -> Bool {
        guard !isReleased, !overflowed, let inputVersion, newerVersion > inputVersion else { return false }
        mutationVersion = newerVersion
        return true
    }

    @discardableResult public func releaseAfterMutation() -> Bool {
        guard !overflowed, mutationVersion != nil, !isReleased else { return false }
        releaseForCleanup()
        return true
    }

    public func releaseForCleanup() {
        guard !isReleased else { return }
        isReleased = true
        let pending = continuations
        continuations.removeAll()
        pending.forEach { $0.resume() }
    }
}
