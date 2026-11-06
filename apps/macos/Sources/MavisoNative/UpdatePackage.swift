import CryptoKit
import Darwin
import Foundation

public struct MavisoUpdateManifest:Codable,Equatable,Sendable {
    public let schemaVersion:Int
    public let keyID:String
    public let bundleIdentifier:String
    public let version:String
    public let build:String
    public let executable:String
    public let assetName:String
    public let archiveSHA256:String
    public let signature:String
    public init(schemaVersion:Int,keyID:String,bundleIdentifier:String,version:String,build:String,executable:String,assetName:String,archiveSHA256:String,signature:String){self.schemaVersion=schemaVersion;self.keyID=keyID;self.bundleIdentifier=bundleIdentifier;self.version=version;self.build=build;self.executable=executable;self.assetName=assetName;self.archiveSHA256=archiveSHA256;self.signature=signature}
    public var signedPayload:Data {
        Data("MAVISO-UPDATE\n\(schemaVersion)\n\(keyID)\n\(bundleIdentifier)\n\(version)\n\(build)\n\(executable)\n\(assetName)\n\(archiveSHA256)\n".utf8)
    }
}

public struct MavisoVerifiedUpdate:Sendable {
    public let manifest:MavisoUpdateManifest
    public let manifestURL:URL
    public let archiveURL:URL
    public let currentBundleURL:URL
    public let targetIdentity:MavisoUpdateTargetIdentity
    public let stagingRoot:URL
}

public struct MavisoFileIdentity:Equatable,Sendable {
    public let device:UInt64,inode:UInt64
    public init(device:UInt64,inode:UInt64){self.device=device;self.inode=inode}
}

public struct MavisoUpdateTargetIdentity:Equatable,Sendable {
    public let bundleDevice:UInt64,bundleInode:UInt64,parentDevice:UInt64,parentInode:UInt64
    public init(bundleDevice:UInt64,bundleInode:UInt64,parentDevice:UInt64,parentInode:UInt64){self.bundleDevice=bundleDevice;self.bundleInode=bundleInode;self.parentDevice=parentDevice;self.parentInode=parentInode}
}

public struct MavisoRollbackInfo:Sendable {
    public let bundleURL:URL
    public let version:String
    public let build:String
    public let currentIdentity:MavisoUpdateTargetIdentity
    public let bundleIdentity:MavisoFileIdentity
}

public enum MavisoUpdateError:Error,LocalizedError {
    case invalid(String),untrusted,corruptArchive,notNewer,notWritable,install(String)
    public var errorDescription:String? {
        switch self {
        case .invalid(let reason):return "更新包无效：\(reason)"
        case .untrusted:return "更新签名无法由此版本的 Maviso 信任。"
        case .corruptArchive:return "更新包摘要不匹配或文件已损坏。"
        case .notNewer:return "更新版本没有高于当前版本。"
        case .notWritable:return "当前应用目录不可由此用户写入；原应用未更改。"
        case .install(let reason):return "更新未完成：\(reason)"
        }
    }
}

public enum MavisoUpdatePackage {
    private static let maxManifestBytes:Int64=64*1024
    private static let maxArchiveBytes:Int64=2_000_000_000

