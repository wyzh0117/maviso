import XCTest
@testable import MavisoNative
final class CloseCoordinatorTests:XCTestCase {
    func testOnlyMatchingExplicitCheckpointAcknowledgementCanClose()async throws{
        await MainActor.run{
            let coordinator=NativeCloseCoordinator(timeout:60)
            var requests:[String]=[],decisions:[Bool]=[]
            coordinator.onRequest={requests.append($0)}
            coordinator.request{decisions.append($0)}
            coordinator.request{decisions.append($0)}
            XCTAssertEqual(requests.count,1)
            XCTAssertTrue(coordinator.isPending(requestID:requests[0]))
            XCTAssertFalse(coordinator.isPending(requestID:"forged"))
            XCTAssertFalse(coordinator.complete(requestID:"forged",approved:true));XCTAssertTrue(decisions.isEmpty)
            XCTAssertTrue(coordinator.complete(requestID:requests[0],approved:false));XCTAssertEqual(decisions,[false,false])
            XCTAssertFalse(coordinator.isPending(requestID:requests[0]))
            coordinator.request{decisions.append($0)}
            XCTAssertTrue(coordinator.complete(requestID:requests[1],approved:true));XCTAssertEqual(decisions,[false,false,true])
        }
    }
    func testUnresponsivePageNeverGetsAutomaticClosePermission()async throws{
        let expectation=expectation(description:"timeout denies close")
        let coordinator=await MainActor.run{NativeCloseCoordinator(timeout:0.01)}
        await MainActor.run{coordinator.request{allowed in XCTAssertFalse(allowed);expectation.fulfill()}}
        await fulfillment(of:[expectation],timeout:2)
        await MainActor.run{_ = coordinator}
    }
}
