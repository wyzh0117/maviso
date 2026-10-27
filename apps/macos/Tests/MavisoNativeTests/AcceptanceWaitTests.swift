import XCTest
import MavisoAcceptanceSupport
@MainActor final class AcceptanceWaitTests:XCTestCase{
    func testSuccessfulCallbackCompletesExactlyOnce()async throws{
        let value:Int=try await AcceptanceWait.value(seconds:0.1){finish in finish(.success(7));finish(.success(9))}
        XCTAssertEqual(value,7)
    }
    func testMissingCallbackTimesOutAndLateCompletionIsIgnored()async{
        var late:(@MainActor (Result<Int,Error>)->Void)?
        do{let _:Int=try await AcceptanceWait.value(seconds:0.01){finish in late=finish};XCTFail("Missing callback must fail")}
        catch{XCTAssertTrue(error is AcceptanceTimeout)}
        late?(.success(11));late?(.failure(AcceptanceTimeout()))
    }
    func testOriginalFailureIsPreserved()async{
        do{let _:Int=try await AcceptanceWait.value(seconds:1){finish in finish(.failure(NSError(domain:"synthetic",code:12)))};XCTFail("Failure must throw")}
        catch{XCTAssertEqual((error as NSError).domain,"synthetic");XCTAssertEqual((error as NSError).code,12)}
    }
}
