import Foundation

public struct WorkerFailure:Error,LocalizedError {
    public let code:String,message:String
    public var errorDescription:String?{message}
}

@MainActor public final class WorkerConnection {
    public var onEvent:((String,[String:Any])->Void)?
    public var onStop:(()->Void)?
    private var process:Process?
    private var input:FileHandle?
    private var output:FileHandle?
    private var diagnostic:FileHandle?
    private var decoder=JSONLineDecoder()
    private var epoch=UUID()
    private var pending:[String:CheckedContinuation<Any,Error>]=[:]
    private var timers:[String:Task<Void,Never>]=[:]
    private let writes=DispatchQueue(label:"app.maviso.worker-stdin")
    public var isRunning:Bool {process?.isRunning==true}
    public init() {}
    public func launch(node:URL,script:URL)throws{
        guard process==nil,FileManager.default.isExecutableFile(atPath:node.path),FileManager.default.fileExists(atPath:script.path) else{throw HostError.unavailable("本地任务运行时尚未安装到应用包，请重新构建完整应用")}
        let token=UUID();epoch=token
        let child=Process(),stdin=Pipe(),stdout=Pipe(),stderr=Pipe();child.executableURL=node;child.arguments=[script.path]
        child.environment=["PATH":node.deletingLastPathComponent().path+":/usr/bin:/bin:/usr/sbin:/sbin","HOME":FileManager.default.homeDirectoryForCurrentUser.path,"TMPDIR":NSTemporaryDirectory(),"LANG":"en_US.UTF-8"]
        child.standardInput=stdin;child.standardOutput=stdout;child.standardError=stderr
        stdout.fileHandleForReading.readabilityHandler={ [weak self] handle in let data=handle.availableData;Task{@MainActor in guard self?.epoch==token else{return};self?.receive(data)} }
        // Raw worker stderr is never reflected into UI or ordinary logs.
        stderr.fileHandleForReading.readabilityHandler={handle in _=handle.availableData}
        child.terminationHandler={ [weak self] _ in Task{@MainActor in guard self?.epoch==token else{return};self?.stop()} }
        try child.run();process=child;input=stdin.fileHandleForWriting;output=stdout.fileHandleForReading;diagnostic=stderr.fileHandleForReading
    }
    public func request(_ method:String,params:[String:Any],timeout:TimeInterval=900) async throws -> Any{
        guard isRunning,let input else{throw HostError.unavailable("本地任务进程尚未启动或已停止")}
        let id=UUID().uuidString.lowercased(),token=epoch,object:[String:Any]=["id":id,"method":method,"params":params]
        guard JSONSerialization.isValidJSONObject(object) else{throw HostError.invalid("任务参数不是有效 JSON")}
        var bytes=try JSONSerialization.data(withJSONObject:object)
        guard bytes.count<=24*1024*1024 else{throw HostError.invalid("任务请求超过 24 MiB 限制")};bytes.append(10)
        let message=bytes
        return try await withCheckedThrowingContinuation{continuation in
            pending[id]=continuation
            writes.async{[weak self] in do{try input.write(contentsOf:message)}catch{Task{@MainActor in guard self?.epoch==token else{return};self?.stop()}}}
            timers[id]=Task{[weak self] in do{try await Task.sleep(nanoseconds:UInt64(timeout*1_000_000_000))}catch{return};guard let self,self.epoch==token,self.pending[id] != nil else{return};self.stop()}
        }
    }
    private func receive(_ data:Data){
        guard !data.isEmpty else{return}
        do{for object in try decoder.append(data){
            if let id=object["id"] as? String,let callback=pending.removeValue(forKey:id){
                timers.removeValue(forKey:id)?.cancel()
                if let error=object["error"] as? [String:Any]{callback.resume(throwing:WorkerFailure(code:error["code"] as? String ?? "worker_error",message:error["message"] as? String ?? "本地任务失败"))}
                else if let result=object["result"]{callback.resume(returning:result)}else{callback.resume(returning:NSNull())}
            }else if let type=object["type"] as? String,["job.updated","job.delta","worker.error","acceptance.http"].contains(type),let payload=object["payload"] as? [String:Any]{onEvent?(type,payload)}
        }}catch{stop()}
    }
    public func stop(){
        epoch=UUID();output?.readabilityHandler=nil;diagnostic?.readabilityHandler=nil
        if process?.isRunning==true{process?.terminate()};try? input?.close();try? output?.close();try? diagnostic?.close()
        process=nil;input=nil;output=nil;diagnostic=nil;decoder=JSONLineDecoder()
        let callbacks=Array(pending.values);pending.removeAll();for timer in timers.values{timer.cancel()};timers.removeAll()
        for callback in callbacks{callback.resume(throwing:HostError.unavailable("本地任务进程已停止或超时；已保存的恢复稿仍保留"))};onStop?()
    }
}
