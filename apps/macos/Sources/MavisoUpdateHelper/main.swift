import Foundation
import MavisoNative

@main enum MavisoUpdateHelperMain {
    static func main(){
        let args=Array(CommandLine.arguments.dropFirst())
        do {
            switch args.first ?? "" {
            case "--install" where args.count==9:
                guard let target=targetIdentity(args,5) else{throw MavisoUpdateError.invalid("安装目录身份参数无效")}
                try MavisoUpdateHelperRunner.install(manifestURL:URL(fileURLWithPath:args[1]),currentBundleURL:URL(fileURLWithPath:args[2]),controlRoot:URL(fileURLWithPath:args[3]),parentPID:Int32(args[4]) ?? -1,expectedTargetIdentity:target)
            case "--install-isolated" where args.count==10:
                guard let target=targetIdentity(args,5) else{throw MavisoUpdateError.invalid("安装目录身份参数无效")}
                try MavisoUpdateHelperRunner.install(manifestURL:URL(fileURLWithPath:args[1]),currentBundleURL:URL(fileURLWithPath:args[2]),controlRoot:URL(fileURLWithPath:args[3]),parentPID:Int32(args[4]) ?? -1,expectedTargetIdentity:target,isolatedDocumentRoot:URL(fileURLWithPath:args[9]))
            case "--bootstrap" where args.count==3:
                try bootstrap(manifest:URL(fileURLWithPath:args[1]),app:URL(fileURLWithPath:args[2]),isolatedRoot:nil)
            case "--bootstrap-isolated" where args.count==4:
                try bootstrap(manifest:URL(fileURLWithPath:args[1]),app:URL(fileURLWithPath:args[2]),isolatedRoot:URL(fileURLWithPath:args[3]))
            case "--rollback" where args.count==8:
                guard let target=targetIdentity(args,4) else{throw MavisoUpdateError.invalid("回退目录身份参数无效")}
                try MavisoUpdateHelperRunner.rollback(currentBundleURL:URL(fileURLWithPath:args[1]),controlRoot:URL(fileURLWithPath:args[2]),parentPID:Int32(args[3]) ?? -1,expectedTargetIdentity:target)
            case "--rollback-isolated" where args.count==9:
                guard let target=targetIdentity(args,4) else{throw MavisoUpdateError.invalid("回退目录身份参数无效")}
                try MavisoUpdateHelperRunner.rollback(currentBundleURL:URL(fileURLWithPath:args[1]),controlRoot:URL(fileURLWithPath:args[2]),parentPID:Int32(args[3]) ?? -1,expectedTargetIdentity:target,isolatedDocumentRoot:URL(fileURLWithPath:args[8]))
            default:
                fputs("Usage: MavisoUpdateHelper --install <manifest> <Maviso.app> <control-root> <pid> <bundle-dev> <bundle-ino> <parent-dev> <parent-ino> | --install-isolated <manifest> <Maviso.app> <control-root> <pid> <bundle-dev> <bundle-ino> <parent-dev> <parent-ino> <isolated-root> | --bootstrap <manifest> <Maviso.app> | --bootstrap-isolated <manifest> <Maviso.app> <isolated-root> | --rollback <Maviso.app> <control-root> <pid> <bundle-dev> <bundle-ino> <parent-dev> <parent-ino> | --rollback-isolated <Maviso.app> <control-root> <pid> <bundle-dev> <bundle-ino> <parent-dev> <parent-ino> <isolated-root>\n",stderr)
                exit(64)
            }
            print("MAVISO_UPDATE_HELPER_FINISHED")
        } catch {
            fputs("MAVISO_UPDATE_HELPER_FAILED: \(error.localizedDescription)\n",stderr)
            exit(1)
        }
    }

    private static func targetIdentity(_ args:[String],_ index:Int)->MavisoUpdateTargetIdentity? {
        guard args.count>index+3,let bundleDevice=UInt64(args[index]),let bundleInode=UInt64(args[index+1]),let parentDevice=UInt64(args[index+2]),let parentInode=UInt64(args[index+3]) else{return nil}
        return MavisoUpdateTargetIdentity(bundleDevice:bundleDevice,bundleInode:bundleInode,parentDevice:parentDevice,parentInode:parentInode)
    }

    private static func bootstrap(manifest:URL,app:URL,isolatedRoot:URL?)throws {
        let control=try MavisoUpdateControl.create()
        let update: MavisoVerifiedUpdate
        do{update=try MavisoUpdatePackage.verify(manifestURL:manifest,currentBundleURL:app)}catch{MavisoUpdateControl.remove(control.root);throw error}
        do{try MavisoUpdateHelperRunner.install(manifestURL:update.manifestURL,currentBundleURL:app,controlRoot:control.root,parentPID:0,expectedTargetIdentity:update.targetIdentity,isolatedDocumentRoot:isolatedRoot)}catch{
            if MavisoUpdateStatusFile.read(from:control.root)?.state != "recoveryRequired"{MavisoUpdatePackage.discard(update);MavisoUpdateControl.remove(control.root)}
            throw error
        }
    }
}
