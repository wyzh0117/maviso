import Darwin
import Foundation
import MavisoNative

public enum FormalDiagnosisCopyOutcome:Equatable{case absent,copied}

/// Publishes the worker's formal-only plan diagnosis into the run output as a
/// fixed, bounded, ordinary 0600 file before private state is removed.
public enum FormalPlanDiagnosisArtifact {
    public static let fileName="plan-validation-diagnosis.json"
    public static let schema="maviso.formal.plan-rejection.v1"
    public static let maximumBytes:UInt64=262144
    public typealias Outcome=FormalDiagnosisCopyOutcome

    public static func copy(workerHome:URL,output:URL)throws->Outcome{
        try FormalBoundedDiagnosisArtifact.copy(workerHome:workerHome,output:output,fileName:fileName,maximumBytes:maximumBytes,validate:validate)
    }
    private static func validate(_ data:Data)throws{
        guard let object=try? JSONSerialization.jsonObject(with:data) as? [String:Any],
              object["schema"] as? String==schema,object["code"] as? String=="unsupported_body",
              let first=object["firstFailure"] as? [String:Any],
              let pageId=first["pageId"] as? String,!pageId.isEmpty,
              first["pageIndex"] as? Int != nil,first["itemIndex"] as? Int != nil else{
            throw HostError.invalid("Formal plan diagnosis is not a supported unsupported_body document")
        }
    }
}

/// Shared by the formal diagnosis wrappers; schema-specific validation stays in
/// each public wrapper while all filesystem defenses remain identical.
enum FormalBoundedDiagnosisArtifact {
    private static func posixError()->NSError{NSError(domain:NSPOSIXErrorDomain,code:Int(errno))}
    private static func sameVersion(_ left:stat,_ right:stat)->Bool{
        left.st_dev==right.st_dev && left.st_ino==right.st_ino && left.st_size==right.st_size &&
        left.st_mtimespec.tv_sec==right.st_mtimespec.tv_sec && left.st_mtimespec.tv_nsec==right.st_mtimespec.tv_nsec
    }
    private static func isRegular(_ value:stat)->Bool{return (value.st_mode & S_IFMT)==S_IFREG}

    static func copy(workerHome:URL,output:URL,fileName:String,maximumBytes:UInt64,validate:(Data)throws->Void)throws->FormalDiagnosisCopyOutcome{
        guard workerHome.isFileURL,output.isFileURL else{throw HostError.invalid("Formal diagnosis paths must be file URLs")}
        let canonicalHome=workerHome.standardizedFileURL,canonicalOutput=output.standardizedFileURL
        guard canonicalHome.path==workerHome.resolvingSymlinksInPath().standardizedFileURL.path,
              canonicalOutput.path==output.resolvingSymlinksInPath().standardizedFileURL.path else{
            throw HostError.denied("Formal diagnosis paths must not cross a symlink")
        }
        let source=canonicalHome.appendingPathComponent(fileName)
        guard source.path.hasPrefix(canonicalHome.path.hasSuffix("/") ? canonicalHome.path : canonicalHome.path+"/") else{
            throw HostError.denied("Formal diagnosis source escaped the worker HOME")
        }
        let sourceFD=Darwin.open(source.path,O_RDONLY|O_NONBLOCK|O_NOFOLLOW|O_CLOEXEC)
        if sourceFD < 0 {
            if errno==ENOENT{return .absent}
            throw posixError()
        }
        defer{_ = Darwin.close(sourceFD)}
        var before=stat()
        guard Darwin.fstat(sourceFD,&before)==0,isRegular(before),before.st_size>0, UInt64(before.st_size)<=maximumBytes else{
            throw HostError.denied("Formal diagnosis source is not a bounded regular file")
        }
        var data=Data();data.reserveCapacity(Int(before.st_size));var buffer=[UInt8](repeating:0,count:64*1024)
        while true{
            var readCount:Int
            repeat{readCount=buffer.withUnsafeMutableBytes{Darwin.read(sourceFD,$0.baseAddress,$0.count)}}while readCount<0 && errno==EINTR
            guard readCount>=0 else{throw posixError()}
            if readCount==0{break}
            data.append(contentsOf:buffer[0..<readCount])
            guard UInt64(data.count)<=maximumBytes else{throw HostError.denied("Formal diagnosis source exceeded its fixed limit")}
        }
        var after=stat()
        guard Darwin.fstat(sourceFD,&after)==0,sameVersion(before,after),UInt64(data.count)==UInt64(before.st_size) else{
            throw HostError.denied("Formal diagnosis source changed during the bounded copy")
        }
        try validate(data)
        let destination=canonicalOutput.appendingPathComponent(fileName)
        guard destination.path.hasPrefix(canonicalOutput.path.hasSuffix("/") ? canonicalOutput.path : canonicalOutput.path+"/") else{
            throw HostError.denied("Formal diagnosis destination escaped the run output")
        }
        var existing=stat()
        if Darwin.lstat(destination.path,&existing)==0{throw HostError.denied("Formal diagnosis destination already exists")}
        guard errno==ENOENT else{throw posixError()}
        let destinationFD=Darwin.open(destination.path,O_WRONLY|O_CREAT|O_EXCL|O_NOFOLLOW|O_CLOEXEC,mode_t(S_IRUSR|S_IWUSR))
        guard destinationFD>=0 else{throw posixError()}
        var openFD=destinationFD,destinationCreated=true,complete=false
        defer{
            if openFD>=0{_ = Darwin.close(openFD)}
            if destinationCreated && !complete{_ = Darwin.unlink(destination.path)}
        }
        try data.withUnsafeBytes{raw in
            var written=0
            while written<raw.count{
                var writtenCount:Int
                repeat{writtenCount=Darwin.write(openFD,raw.baseAddress!.advanced(by:written),raw.count-written)}while writtenCount<0 && errno==EINTR
                guard writtenCount>0 else{throw posixError()}
                written+=writtenCount
            }
        }
        guard Darwin.fchmod(openFD,0o600)==0,Darwin.fsync(openFD)==0 else{throw posixError()}
        var writtenInfo=stat()
        guard Darwin.fstat(openFD,&writtenInfo)==0,isRegular(writtenInfo),Int64(data.count)==writtenInfo.st_size,(writtenInfo.st_mode & 0o777)==0o600 else{
            throw HostError.denied("Formal diagnosis destination is not a private regular file")
        }
        _ = Darwin.close(openFD);openFD = -1
        var finalInfo=stat()
        guard Darwin.lstat(destination.path,&finalInfo)==0,isRegular(finalInfo),Int64(data.count)==finalInfo.st_size,(finalInfo.st_mode & 0o777)==0o600 else{
            throw HostError.denied("Formal diagnosis destination failed final validation")
        }
        complete=true
        return .copied
    }
}
