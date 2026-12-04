import XCTest
import MavisoAcceptanceSupport

@MainActor final class GenerationRaceStalePollGateTests: XCTestCase {
    func testStalePollHoldReleasesOnMutationAndErrorCleanup() async {
        let gate = GenerationRaceStalePollGate()
        XCTAssertTrue(gate.arm(jobID: "stale-task", inputVersion: 8))
        var delivered = 0
        let poll = Task { @MainActor in
            await gate.holdIfNeeded(jobID: "stale-task", status: "succeeded")
            delivered += 1
        }
        for _ in 0..<100 where gate.heldResponseCount == 0 { await Task.yield() }
        XCTAssertEqual(gate.heldResponseCount, 1)
        XCTAssertEqual(delivered, 0)
        await gate.holdIfNeeded(jobID: "other-task", status: "succeeded")
        await gate.holdIfNeeded(jobID: "stale-task", status: "running")
        XCTAssertFalse(gate.confirmMutation(newerVersion: 8))
        XCTAssertTrue(gate.confirmMutation(newerVersion: 9))
        XCTAssertTrue(gate.releaseAfterMutation())
        XCTAssertFalse(gate.releaseAfterMutation())
        await poll.value
        XCTAssertEqual(delivered, 1)
        XCTAssertEqual(gate.releasedResponseCount, 1)
        XCTAssertEqual(gate.pendingResponseCount, 0)

        let cleanupGate = GenerationRaceStalePollGate(maximumPendingResponses: 1)
        XCTAssertTrue(cleanupGate.arm(jobID: "stale-task", inputVersion: 8))
        var cleanupDeliveries = 0
        let polls = (0..<2).map { _ in
            Task { @MainActor in
                await cleanupGate.holdIfNeeded(jobID: "stale-task", status: "succeeded")
                cleanupDeliveries += 1
            }
        }
        for _ in 0..<100 where !cleanupGate.overflowed { await Task.yield() }
        XCTAssertTrue(cleanupGate.overflowed)
        XCTAssertFalse(cleanupGate.confirmMutation(newerVersion: 9))
        cleanupGate.releaseForCleanup()
        for poll in polls { await poll.value }
        XCTAssertTrue(cleanupGate.isReleased)
        XCTAssertEqual(cleanupDeliveries, 2)
        XCTAssertEqual(cleanupGate.releasedResponseCount, 2)
        XCTAssertEqual(cleanupGate.pendingResponseCount, 0)
    }
}
