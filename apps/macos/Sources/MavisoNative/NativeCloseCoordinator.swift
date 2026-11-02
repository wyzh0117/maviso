import Foundation

@MainActor public final class NativeCloseCoordinator {
    public var onRequest:((String)->Void)?
    public var onTimeout:(()->Void)?
    private let timeout:TimeInterval
    private var pendingID:String?
    private var completions:[(Bool)->Void]=[]
    private var timer:Task<Void,Never>?
    public init(timeout:TimeInterval=30){self.timeout=timeout}
    public func isPending(requestID:String)->Bool{pendingID==requestID}
    public func request(completion:@escaping(Bool)->Void){
        completions.append(completion)
        guard pendingID==nil else{return}
        let id=UUID().uuidString.lowercased();pendingID=id;onRequest?(id)
        timer=Task{[weak self] in
            do{try await Task.sleep(nanoseconds:UInt64((self?.timeout ?? 30)*1_000_000_000))}catch{return}
            guard let self,self.pendingID==id else{return};_=self.complete(requestID:id,approved:false);self.onTimeout?()
        }
    }
    @discardableResult public func complete(requestID:String,approved:Bool)->Bool{
        guard pendingID==requestID else{return false}
        pendingID=nil;timer?.cancel();timer=nil
        let callbacks=completions;completions.removeAll();for callback in callbacks{callback(approved)};return true
    }
}
