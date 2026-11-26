import AppKit
import UniformTypeIdentifiers

@MainActor enum NativeDialogs {
    static let lifetime:TimeInterval=9*60
    static func chooseFiles(window:NSWindow?,directory:Bool=false,multiple:Bool=false,message:String?=nil,initialDirectory:URL?=nil,allowedTypes:[UTType]=[])async->[URL]?{
        let panel=NSOpenPanel();panel.canChooseFiles = !directory;panel.canChooseDirectories=directory;panel.allowsMultipleSelection=multiple;panel.canCreateDirectories=directory
        panel.directoryURL=initialDirectory;panel.allowedContentTypes=allowedTypes
        panel.message=message ?? (directory ? "仅授权所选文件夹，不会扫描其他目录":"选择要在 Maviso 中读取的本地文件；原文件会保留")
        let response=await run(panel,window:window);return response == .OK ? panel.urls:nil
    }
    static func save(window:NSWindow?,name:String,fileExtension ext:String,initialDirectory:URL?=nil,canCreateDirectories:Bool=true)async->URL?{
        let panel=NSSavePanel();panel.nameFieldStringValue=name+"."+ext
        panel.directoryURL=initialDirectory;panel.canCreateDirectories=canCreateDirectories
        if let type=UTType(filenameExtension:ext){panel.allowedContentTypes=[type]}
        return await run(panel,window:window) == .OK ? panel.url:nil
    }
    private static func run(_ panel:NSSavePanel,window:NSWindow?)async->NSApplication.ModalResponse{
        await withCheckedContinuation{continuation in
            let timer=Timer.scheduledTimer(withTimeInterval:lifetime,repeats:false){_ in Task{@MainActor in panel.cancel(nil)}}
            let done:(NSApplication.ModalResponse)->Void={response in timer.invalidate();continuation.resume(returning:response)}
            if let window{panel.beginSheetModal(for:window,completionHandler:done)}else{panel.begin(completionHandler:done)}
        }
    }
    static func alert(window:NSWindow?,title:String,message:String,confirm:String="继续",secure:Bool=false,securePlaceholder:String="只会保存到系统钥匙串")async->String?{
        let alert=NSAlert();alert.messageText=title;alert.informativeText=message;alert.addButton(withTitle:confirm);alert.addButton(withTitle:"取消")
        let field=NSSecureTextField(frame:NSRect(x:0,y:0,width:360,height:28));field.placeholderString=securePlaceholder
        if secure{alert.accessoryView=field}
        let response:NSApplication.ModalResponse=await withCheckedContinuation{continuation in
            let timer=Timer.scheduledTimer(withTimeInterval:lifetime,repeats:false){_ in Task{@MainActor in if let parent=alert.window.sheetParent{parent.endSheet(alert.window,returnCode:.abort)}else{NSApp.abortModal()}}}
            if let window{alert.beginSheetModal(for:window){value in timer.invalidate();continuation.resume(returning:value)}}
            else{let value=alert.runModal();timer.invalidate();continuation.resume(returning:value)}
        }
        defer{field.stringValue=""}
        return response == .alertFirstButtonReturn ? (secure ? field.stringValue:""):nil
    }
}
