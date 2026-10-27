import Foundation

public struct AcceptanceTimeout:LocalizedError{
    public init(){}
    public var errorDescription:String?{"Native acceptance callback timed out"}
}
/// Test-target only: a stalled WebKit callback cannot hold acceptance indefinitely.
/// Both the timer and callback run on the main actor; late/double replies are ignored.
@MainActor public enum AcceptanceWait{
    public static func value<Value>(seconds:Double,start:(_ finish:@escaping @MainActor (Result<Value,Error>)->Void)->Void)async throws->Value{
        try await withCheckedThrowingContinuation{(continuation:CheckedContinuation<Value,Error>) in
            var settled=false
            let timeout=Task{@MainActor in
                try? await Task.sleep(nanoseconds:UInt64(max(0,seconds)*1_000_000_000))
                guard !Task.isCancelled,!settled else{return}
                settled=true;continuation.resume(throwing:AcceptanceTimeout())
            }
            start{result in
                guard !settled else{return}
                settled=true;timeout.cancel();continuation.resume(with:result)
            }
        }
    }
}