    public static func verify(manifestURL:URL,currentBundleURL:URL,keys:[String:Data]=[MavisoUpdateTrust.keyID:Data(base64Encoded:MavisoUpdateTrust.publicKeyBase64)!])throws->MavisoVerifiedUpdate {
        let manifestParent=manifestURL.deletingLastPathComponent().resolvingSymlinksInPath().standardizedFileURL
        let manifestName=manifestURL.lastPathComponent
        guard safeFilename(manifestName),manifestName=="Maviso-update.json" else{throw MavisoUpdateError.invalid("请选择 Maviso-update.json")}
        let sourceDirectory=try openDirectory(manifestParent)
        defer{close(sourceDirectory)}
        let manifestData=try readRegularFile(directory:sourceDirectory,name:manifestName,limit:maxManifestBytes)
        let manifest=try decodeAndVerify(manifestData,keys:keys)
        let appURL=currentBundleURL.resolvingSymlinksInPath().standardizedFileURL
        let targetIdentity=try targetIdentity(for:appURL)
        let current=try inspectBundle(appURL)
        try validateBundle(appURL,expected:current)
        try verifyCodeSignature(appURL)
        try validateVersion(manifest,current:current)
        let parent=appURL.deletingLastPathComponent()
        // ponytail: updates require a user-writable app directory; add a separately reviewed privileged installer only if system-wide installs become a requirement.
        guard FileManager.default.isWritableFile(atPath:parent.path) else{throw MavisoUpdateError.notWritable}
        let root=try makeStagingRoot(parent:parent)
        do {
            let stageFD=try openDirectory(root)
            defer{close(stageFD)}
            try writeRegularFile(directory:stageFD,name:manifestName,data:manifestData,mode:0o600)
            let archiveHash=try copyAndHashRegularFile(from:sourceDirectory,sourceName:manifest.assetName,to:stageFD,destinationName:manifest.assetName,limit:maxArchiveBytes)
            guard archiveHash==manifest.archiveSHA256 else{throw MavisoUpdateError.corruptArchive}
            try requireTargetIdentity(targetIdentity,at:appURL)
            try fsyncDirectory(stageFD)
            return MavisoVerifiedUpdate(manifest:manifest,manifestURL:root.appendingPathComponent(manifestName),archiveURL:root.appendingPathComponent(manifest.assetName),currentBundleURL:appURL,targetIdentity:targetIdentity,stagingRoot:root)
        } catch {
            try? FileManager.default.removeItem(at:root)
            throw error
        }
    }

    public static func verifySnapshot(manifestURL:URL,currentBundleURL:URL,expectedTargetIdentity:MavisoUpdateTargetIdentity?=nil,keys:[String:Data]=[MavisoUpdateTrust.keyID:Data(base64Encoded:MavisoUpdateTrust.publicKeyBase64)!])throws->MavisoVerifiedUpdate {
        let root=manifestURL.deletingLastPathComponent().standardizedFileURL
        let appURL=currentBundleURL.resolvingSymlinksInPath().standardizedFileURL
        let parent=appURL.deletingLastPathComponent()
        guard root.deletingLastPathComponent()==parent,root.lastPathComponent.hasPrefix(".MavisoUpdate-"),
              try isPrivateOwnedDirectory(root) else{throw MavisoUpdateError.invalid("更新快照目录不受信")}
        let rootFD=try openDirectory(root);defer{close(rootFD)}
        let manifestData=try readRegularFile(directory:rootFD,name:"Maviso-update.json",limit:maxManifestBytes)
        let manifest=try decodeAndVerify(manifestData,keys:keys)
        let targetIdentity=try targetIdentity(for:appURL)
        if let expectedTargetIdentity,expectedTargetIdentity != targetIdentity{throw MavisoUpdateError.invalid("当前应用目录在更新确认后发生变化")}
        let current=try inspectBundle(appURL)
        try validateBundle(appURL,expected:current)
        try verifyCodeSignature(appURL)
        try validateVersion(manifest,current:current)
        let (size,hash)=try hashRegularFile(directory:rootFD,name:manifest.assetName,limit:maxArchiveBytes)
        guard size>0,hash==manifest.archiveSHA256 else{throw MavisoUpdateError.corruptArchive}
        try requireTargetIdentity(targetIdentity,at:appURL)
        return MavisoVerifiedUpdate(manifest:manifest,manifestURL:root.appendingPathComponent("Maviso-update.json"),archiveURL:root.appendingPathComponent(manifest.assetName),currentBundleURL:appURL,targetIdentity:targetIdentity,stagingRoot:root)
    }

    public static func requireCurrentTargetUnchanged(_ update:MavisoVerifiedUpdate)throws{try requireTargetIdentity(update.targetIdentity,at:update.currentBundleURL)}

    public static func bundleFileIdentity(at url:URL)throws->MavisoFileIdentity {
        var info=stat();guard lstat(url.path,&info)==0,isDirectory(info.st_mode) else{throw MavisoUpdateError.invalid("应用目录在交换前发生变化")}
        return MavisoFileIdentity(device:UInt64(info.st_dev),inode:UInt64(info.st_ino))
    }

