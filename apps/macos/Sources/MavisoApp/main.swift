import AppKit
import MavisoNative
import Darwin
final class AppDelegate:NSObject,NSApplicationDelegate {
    var controller:WorkspaceWindowController?
    private var zoomStatusItem:NSMenuItem?
    private var exactZoomItem:NSMenuItem?
    private let isolatedSession:IsolatedAcceptanceSession?,isolatedAutoClose:Bool,isolatedCloseLastWindow:Bool,isolatedSlowWorkerShutdown:Bool
    private var isolatedTerminationStarted=false
    private var isolatedWorkerStopped=false
    private var isolatedLastWindowCloseStartedAt:TimeInterval?
    private var isolatedTerminationState=IsolatedAcceptanceTerminationState()
    init(isolatedSession:IsolatedAcceptanceSession?=nil,isolatedAutoClose:Bool=false,isolatedCloseLastWindow:Bool=false,isolatedSlowWorkerShutdown:Bool=false){self.isolatedSession=isolatedSession;self.isolatedAutoClose=isolatedAutoClose;self.isolatedCloseLastWindow=isolatedCloseLastWindow;self.isolatedSlowWorkerShutdown=isolatedSlowWorkerShutdown;super.init()}
    @objc private func zoomIn(_ sender:Any?){setZoom((controller?.workspaceZoom ?? 1)+0.1)}
    @objc private func zoomOut(_ sender:Any?){setZoom((controller?.workspaceZoom ?? 1)-0.1)}
    @objc private func actualSize(_ sender:Any?){setZoom(1)}
    @objc private func exactZoom(_ sender:Any?){setZoom(1.15)}
    private func setZoom(_ value:Double){controller?.setWorkspaceZoom(value);updateZoomMenu()}
    private func updateZoomMenu(){
        let zoom=controller?.workspaceZoom ?? 1
        zoomStatusItem?.title=String(format:"当前缩放：%.0f%%",zoom*100)
        exactZoomItem?.state=abs(zoom-1.15)<0.001 ? .on:.off
    }
    func applicationDidFinishLaunching(_ notification:Notification) {
        if !NativeResources.isProofBundle && !FileManager.default.fileExists(atPath:NativeResources.workspace.appendingPathComponent("index.html").path){
            let alert=NSAlert();alert.messageText="Maviso 应用包不完整";alert.informativeText="缺少受信任工作区。请重新构建完整应用；不会用架构验证页面替代产品。";alert.runModal();NSApp.terminate(nil);return
        }
        let main=NSMenu();let item=NSMenuItem();main.addItem(item)
        let appMenu=NSMenu()
        appMenu.addItem(withTitle:"退出 Maviso",action:#selector(NSApplication.terminate(_:)),keyEquivalent:"q");item.submenu=appMenu
        let editItem=NSMenuItem(title:"编辑",action:nil,keyEquivalent:"");main.addItem(editItem)
        let edit=NSMenu(title:"编辑")
        for (title,action,key) in [("撤销","undo:","z"),("剪切","cut:","x"),("复制","copy:","c"),("粘贴","paste:","v"),("全选","selectAll:","a")] {edit.addItem(withTitle:title,action:NSSelectorFromString(action),keyEquivalent:key)}
        editItem.submenu=edit;NSApp.mainMenu=main
        let viewItem=NSMenuItem(title:"视图",action:nil,keyEquivalent:"");main.addItem(viewItem)
        let view=NSMenu(title:"视图")
        view.addItem(withTitle:"放大",action:#selector(zoomIn(_:)),keyEquivalent:"=")
        view.addItem(withTitle:"缩小",action:#selector(zoomOut(_:)),keyEquivalent:"-")
        view.addItem(withTitle:"实际大小",action:#selector(actualSize(_:)),keyEquivalent:"0")
        exactZoomItem=NSMenuItem(title:"缩放至 115%",action:#selector(exactZoom(_:)),keyEquivalent:"1")
        exactZoomItem?.keyEquivalentModifierMask=[.command,.shift]
        if let exactZoomItem{view.addItem(exactZoomItem)}
        view.addItem(.separator())
        zoomStatusItem=NSMenuItem(title:"当前缩放：100%",action:nil,keyEquivalent:"")
        zoomStatusItem?.isEnabled=false
        if let zoomStatusItem{view.addItem(zoomStatusItem)}
        for zoomItem in view.items where zoomItem.action != nil {zoomItem.target=self}
        viewItem.submenu=view
        controller=WorkspaceWindowController(acceptanceSession:isolatedSession,themePreferences:isolatedSession == nil ? StandardThemePreferences():VolatileThemePreferences())
        updateZoomMenu()
        if let isolatedSession{
            controller?.onAcceptanceReady={ [weak self] in
                guard let self else{return}
                do{try isolatedSession.markReady();print("MAVISO_ISOLATED_READY \(isolatedSession.root.path)");fflush(stdout)}catch{fputs("MAVISO_ISOLATED_READY_ERROR\n",stderr);fflush(stderr);NSApp.terminate(nil);return}
                if self.isolatedAutoClose{
                    fputs("MAVISO_ISOLATED_AUTOCLOSE_SCHEDULED\n",stderr);fflush(stderr)
                    DispatchQueue.main.asyncAfter(deadline:.now()+0.35){
                        self.prepareIsolatedTermination(source:"ready")
                    }
                }
                if self.isolatedCloseLastWindow{
                    fputs("MAVISO_ISOLATED_LAST_WINDOW_CLOSE_SCHEDULED\n",stderr);fflush(stderr)
                    DispatchQueue.main.asyncAfter(deadline:.now()+0.35){
                        guard let window=self.controller?.window else{
                            fputs("MAVISO_ISOLATED_LAST_WINDOW_MISSING\n",stderr);fflush(stderr)
                            self.prepareIsolatedTermination(source:"missing-window");return
                        }
                        fputs("MAVISO_ISOLATED_LAST_WINDOW_CLOSE_BEGIN\n",stderr);fflush(stderr)
                        self.isolatedLastWindowCloseStartedAt=ProcessInfo.processInfo.systemUptime
                        window.close()
                    }
                }
            }
            if isolatedAutoClose || isolatedCloseLastWindow{Task{@MainActor in
                try? await Task.sleep(nanoseconds:25_000_000_000)
                if !isolatedSession.ownerMarkerExists{return}
                fputs("MAVISO_ISOLATED_STARTUP_TIMEOUT\n",stderr);fflush(stderr)
                self.prepareIsolatedTermination(source:"startup-timeout")
            }}
        }
        if isolatedAutoClose{fputs("MAVISO_ISOLATED_AUTOCLOSE_ARMED\n",stderr);fflush(stderr)}
        if isolatedCloseLastWindow{fputs("MAVISO_ISOLATED_LAST_WINDOW_CLOSE_ARMED\n",stderr);fflush(stderr)}
        controller?.present()
    }
    private func prepareIsolatedTermination(source:String){
        guard (isolatedAutoClose || isolatedCloseLastWindow),isolatedSession != nil,!isolatedTerminationStarted else{return}
        isolatedTerminationStarted=true
        fputs("MAVISO_ISOLATED_TERMINATE_REQUESTED source=\(source)\n",stderr);fflush(stderr)
        Task{@MainActor [weak self] in
            guard let self else{return}
            fputs("MAVISO_ISOLATED_WORKER_STOP_BEGIN\n",stderr);fflush(stderr)
            let stopped=await self.controller?.stopForIsolatedTermination() ?? true
            self.isolatedWorkerStopped=stopped
            _=self.isolatedTerminationState.finishWorkerStop(stopped:stopped)
            fputs("MAVISO_ISOLATED_WORKER_STOP_FINISHED stopped=\(stopped)\n",stderr);fflush(stderr)
            self.isolatedSession?.credentials.clear()
            NSApp.terminate(nil)
        }
    }
    func applicationShouldTerminate(_ sender:NSApplication)->NSApplication.TerminateReply{
        if let isolatedSession{
            fputs("MAVISO_ISOLATED_TERMINATE_CALLBACK\n",stderr);fflush(stderr)
            if isolatedTerminationState.mayTerminateImmediately{return .terminateNow}
            guard !isolatedTerminationStarted else{return .terminateLater};isolatedTerminationStarted=true
            Task{@MainActor in
                fputs("MAVISO_ISOLATED_WORKER_STOP_BEGIN\n",stderr);fflush(stderr)
                let stopped=await controller?.stopForIsolatedTermination() ?? true
                isolatedWorkerStopped=stopped
                _=isolatedTerminationState.finishWorkerStop(stopped:stopped)
                if isolatedSlowWorkerShutdown,let started=isolatedLastWindowCloseStartedAt{let duration=Int((ProcessInfo.processInfo.systemUptime-started)*1000);fputs("MAVISO_ISOLATED_SLOW_WORKER_STOP_DURATION_MS=\(duration)\n",stderr);fflush(stderr)}
                fputs("MAVISO_ISOLATED_WORKER_STOP_FINISHED stopped=\(stopped)\n",stderr);fflush(stderr)
                isolatedSession.credentials.clear()
                sender.reply(toApplicationShouldTerminate:true)
            }
            return .terminateLater
        }
        guard let controller,controller.requiresCloseHandshake else{return .terminateNow}
        controller.requestClose{approved in sender.reply(toApplicationShouldTerminate:approved)};return .terminateLater
    }
    func applicationWillTerminate(_ notification:Notification){
        controller?.shutdown()
        guard let isolatedSession else{return}
        fputs("MAVISO_ISOLATED_WILL_TERMINATE\n",stderr);fflush(stderr)
        if isolatedWorkerStopped{
            if isolatedSession.cleanup(workerStopped:true){fputs("MAVISO_ISOLATED_CLEANUP_COMPLETE\n",stderr);fflush(stderr)}
            else{fputs("MAVISO_ISOLATED_CLEANUP_RETAINED\n",stderr);fflush(stderr)}
        }else{fputs("MAVISO_ISOLATED_WORKER_STILL_RUNNING_ROOT_RETAINED\n",stderr);fflush(stderr)}
    }
    func applicationShouldTerminateAfterLastWindowClosed(_ sender:NSApplication)->Bool{
        if isolatedCloseLastWindow{fputs("MAVISO_ISOLATED_LAST_WINDOW_CLOSED\n",stderr);fflush(stderr)}
        return true
    }
}
let launchMode:MavisoLaunchMode
let acceptanceSession:IsolatedAcceptanceSession?
let acceptanceAutoClose:Bool
let acceptanceCloseLastWindow:Bool
let acceptanceSlowWorkerShutdown:Bool
do{
    launchMode=try MavisoLaunchMode.parse(arguments:CommandLine.arguments)
    switch launchMode{
    case .production:acceptanceSession=nil;acceptanceAutoClose=false;acceptanceCloseLastWindow=false;acceptanceSlowWorkerShutdown=false
    case .isolatedAcceptance(let root,let autoClose,let closeLastWindow,let slowWorkerShutdown):
        let session=try IsolatedAcceptanceSession.create(at:root,slowWorkerShutdown:slowWorkerShutdown)
        try session.applyProcessEnvironment()
        acceptanceSession=session;acceptanceAutoClose=autoClose;acceptanceCloseLastWindow=closeLastWindow;acceptanceSlowWorkerShutdown=slowWorkerShutdown
    case .isolatedDocumentAcceptance(let root):
        let session=try IsolatedAcceptanceSession.createForDocumentAcceptance(at:root)
        try session.applyProcessEnvironment()
        acceptanceSession=session;acceptanceAutoClose=false;acceptanceCloseLastWindow=false;acceptanceSlowWorkerShutdown=false
    }
}catch{
    fputs("MAVISO_ISOLATED_LAUNCH_REFUSED\n",stderr);fflush(stderr);exit(64)
}
let app=NSApplication.shared
let delegate=AppDelegate(isolatedSession:acceptanceSession,isolatedAutoClose:acceptanceAutoClose,isolatedCloseLastWindow:acceptanceCloseLastWindow,isolatedSlowWorkerShutdown:acceptanceSlowWorkerShutdown);app.delegate=delegate
app.setActivationPolicy(.regular);app.run()
