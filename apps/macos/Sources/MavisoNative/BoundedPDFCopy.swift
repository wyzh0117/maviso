import Darwin
import Foundation

/// Copies an authorized local PDF into a private preview directory without an
/// unbounded `FileManager.copyItem` allocation/write if the source changes.
public enum BoundedPDFCopy {
    public static let maximumBytes:UInt64=128*1024*1024

    private static func posixError()->NSError{NSError(domain:NSPOSIXErrorDomain,code:Int(errno))}
    private static func sameVersion(_ lhs:stat,_ rhs:stat)->Bool{
        lhs.st_dev==rhs.st_dev && lhs.st_ino==rhs.st_ino && lhs.st_size==rhs.st_size &&
        lhs.st_mtimespec.tv_sec==rhs.st_mtimespec.tv_sec && lhs.st_mtimespec.tv_nsec==rhs.st_mtimespec.tv_nsec &&
        lhs.st_ctimespec.tv_sec==rhs.st_ctimespec.tv_sec && lhs.st_ctimespec.tv_nsec==rhs.st_ctimespec.tv_nsec
    }

    public static func copy(source:URL,destination:URL)throws{
        guard source.isFileURL,destination.isFileURL else{throw HostError.invalid("原件预览路径无效")}
        let sourceFD=Darwin.open(source.path,O_RDONLY|O_NONBLOCK|O_NOFOLLOW|O_CLOEXEC)
        guard sourceFD>=0 else{throw posixError()}
        var destinationFD:Int32 = -1,complete=false,destinationCreated=false
        defer{
            if destinationFD>=0{_ = Darwin.close(destinationFD)}
            _ = Darwin.close(sourceFD)
            if destinationCreated && !complete{_ = Darwin.unlink(destination.path)}
        }
        var before=stat()
        guard Darwin.fstat(sourceFD,&before)==0,(before.st_mode&S_IFMT)==S_IFREG,before.st_size>0,UInt64(before.st_size)<=maximumBytes else{throw HostError.denied("PDF 超出原件预览的大小限制")}
        destinationFD=Darwin.open(destination.path,O_WRONLY|O_CREAT|O_EXCL|O_NOFOLLOW|O_CLOEXEC,mode_t(S_IRUSR|S_IWUSR))
        guard destinationFD>=0 else{throw posixError()}
        destinationCreated=true

        var bytesCopied:UInt64=0,buffer=[UInt8](repeating:0,count:64*1024)
        while true{
            var readCount:Int
            repeat{readCount=buffer.withUnsafeMutableBytes{Darwin.read(sourceFD,$0.baseAddress,$0.count)}}while readCount<0 && errno==EINTR
            guard readCount>=0 else{throw posixError()}
            if readCount==0{break}
            bytesCopied+=UInt64(readCount)
            guard bytesCopied<=maximumBytes else{throw HostError.denied("PDF 超出原件预览的大小限制")}
            var written=0
            while written<readCount{
                var writtenCount:Int
                repeat{writtenCount=buffer.withUnsafeBytes{Darwin.write(destinationFD,$0.baseAddress!.advanced(by:written),readCount-written)}}while writtenCount<0 && errno==EINTR
                guard writtenCount>0 else{throw posixError()}
                written+=writtenCount
            }
        }
        var after=stat()
        guard Darwin.fstat(sourceFD,&after)==0,sameVersion(before,after),bytesCopied==UInt64(before.st_size) else{throw HostError.denied("PDF 在预览复制期间发生变化")}
        guard Darwin.fsync(destinationFD)==0 else{throw posixError()}
        complete=true
    }
}