    public static func validateExtractedCandidate(_ url:URL,for update:MavisoVerifiedUpdate,expectedIdentity:MavisoFileIdentity)throws {
        let expected=BundleIdentity(identifier:update.manifest.bundleIdentifier,version:update.manifest.version,build:update.manifest.build,executable:update.manifest.executable)
        try validateBundle(url,expected:expected)
        try verifyCodeSignature(url)
        guard try bundleFileIdentity(at:url)==expectedIdentity else{throw MavisoUpdateError.invalid("已验证的更新应用目录发生变化")}
    }

    public static func requireTargetIdentity(_ expected:MavisoUpdateTargetIdentity,at appURL:URL)throws {
        let parent=appURL.deletingLastPathComponent()
        var bundleInfo=stat(),parentInfo=stat()
        guard lstat(appURL.path,&bundleInfo)==0,isDirectory(bundleInfo.st_mode),lstat(parent.path,&parentInfo)==0,isDirectory(parentInfo.st_mode),
              UInt64(bundleInfo.st_dev)==expected.bundleDevice,UInt64(bundleInfo.st_ino)==expected.bundleInode,
              UInt64(parentInfo.st_dev)==expected.parentDevice,UInt64(parentInfo.st_ino)==expected.parentInode else{throw MavisoUpdateError.invalid("当前应用或安装目录在更新确认后发生变化")}
    }

    public static func extractAndValidate(_ update:MavisoVerifiedUpdate)throws->URL {
        let root=update.stagingRoot
        guard root.deletingLastPathComponent()==update.currentBundleURL.deletingLastPathComponent() else{throw MavisoUpdateError.invalid("暂存目录必须与应用位于同一卷")}
        guard try sha256(of:update.archiveURL)==update.manifest.archiveSHA256 else{throw MavisoUpdateError.corruptArchive}
        let payload=root.appendingPathComponent("payload",isDirectory:true)
        guard mkdir(payload.path,0o700)==0 else{throw MavisoUpdateError.install("无法创建受限解压目录")}
        do {
            try runDitto(update.archiveURL,into:payload)
            let entries=try FileManager.default.contentsOfDirectory(atPath:payload.path).filter{$0 != ".DS_Store"}
            guard entries==["Maviso.app"] else{throw MavisoUpdateError.invalid("归档必须只包含一个 Maviso.app")}
            let candidate=payload.appendingPathComponent("Maviso.app",isDirectory:true)
            let expected=BundleIdentity(identifier:update.manifest.bundleIdentifier,version:update.manifest.version,build:update.manifest.build,executable:update.manifest.executable)
            try validateBundle(candidate,expected:expected)
            try verifyCodeSignature(candidate)
            guard try sha256(of:update.archiveURL)==update.manifest.archiveSHA256 else{throw MavisoUpdateError.corruptArchive}
            return candidate
        } catch {
            try? FileManager.default.removeItem(at:root)
            throw error
        }
    }

    public static func discard(_ update:MavisoVerifiedUpdate){try? FileManager.default.removeItem(at:update.stagingRoot)}

    public static func rollbackInfo(currentBundleURL:URL)throws->MavisoRollbackInfo {
        let current=currentBundleURL.resolvingSymlinksInPath().standardizedFileURL
        let currentIdentity=try targetIdentity(for:current)
        let root=current.deletingLastPathComponent().appendingPathComponent(".MavisoRollback",isDirectory:true)
        var directory=stat();guard lstat(root.path,&directory)==0,isDirectory(directory.st_mode),directory.st_uid==getuid(),directory.st_mode & 0o077==0 else{throw MavisoUpdateError.invalid("没有可用的本机回退版本")}
        let backup=root.appendingPathComponent("Maviso.app",isDirectory:true)
        let backupIdentity=try bundleFileIdentity(at:backup)
        let old=try inspectBundle(backup),now=try inspectBundle(current)
        try validateBundle(backup,expected:old);try verifyCodeSignature(backup)
        let oldVersion=try versionTuple(old.version),nowVersion=try versionTuple(now.version)
        let oldBuild=try buildNumber(old.build),nowBuild=try buildNumber(now.build)
        guard old.identifier==now.identifier,old.executable==now.executable,
              isNewer(nowVersion,than:oldVersion) || nowVersion==oldVersion && nowBuild>oldBuild,
              oldBuild<nowBuild else{throw MavisoUpdateError.invalid("回退包身份或版本顺序无效")}
        try requireTargetIdentity(currentIdentity,at:current)
        let recheckedBackup=try bundleFileIdentity(at:backup)
        guard backupIdentity==recheckedBackup else{throw MavisoUpdateError.invalid("回退包在检查期间发生变化")}
        return MavisoRollbackInfo(bundleURL:backup,version:old.version,build:old.build,currentIdentity:currentIdentity,bundleIdentity:backupIdentity)
    }

