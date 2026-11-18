import AppKit
import Foundation
import MavisoNative

@main enum MavisoUpdateHelperMain {
    @MainActor static func main(){
        let args=Array(CommandLine.arguments.dropFirst())
        do {
            switch args.first ?? "" {
            case "--install" where args.count==9:
                guard let target=targetIdentity(args,5) else{throw MavisoUpdateError.invalid("安装目录身份参数无效")}
                let outcome=try MavisoUpdateHelperRunner.install(manifestURL:URL(fileURLWithPath:args[1]),currentBundleURL:URL(fileURLWithPath:args[2]),controlRoot:URL(fileURLWithPath:args[3]),parentPID:Int32(args[4]) ?? -1,expectedTargetIdentity:target)
                if ProcessInfo.processInfo.environment["MAVISO_INTERACTIVE_RECOVERY_ALERT"]=="1",let outcome{presentUpdateOutcomeAlert(outcome)}
                try MavisoUpdateHelperRunner.requireNoInstallRecovery(outcome)
            case "--install-isolated" where args.count==10:
                guard let target=targetIdentity(args,5) else{throw MavisoUpdateError.invalid("安装目录身份参数无效")}
                let recovery=try MavisoUpdateHelperRunner.install(manifestURL:URL(fileURLWithPath:args[1]),currentBundleURL:URL(fileURLWithPath:args[2]),controlRoot:URL(fileURLWithPath:args[3]),parentPID:Int32(args[4]) ?? -1,expectedTargetIdentity:target,isolatedDocumentRoot:URL(fileURLWithPath:args[9]))
                try MavisoUpdateHelperRunner.requireNoInstallRecovery(recovery)
            case "--bootstrap" where args.count==3:
                let recovery=try bootstrap(manifest:URL(fileURLWithPath:args[1]),app:URL(fileURLWithPath:args[2]),isolatedRoot:nil)
                try MavisoUpdateHelperRunner.requireNoInstallRecovery(recovery)
            case "--bootstrap-isolated" where args.count==4:
                let recovery=try bootstrap(manifest:URL(fileURLWithPath:args[1]),app:URL(fileURLWithPath:args[2]),isolatedRoot:URL(fileURLWithPath:args[3]))
                try MavisoUpdateHelperRunner.requireNoInstallRecovery(recovery)
            case "--rollback" where args.count==8:
                guard let target=targetIdentity(args,4) else{throw MavisoUpdateError.invalid("回退目录身份参数无效")}
                let recovery=try MavisoUpdateHelperRunner.rollback(currentBundleURL:URL(fileURLWithPath:args[1]),controlRoot:URL(fileURLWithPath:args[2]),parentPID:Int32(args[3]) ?? -1,expectedTargetIdentity:target)
                if ProcessInfo.processInfo.environment["MAVISO_INTERACTIVE_RECOVERY_ALERT"]=="1",let recovery{presentUpdateOutcomeAlert(recovery)}
            case "--rollback-isolated" where args.count==9:
                guard let target=targetIdentity(args,4) else{throw MavisoUpdateError.invalid("回退目录身份参数无效")}
                _=try MavisoUpdateHelperRunner.rollback(currentBundleURL:URL(fileURLWithPath:args[1]),controlRoot:URL(fileURLWithPath:args[2]),parentPID:Int32(args[3]) ?? -1,expectedTargetIdentity:target,isolatedDocumentRoot:URL(fileURLWithPath:args[8]))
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

    private static func presentUpdateOutcomeAlert(_ status:MavisoUpdateStatus){
        let title:String, fallback:String, style:NSAlert.Style
        switch status.state {
        case "rolledBack":
            title="Maviso 已恢复到上一版本"
            fallback="未能完成更新，已恢复上一版本。"
            style = .informational
        case "recoveryRequired":
            title="Maviso 更新需要手动恢复"
            fallback="两份应用包均已保留，请检查当前应用包与回退副本。"
            style = .critical
        default:return
        }
        let application=NSApplication.shared
        application.setActivationPolicy(.regular)
        let alert=NSAlert();alert.alertStyle=style;alert.messageText=title;alert.informativeText=status.message ?? fallback;alert.addButton(withTitle:"好")
        application.activate(ignoringOtherApps:true)
        alert.runModal()
    }

    private static func targetIdentity(_ args:[String],_ index:Int)->MavisoUpdateTargetIdentity? {
        guard args.count>index+3,let bundleDevice=UInt64(args[index]),let bundleInode=UInt64(args[index+1]),let parentDevice=UInt64(args[index+2]),let parentInode=UInt64(args[index+3]) else{return nil}
        return MavisoUpdateTargetIdentity(bundleDevice:bundleDevice,bundleInode:bundleInode,parentDevice:parentDevice,parentInode:parentInode)
    }

    private static func bootstrap(manifest:URL,app:URL,isolatedRoot:URL?)throws->MavisoUpdateStatus? {
        let control=try MavisoUpdateControl.create()
        let update: MavisoVerifiedUpdate
        do{update=try MavisoUpdatePackage.verify(manifestURL:manifest,currentBundleURL:app)}catch{MavisoUpdateControl.remove(control.root);throw error}
        let recovery:MavisoUpdateStatus?
        do{recovery=try MavisoUpdateHelperRunner.install(manifestURL:update.manifestURL,currentBundleURL:app,controlRoot:control.root,parentPID:0,expectedTargetIdentity:update.targetIdentity,isolatedDocumentRoot:isolatedRoot)}catch{
            if MavisoUpdateStatusFile.read(from:control.root)?.state != "recoveryRequired"{MavisoUpdatePackage.discard(update);MavisoUpdateControl.remove(control.root)}
            throw error
        }
        return recovery
    }
}
