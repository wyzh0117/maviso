import AppKit
import MavisoNative

final class MavisoUpdateMenuController:NSObject,NSMenuItemValidation {
    static let shared=MavisoUpdateMenuController()
    private let releasesURL=URL(string:"https://github.com/wyzh0117/maviso/releases")!
    private var busyPanel:NSPanel?
    private var timer:Timer?
    private var currentUpdate:MavisoVerifiedUpdate?
    private var controlRoot:URL?
    private var helper:Process?
    private var readyPromptShown=false
    private var verifying=false
    private var recoveryRequired=false
    private var isolatedAcceptanceRoot:URL?

    func install(in menu:NSMenu,isolatedAcceptanceRoot:URL?=nil){
        self.isolatedAcceptanceRoot=isolatedAcceptanceRoot
        menu.addItem(.separator())
        let check=NSMenuItem(title:"检查更新…",action:#selector(checkForUpdates),keyEquivalent:"");check.target=self;menu.addItem(check)
        let install=NSMenuItem(title:"安装已下载的更新…",action:#selector(installDownloadedUpdate),keyEquivalent:"");install.target=self;menu.addItem(install)
        let rollback=NSMenuItem(title:"回退到上一版本…",action:#selector(rollback),keyEquivalent:"");rollback.target=self;menu.addItem(rollback)
    }

    func validateMenuItem(_ menuItem:NSMenuItem)->Bool {
        timer==nil && !verifying && !recoveryRequired
    }

    @objc private func checkForUpdates(){
        let alert=NSAlert();alert.messageText="检查 Maviso 更新";alert.informativeText="将在浏览器中打开 Maviso Releases。请下载 Maviso-update.json 与清单指定的 ZIP，再返回此处安装。Maviso 不会请求或保存 GitHub token。";alert.addButton(withTitle:"打开 Releases");alert.addButton(withTitle:"取消")
        if alert.runModal() == .alertFirstButtonReturn{NSWorkspace.shared.open(releasesURL)}
    }

    @objc private func installDownloadedUpdate(){
        guard timer==nil,!verifying,!recoveryRequired,let app=productBundleURL() else{return}
        guard hasOnlyThisMavisoInstance(at:app) else{showError("请先关闭其它 Maviso 窗口，再更新。当前运行的应用没有更改。") ;return}
        let panel=NSOpenPanel();panel.title="选择已下载的 Maviso 更新包文件夹";panel.prompt="验证更新";panel.message="选择同时包含 Maviso-update.json 与清单指定 ZIP 的文件夹。Maviso 只读取这两个文件。";panel.canChooseDirectories=true;panel.canChooseFiles=false
        guard panel.runModal() == .OK,let packageDirectory=panel.url else{return}
        let manifestURL=packageDirectory.appendingPathComponent("Maviso-update.json",isDirectory:false)
        verifying=true
        setBusy("正在验证发行签名、归档摘要和应用入口…")
        DispatchQueue.global(qos:.userInitiated).async{
            let hasScopedAccess=packageDirectory.startAccessingSecurityScopedResource()
            defer{if hasScopedAccess{packageDirectory.stopAccessingSecurityScopedResource()}}
            let result=Result{try MavisoUpdatePackage.verify(manifestURL:manifestURL,currentBundleURL:app)}
            DispatchQueue.main.async{
                self.verifying=false
                self.closeBusy()
                switch result {
                case .failure(let error):self.showError(error.localizedDescription)
                case .success(let update):self.confirmAndPrepare(update)
                }
            }
        }
    }

    @objc private func rollback(){
        guard timer==nil,!recoveryRequired,let app=productBundleURL() else{return}
        guard hasOnlyThisMavisoInstance(at:app) else{showError("请先关闭其它 Maviso 窗口，再回退。") ;return}
        guard let info=try? MavisoUpdatePackage.rollbackInfo(currentBundleURL:app) else{showError("没有可用且通过本机代码完整性检查的上一版本。") ;return}
        let alert=NSAlert();alert.messageText="回退到 Maviso \(info.version) (build \(info.build))？";alert.informativeText="macOS LaunchServices 会重新启动上一版本。当前版本会保留为回切副本；项目文件、设置和 Keychain 数据均在应用包外。系统隔离与 Gatekeeper 检查照常生效。";alert.addButton(withTitle:"退出并回退");alert.addButton(withTitle:"取消")
        guard alert.runModal() == .alertFirstButtonReturn else{return}
        do {
            let control=try MavisoUpdateControl.create()
            let identity=identityArguments(info.currentIdentity)
            var arguments=["--rollback",app.path,control.root.path,String(ProcessInfo.processInfo.processIdentifier)]+identity
            if let isolatedRoot=isolatedAcceptanceRoot{arguments=["--rollback-isolated",app.path,control.root.path,String(ProcessInfo.processInfo.processIdentifier)]+identity+[isolatedRoot.path]}
            let process=try launchHelper(arguments,interactiveRecovery:isolatedAcceptanceRoot == nil)
            helper=process
            NSApp.terminate(nil)
        } catch {showError(error.localizedDescription)}
    }

    private func confirmAndPrepare(_ update:MavisoVerifiedUpdate){
        let alert=NSAlert();alert.messageText="安装 Maviso \(update.manifest.version) (build \(update.manifest.build))？";alert.informativeText="清单由本机固定的 Ed25519 发行公钥签名，ZIP 摘要、应用身份、版本和主程序入口均已验证。安装会退出并通过 macOS LaunchServices 重启；Maviso 只替换应用包并保留上一版本用于回退。用户资料、模型设置和 Keychain 数据不在应用包内。下载包的 quarantine 与 Gatekeeper 检查不会被移除或绕过。";alert.addButton(withTitle:"验证并准备安装");alert.addButton(withTitle:"取消")
        guard alert.runModal() == .alertFirstButtonReturn else{MavisoUpdatePackage.discard(update);return}
        do {
            guard hasOnlyThisMavisoInstance(at:update.currentBundleURL) else{throw MavisoUpdateError.install("检测到其它 Maviso 实例；原应用保持不变")}
            let control=try MavisoUpdateControl.create()
            let identity=identityArguments(update.targetIdentity)
            var arguments=["--install",update.manifestURL.path,update.currentBundleURL.path,control.root.path,String(ProcessInfo.processInfo.processIdentifier)]+identity
            if let isolatedRoot=isolatedAcceptanceRoot{arguments=["--install-isolated",update.manifestURL.path,update.currentBundleURL.path,control.root.path,String(ProcessInfo.processInfo.processIdentifier)]+identity+[isolatedRoot.path]}
            let process=try launchHelper(arguments,interactiveRecovery:isolatedAcceptanceRoot == nil)
            currentUpdate=update;controlRoot=control.root;helper=process;readyPromptShown=false
            setBusy("正在安全解压更新包并验证应用签名…")
            timer=Timer.scheduledTimer(withTimeInterval:0.25,repeats:true){[weak self]_ in self?.pollInstallStatus()}
        } catch {MavisoUpdatePackage.discard(update);showError(error.localizedDescription)}
    }

    private func pollInstallStatus(){
        guard let controlRoot else{return}
        let status=MavisoUpdateStatusFile.read(from:controlRoot)
        if helper?.isRunning == false,
           (status == nil || ["ready","verifying","installing"].contains(status?.state ?? "")) {
            handleUnexpectedHelperExit()
            return
        }
        guard let status else{return}
        switch status.state {
        case "ready":
            guard !readyPromptShown,let update=currentUpdate,let decisionRoot=self.controlRoot,let decisionHelper=helper else{return}
            readyPromptShown=true;closeBusy()
            let alert=NSAlert();alert.messageText="Maviso \(update.manifest.version) (build \(update.manifest.build)) 已通过验证。";alert.informativeText="现在退出应用并安装。若启动健康检查失败，更新器会原子恢复旧版本。";alert.addButton(withTitle:"退出并安装");alert.addButton(withTitle:"稍后")
            let install=alert.runModal() == .alertFirstButtonReturn
            let decisionTime=MavisoUpdateDecisionFile.monotonicNow(),installDeadline=MavisoUpdateDecisionFile.installDeadline(from:decisionTime)
            let latest=MavisoUpdateStatusFile.read(from:decisionRoot),helperIsRunning=decisionHelper.isRunning
            guard self.controlRoot==decisionRoot,helper === decisionHelper,latest?.state=="ready",helperIsRunning else{
                if self.controlRoot==decisionRoot,helper === decisionHelper,!helperIsRunning,
                   latest==nil || ["ready","verifying","installing"].contains(latest?.state ?? "") {handleUnexpectedHelperExit()}
                return
            }
            do {
                if install {
                    try MavisoUpdateDecisionFile.publishInstall(deadline:installDeadline,to:decisionRoot)
                    NSApp.terminate(nil)
                } else {
                    try MavisoUpdateDecisionFile.publishCancel(to:decisionRoot)
                }
            } catch {
                timer?.invalidate();timer=nil;closeBusy();recoveryRequired=true
                showError("更新操作未能提交（\(error.localizedDescription)），当前应用保持打开；请退出后重新打开再试。")
            }
        case "verifying","installing":if busyPanel==nil{setBusy("正在安全解压更新包并验证应用签名…")}
        case "recoveryRequired":
            stopPolling();closeBusy();recoveryRequired=true;showError(status.message ?? status.state)
        case "failed","rolledBack","rollbackFailed","succeededRollbackAt":
            stopPolling();closeBusy();showError(status.message ?? status.state);cleanupControl()
        case "cancelled":stopPolling();closeBusy();cleanupControl()
        case "succeeded":stopPolling();closeBusy();cleanupControl()
        default:break
        }
    }

    private func handleUnexpectedHelperExit(){
        closeBusy()
        guard let update=currentUpdate else {
            stopPolling()
            recoveryRequired=true
            showError("更新助手意外退出，且无法确认当前应用状态。请保留更新暂存文件与控制目录并联系支持。")
            return
        }
        do {
            try MavisoUpdatePackage.requireCurrentTargetUnchanged(update)
            MavisoUpdatePackage.discard(update)
            stopPolling()
            cleanupControl()
            showError("更新助手意外退出；已确认当前应用未变化，更新已取消。")
        } catch {
            let stagingPath=update.stagingRoot.path
            stopPolling()
            recoveryRequired=true
            showError("更新助手意外退出，无法确认当前应用是否已交换。为保留恢复依据，更新暂存文件 \(stagingPath) 与控制目录均已保留；请勿再次安装或删除这些文件。")
        }
    }

    private func launchHelper(_ arguments:[String],interactiveRecovery:Bool=false)throws->Process {
        guard let app=productBundleURL() else{throw MavisoUpdateError.install("无法确定当前 Maviso 应用包")}
        let executable=app.appendingPathComponent("Contents/Resources/Helpers/MavisoUpdateHelper")
        guard FileManager.default.isExecutableFile(atPath:executable.path) else{throw MavisoUpdateError.install("当前应用不包含受信更新助手")}
        let process=Process();process.executableURL=executable;process.arguments=arguments;process.standardOutput=FileHandle.nullDevice;process.standardError=FileHandle.nullDevice
        let environment=ProcessInfo.processInfo.environment;var helperEnvironment=environment.filter{["HOME","USER","LOGNAME","TMPDIR","LANG"].contains($0.key)}
        if interactiveRecovery{helperEnvironment["MAVISO_INTERACTIVE_RECOVERY_ALERT"]="1"}
        process.environment=helperEnvironment
        try process.run();return process
    }
    private func productBundleURL()->URL? {
        let url=Bundle.main.bundleURL.resolvingSymlinksInPath().standardizedFileURL
        return url.pathExtension=="app" ? url:nil
    }
    private func identityArguments(_ identity:MavisoUpdateTargetIdentity)->[String] {
        [String(identity.bundleDevice),String(identity.bundleInode),String(identity.parentDevice),String(identity.parentInode)]
    }
    private func hasOnlyThisMavisoInstance(at app:URL)->Bool {
        let current=app.resolvingSymlinksInPath().standardizedFileURL
        return !NSRunningApplication.runningApplications(withBundleIdentifier:"app.maviso.Maviso").contains{$0.processIdentifier != ProcessInfo.processInfo.processIdentifier && $0.bundleURL?.resolvingSymlinksInPath().standardizedFileURL==current}
            && current.lastPathComponent=="Maviso.app"
    }
    private func setBusy(_ message:String){
        let panel=NSPanel(contentRect:NSRect(x:0,y:0,width:390,height:94),styleMask:[.titled],backing:.buffered,defer:false);panel.title="Maviso 更新";panel.isFloatingPanel=true
        let label=NSTextField(labelWithString:message);label.frame=NSRect(x:56,y:42,width:310,height:34);label.lineBreakMode = .byWordWrapping
        let spinner=NSProgressIndicator(frame:NSRect(x:20,y:45,width:20,height:20));spinner.style = .spinning;spinner.isIndeterminate=true;spinner.startAnimation(nil)
        panel.contentView?.addSubview(label);panel.contentView?.addSubview(spinner);panel.center();panel.makeKeyAndOrderFront(nil);busyPanel=panel
    }
    private func closeBusy(){busyPanel?.close();busyPanel=nil}
    private func stopPolling(){timer?.invalidate();timer=nil;currentUpdate=nil;helper=nil;readyPromptShown=false}
    private func cleanupControl(){if let controlRoot,let root=try? MavisoUpdateControl.paths(controlRoot).root{try? FileManager.default.removeItem(at:root)};controlRoot=nil}
    private func showError(_ message:String){let alert=NSAlert();alert.messageText="Maviso 更新未完成";alert.informativeText=message;alert.addButton(withTitle:"好");alert.runModal()}
}

enum MavisoUpdateHealth {
    static func confirmIfRequested(){
        guard let argument=CommandLine.arguments.first(where:{$0.hasPrefix("--maviso-update-health-root=")}) else{return}
        let path=String(argument.dropFirst("--maviso-update-health-root=".count))
        guard path.hasPrefix("/"),!path.contains("\0") else{return}
        _=MavisoUpdateControl.confirmStartup(root:URL(fileURLWithPath:path,isDirectory:true))
    }
}