    public static func prepareRollbackDirectory(currentBundleURL:URL)throws {
        let current=currentBundleURL.resolvingSymlinksInPath().standardizedFileURL
        let root=current.deletingLastPathComponent().appendingPathComponent(".MavisoRollback",isDirectory:true)
        var info=stat()
        if lstat(root.path,&info) != 0 {
            guard mkdir(root.path,0o700)==0 else{throw MavisoUpdateError.install("无法创建本机回退目录")}
        } else {
            guard isDirectory(info.st_mode),info.st_uid==getuid(),info.st_mode & 0o077==0 else{throw MavisoUpdateError.invalid("回退目录不受信")}
            let backup=root.appendingPathComponent("Maviso.app",isDirectory:true)
            if FileManager.default.fileExists(atPath:backup.path){let prior=try inspectBundle(backup);try validateBundle(backup,expected:prior);try verifyCodeSignature(backup)}
        }
    }

    public static func savePreviousBundle(_ previous:URL,currentBundleURL:URL)throws {
        let current=currentBundleURL.resolvingSymlinksInPath().standardizedFileURL
        let parent=current.deletingLastPathComponent(),root=parent.appendingPathComponent(".MavisoRollback",isDirectory:true),backup=root.appendingPathComponent("Maviso.app",isDirectory:true)
        try prepareRollbackDirectory(currentBundleURL:current)
        if FileManager.default.fileExists(atPath:backup.path) {
            let old=try inspectBundle(backup);try validateBundle(backup,expected:old);try verifyCodeSignature(backup)
            try MavisoAtomicBundleSwap.exchange(backup,with:previous)
            try? FileManager.default.removeItem(at:previous)
        } else {
            guard rename(previous.path,backup.path)==0 else{throw MavisoUpdateError.install("无法保留旧版本回退副本")}
        }
    }

    public static func sha256(of url:URL)throws->String {
        let descriptor=Darwin.open(url.path,O_RDONLY|O_CLOEXEC|O_NOFOLLOW)
        guard descriptor>=0 else{throw MavisoUpdateError.invalid("无法读取更新资产")}
        defer{close(descriptor)}
        var info=stat();guard fstat(descriptor,&info)==0,isRegular(info.st_mode),info.st_size>=0,info.st_size<=maxArchiveBytes else{throw MavisoUpdateError.invalid("更新资产不是受限普通文件")}
        return try hashDescriptor(descriptor,size:info.st_size).1
    }

