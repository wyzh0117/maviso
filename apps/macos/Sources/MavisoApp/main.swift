import AppKit
import MavisoNative
final class AppDelegate:NSObject,NSApplicationDelegate {
    var controller:WorkspaceWindowController?
    func applicationDidFinishLaunching(_ notification:Notification) {
        if !NativeResources.isProofBundle && !FileManager.default.fileExists(atPath:NativeResources.workspace.appendingPathComponent("index.html").path){
            let alert=NSAlert();alert.messageText="Maviso 应用包不完整";alert.informativeText="缺少受信任工作区。请重新构建完整应用；不会用架构验证页面替代产品。";alert.runModal();NSApp.terminate(nil);return
        }
        let main=NSMenu();let item=NSMenuItem();main.addItem(item)
        let appMenu=NSMenu();appMenu.addItem(withTitle:"退出 Maviso",action:#selector(NSApplication.terminate(_:)),keyEquivalent:"q");item.submenu=appMenu
        let editItem=NSMenuItem(title:"编辑",action:nil,keyEquivalent:"");main.addItem(editItem)
        let edit=NSMenu(title:"编辑")
        for (title,action,key) in [("撤销","undo:","z"),("剪切","cut:","x"),("复制","copy:","c"),("粘贴","paste:","v"),("全选","selectAll:","a")] {edit.addItem(withTitle:title,action:NSSelectorFromString(action),keyEquivalent:key)}
        editItem.submenu=edit;NSApp.mainMenu=main
        controller=WorkspaceWindowController();controller?.present()
    }
    func applicationShouldTerminate(_ sender:NSApplication)->NSApplication.TerminateReply{
        guard let controller,controller.requiresCloseHandshake else{return .terminateNow}
        controller.requestClose{approved in sender.reply(toApplicationShouldTerminate:approved)};return .terminateLater
    }
    func applicationWillTerminate(_ notification:Notification){controller?.shutdown()}
    func applicationShouldTerminateAfterLastWindowClosed(_ sender:NSApplication)->Bool{true}
}
let app=NSApplication.shared
let delegate=AppDelegate();app.delegate=delegate
app.setActivationPolicy(.regular);app.run()