    private struct BundleIdentity:Equatable {let identifier:String,version:String,build:String,executable:String}
    private static func targetIdentity(for appURL:URL)throws->MavisoUpdateTargetIdentity {
        let app=try bundleFileIdentity(at:appURL)
        var parent=stat();guard lstat(appURL.deletingLastPathComponent().path,&parent)==0,isDirectory(parent.st_mode) else{throw MavisoUpdateError.invalid("应用安装目录无效")}
        return MavisoUpdateTargetIdentity(bundleDevice:app.device,bundleInode:app.inode,parentDevice:UInt64(parent.st_dev),parentInode:UInt64(parent.st_ino))
    }
    private static func decodeAndVerify(_ data:Data,keys:[String:Data])throws->MavisoUpdateManifest {
        let manifest:MavisoUpdateManifest
        do{manifest=try JSONDecoder().decode(MavisoUpdateManifest.self,from:data)}catch{throw MavisoUpdateError.invalid("清单格式无法解析")}
        try validateFields(manifest)
        guard let rawKey=keys[manifest.keyID],rawKey.count==32,
              SHA256.hash(data:rawKey).map({String(format:"%02x",$0)}).joined().hasPrefix(manifest.keyID),
              let key=try? Curve25519.Signing.PublicKey(rawRepresentation:rawKey),
              let signature=Data(base64Encoded:manifest.signature),signature.count==64,
              key.isValidSignature(signature,for:manifest.signedPayload) else{throw MavisoUpdateError.untrusted}
        return manifest
    }
    private static func validateVersion(_ manifest:MavisoUpdateManifest,current:BundleIdentity)throws {
        let incoming=BundleIdentity(identifier:manifest.bundleIdentifier,version:manifest.version,build:manifest.build,executable:manifest.executable)
        let nextVersion=try versionTuple(incoming.version),oldVersion=try versionTuple(current.version)
        let nextBuild=try buildNumber(incoming.build),oldBuild=try buildNumber(current.build)
        guard incoming.identifier==current.identifier,incoming.executable==current.executable,
              nextBuild>oldBuild,isNewer(nextVersion,than:oldVersion) || nextVersion==oldVersion else{throw MavisoUpdateError.notNewer}
    }
    private static func isNewer(_ candidate:[Int],than installed:[Int])->Bool {
        for (new,old) in zip(candidate,installed) where new != old{return new>old}
        return false
    }
    private static func validateFields(_ m:MavisoUpdateManifest)throws {
        guard m.schemaVersion==1,m.keyID.range(of:#"^[a-f0-9]{16}$"#,options:.regularExpression) != nil,
              m.bundleIdentifier=="app.maviso.Maviso",m.executable=="Maviso",
              m.archiveSHA256.range(of:#"^[a-f0-9]{64}$"#,options:.regularExpression) != nil,
              safeFilename(m.assetName),m.assetName.hasPrefix("Maviso-"),m.assetName.hasSuffix(".zip") else{throw MavisoUpdateError.invalid("清单字段不符合 Maviso 更新格式")}
        _=try versionTuple(m.version);_=try buildNumber(m.build)
        guard let signature=Data(base64Encoded:m.signature),signature.count==64 else{throw MavisoUpdateError.invalid("清单签名格式无效")}
    }
    private static func safeFilename(_ value:String)->Bool {
        !value.isEmpty && value != "." && value != ".." && value==URL(fileURLWithPath:value).lastPathComponent && !value.contains("/") && !value.contains("\\") && !value.contains("..")
    }
    private static func inspectBundle(_ url:URL)throws->BundleIdentity {
        guard try isRegularDirectory(url) else{throw MavisoUpdateError.invalid("应用目录无效")}
        let infoURL=url.appendingPathComponent("Contents/Info.plist")
        let infoData=try readURLRegularFile(infoURL,limit:1024*1024)
        guard let dict=try PropertyListSerialization.propertyList(from:infoData,format:nil) as? [String:Any],
              let identifier=dict["CFBundleIdentifier"] as? String,
              let version=dict["CFBundleShortVersionString"] as? String,
              let build=dict["CFBundleVersion"] as? String,
              let executable=dict["CFBundleExecutable"] as? String,
              dict["CFBundlePackageType"] as? String=="APPL" else{throw MavisoUpdateError.invalid("Info.plist 缺少应用身份或版本")}
        return BundleIdentity(identifier:identifier,version:version,build:build,executable:executable)
    }
    private static func validateBundle(_ url:URL,expected:BundleIdentity)throws {
        guard try isRegularDirectory(url),url.lastPathComponent=="Maviso.app" else{throw MavisoUpdateError.invalid("目标不是 Maviso.app")}
        let identity=try inspectBundle(url)
        guard identity==expected else{throw MavisoUpdateError.invalid("应用身份或版本与签名清单不一致")}
        let contents=url.appendingPathComponent("Contents",isDirectory:true),macOS=contents.appendingPathComponent("MacOS",isDirectory:true)
        guard try isRegularDirectory(contents),try isRegularDirectory(macOS) else{throw MavisoUpdateError.invalid("应用入口目录缺失")}
        let executableURL=macOS.appendingPathComponent(identity.executable)
        let executableInfo=try lstatRegular(executableURL.path)
        guard executableInfo.st_mode & 0o111 != 0,FileManager.default.isExecutableFile(atPath:executableURL.path) else{throw MavisoUpdateError.invalid("主程序入口不可执行")}
    }
    private static func verifyCodeSignature(_ app:URL)throws {
        let process=Process();process.executableURL=URL(fileURLWithPath:"/usr/bin/codesign");process.arguments=["--verify","--deep","--strict","--verbose=0",app.path]
        process.standardOutput=FileHandle.nullDevice;process.standardError=FileHandle.nullDevice
        try runBounded(process,limit:180,timeoutMessage:"系统签名验证器超时")
        guard process.terminationStatus==0 else{throw MavisoUpdateError.invalid("应用代码签名验证失败")}
    }
    private static func versionTuple(_ value:String)throws->[Int] {
        let parts=value.split(separator:".",omittingEmptySubsequences:false),numbers=parts.compactMap{Int($0)}
        guard parts.count==3,parts.allSatisfy({!$0.isEmpty && $0.allSatisfy(\.isNumber)}),numbers.count==3 else{throw MavisoUpdateError.invalid("版本号必须为三段数字")}
        return numbers
    }
    private static func buildNumber(_ value:String)throws->Int {
        guard !value.isEmpty,value.allSatisfy(\.isNumber),let number=Int(value),number>=1 else{throw MavisoUpdateError.invalid("build 必须为正整数")}
        return number
    }
    private static func makeStagingRoot(parent:URL)throws->URL {
        for _ in 0..<8 {
            let root=parent.appendingPathComponent(".MavisoUpdate-\(UUID().uuidString)",isDirectory:true)
            if mkdir(root.path,0o700)==0{return root}
            if errno != EEXIST{throw MavisoUpdateError.install("无法创建私有更新暂存目录")}
        }
        throw MavisoUpdateError.install("无法创建唯一更新暂存目录")
    }
    private static func isPrivateOwnedDirectory(_ url:URL)throws->Bool {
        var info=stat();guard lstat(url.path,&info)==0,isDirectory(info.st_mode),info.st_uid==getuid(),info.st_mode & 0o077==0 else{return false}
        return true
    }
    private static func isRegularDirectory(_ url:URL)throws->Bool {
        let info=try lstatRegular(url.path,allowDirectory:true)
        return isDirectory(info.st_mode)
    }
    private static func readURLRegularFile(_ url:URL,limit:Int64)throws->Data {
        let fd=Darwin.open(url.path,O_RDONLY|O_CLOEXEC|O_NOFOLLOW)
        guard fd>=0 else{throw MavisoUpdateError.invalid("文件不可读")};defer{close(fd)}
        var info=stat();guard fstat(fd,&info)==0,isRegular(info.st_mode),info.st_size>=0,info.st_size<=limit else{throw MavisoUpdateError.invalid("文件类型或大小超出限制")}
        var data=Data(count:Int(info.st_size)),offset=0
        try data.withUnsafeMutableBytes{raw in
            while offset<raw.count {
                let count=Darwin.read(fd,raw.baseAddress!.advanced(by:offset),raw.count-offset)
                if count<0 && errno==EINTR{continue};guard count>0 else{throw MavisoUpdateError.invalid("文件读取不完整")};offset+=count
            }
        }
        return data
    }
    private static func openDirectory(_ url:URL)throws->Int32 {
        let path=url.resolvingSymlinksInPath().standardizedFileURL.path
        let fd=Darwin.open(path,O_RDONLY|O_DIRECTORY|O_CLOEXEC|O_NOFOLLOW)
        guard fd>=0 else{throw MavisoUpdateError.invalid("目录不可访问")}
        var info=stat();guard fstat(fd,&info)==0,isDirectory(info.st_mode) else{close(fd);throw MavisoUpdateError.invalid("需要真实目录")}
        return fd
    }
    private static func readRegularFile(directory:Int32,name:String,limit:Int64)throws->Data {
        let fd=try openRegularAt(directory,name:name,flags:O_RDONLY)
        defer{close(fd)}
        var info=stat();guard fstat(fd,&info)==0,info.st_size>=0,info.st_size<=limit else{throw MavisoUpdateError.invalid("清单大小超出限制")}
        var data=Data(count:Int(info.st_size)),offset=0
        try data.withUnsafeMutableBytes{raw in
            while offset<raw.count {
                let count=Darwin.read(fd,raw.baseAddress!.advanced(by:offset),raw.count-offset)
                if count<0 && errno==EINTR{continue};guard count>0 else{throw MavisoUpdateError.invalid("清单读取不完整")};offset+=count
            }
        }
        return data
    }
    private static func writeRegularFile(directory:Int32,name:String,data:Data,mode:mode_t)throws {
        let fd=openat(directory,name,O_WRONLY|O_CREAT|O_EXCL|O_CLOEXEC|O_NOFOLLOW,mode)
        guard fd>=0 else{throw MavisoUpdateError.install("无法保存受信更新清单")};defer{close(fd)}
        try writeData(data,to:fd);guard fsync(fd)==0 else{throw MavisoUpdateError.install("无法同步更新清单")}
    }
    private static func copyAndHashRegularFile(from source:Int32,sourceName:String,to destination:Int32,destinationName:String,limit:Int64)throws->String {
        let input=try openRegularAt(source,name:sourceName,flags:O_RDONLY);defer{close(input)}
        var before=stat();guard fstat(input,&before)==0,before.st_size>0,before.st_size<=limit else{throw MavisoUpdateError.invalid("更新归档大小超出限制")}
        let output=openat(destination,destinationName,O_WRONLY|O_CREAT|O_EXCL|O_CLOEXEC|O_NOFOLLOW,0o600)
        guard output>=0 else{throw MavisoUpdateError.install("无法复制更新归档到安全暂存区")};defer{close(output)}
        try copyQuarantineAttribute(from:input,to:output)
        var hasher=SHA256(),copied:Int64=0,varBuffer=[UInt8](repeating:0,count:1024*1024)
        while true {
            let count=varBuffer.withUnsafeMutableBufferPointer{Darwin.read(input,$0.baseAddress!,$0.count)}
            if count<0 && errno==EINTR{continue};guard count>=0 else{throw MavisoUpdateError.invalid("读取更新归档失败")};if count==0{break}
            let data=Data(varBuffer.prefix(count));hasher.update(data:data);try writeData(data,to:output);copied+=Int64(count)
            guard copied<=limit else{throw MavisoUpdateError.invalid("更新归档超出大小限制")}
        }
        var after=stat();guard fstat(input,&after)==0,before.st_dev==after.st_dev,before.st_ino==after.st_ino,before.st_size==after.st_size,copied==before.st_size else{throw MavisoUpdateError.invalid("更新归档在读取期间发生变化")}
        guard fsync(output)==0 else{throw MavisoUpdateError.install("无法同步更新归档")}
        return hasher.finalize().map{String(format:"%02x",$0)}.joined()
    }
    private static func hashRegularFile(directory:Int32,name:String,limit:Int64)throws->(Int64,String) {
        let fd=try openRegularAt(directory,name:name,flags:O_RDONLY);defer{close(fd)}
        var info=stat();guard fstat(fd,&info)==0,info.st_size>0,info.st_size<=limit else{throw MavisoUpdateError.invalid("更新归档大小超出限制")}
        let (size,hash)=try hashDescriptor(fd,size:info.st_size);return (size,hash)
    }
    private static func hashDescriptor(_ fd:Int32,size:Int64)throws->(Int64,String) {
        var before=stat();guard fstat(fd,&before)==0,before.st_size==size else{throw MavisoUpdateError.invalid("更新归档元数据无效")}
        var hasher=SHA256(),counted:Int64=0,buffer=[UInt8](repeating:0,count:1024*1024)
        while true {
            let count=buffer.withUnsafeMutableBufferPointer{Darwin.read(fd,$0.baseAddress!,$0.count)}
            if count<0 && errno==EINTR{continue};guard count>=0 else{throw MavisoUpdateError.invalid("更新归档读取失败")};if count==0{break}
            hasher.update(data:Data(buffer.prefix(count)));counted+=Int64(count)
        }
        var after=stat();guard fstat(fd,&after)==0,before.st_dev==after.st_dev,before.st_ino==after.st_ino,before.st_size==after.st_size,counted==size else{throw MavisoUpdateError.invalid("更新归档在验证期间发生变化")}
        return (counted,hasher.finalize().map{String(format:"%02x",$0)}.joined())
    }
    private static func openRegularAt(_ directory:Int32,name:String,flags:Int32)throws->Int32 {
        guard safeFilename(name) else{throw MavisoUpdateError.invalid("文件名无效")}
        let fd=openat(directory,name,flags|O_CLOEXEC|O_NOFOLLOW)
        guard fd>=0 else{throw MavisoUpdateError.invalid("文件不可访问")}
        var info=stat();guard fstat(fd,&info)==0,isRegular(info.st_mode) else{close(fd);throw MavisoUpdateError.invalid("拒绝符号链接或非普通文件")}
        return fd
    }
    private static func lstatRegular(_ path:String,allowDirectory:Bool=false)throws->stat {
        var info=stat();guard lstat(path,&info)==0,(isRegular(info.st_mode) || allowDirectory && isDirectory(info.st_mode)) else{throw MavisoUpdateError.invalid("拒绝符号链接或特殊文件")};return info
    }
    private static func writeData(_ data:Data,to fd:Int32)throws {
        try data.withUnsafeBytes{raw in
            var offset=0
            while offset<raw.count {
                let count=Darwin.write(fd,raw.baseAddress!.advanced(by:offset),raw.count-offset)
                if count<0 && errno==EINTR{continue};guard count>0 else{throw MavisoUpdateError.install("写入更新暂存失败")};offset+=count
            }
        }
    }
    private static func copyQuarantineAttribute(from source:Int32,to destination:Int32)throws {
        let name="com.apple.quarantine",length=fgetxattr(source,name,nil,0,0,0)
        if length<0 {
            if errno==ENOATTR{return}
            throw MavisoUpdateError.invalid("无法读取下载包的 quarantine 标记")
        }
        guard length<=16*1024 else{throw MavisoUpdateError.invalid("下载包 quarantine 标记超出限制")}
        guard length>0 else{return}
        var bytes=[UInt8](repeating:0,count:length)
        let read=bytes.withUnsafeMutableBytes{fgetxattr(source,name,$0.baseAddress,$0.count,0,0)}
        guard read==length else{throw MavisoUpdateError.invalid("读取下载包的 quarantine 标记失败")}
        let written=bytes.withUnsafeBytes{fsetxattr(destination,name,$0.baseAddress,$0.count,0,0)}
        guard written==0 else{throw MavisoUpdateError.install("无法保留下载包的 quarantine 标记")}
    }
    private static func fsyncDirectory(_ fd:Int32)throws {guard fsync(fd)==0 else{throw MavisoUpdateError.install("无法同步更新暂存目录")}}
    private static func isRegular(_ mode:mode_t)->Bool{mode & mode_t(S_IFMT)==mode_t(S_IFREG)}
    private static func isDirectory(_ mode:mode_t)->Bool{mode & mode_t(S_IFMT)==mode_t(S_IFDIR)}
    private static func runDitto(_ archive:URL,into destination:URL)throws {
        let process=Process();process.executableURL=URL(fileURLWithPath:"/usr/bin/ditto");process.arguments=["-x","-k","--sequesterRsrc","--rsrc",archive.path,destination.path]
        process.standardOutput=FileHandle.nullDevice;process.standardError=FileHandle.nullDevice
        try runBounded(process,limit:900,timeoutMessage:"系统归档解压器超时")
        guard process.terminationStatus==0 else{throw MavisoUpdateError.invalid("ZIP 归档无法安全解压")}
    }
    private static func runBounded(_ process:Process,limit:TimeInterval,timeoutMessage:String)throws {
        do{try process.run()}catch{throw MavisoUpdateError.install("无法启动系统验证工具")}
        let deadline=ProcessInfo.processInfo.systemUptime+limit
        while process.isRunning && ProcessInfo.processInfo.systemUptime<deadline{Thread.sleep(forTimeInterval:0.1)}
        if process.isRunning {
            process.terminate()
            let terminationDeadline=ProcessInfo.processInfo.systemUptime+2
            while process.isRunning && ProcessInfo.processInfo.systemUptime<terminationDeadline{Thread.sleep(forTimeInterval:0.1)}
            if process.isRunning{_ = kill(process.processIdentifier,SIGKILL)}
            let reapDeadline=ProcessInfo.processInfo.systemUptime+2
            while process.isRunning && ProcessInfo.processInfo.systemUptime<reapDeadline{Thread.sleep(forTimeInterval:0.1)}
            throw MavisoUpdateError.install(timeoutMessage)
        }
        process.waitUntilExit()
    }
}
