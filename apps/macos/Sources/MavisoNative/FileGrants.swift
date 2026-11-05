import Foundation
import Darwin

public final class FileGrantRegistry {
    private struct Grant {let url:URL;let scope:URL;let directory:Bool}
    private var entries:[String:Grant]=[:]
    public init() {}
    private static func canonicalURL(_ url:URL)throws->URL {
        guard url.isFileURL else{throw HostError.denied("只允许原生选择的本地文件")}
        var resolved=[CChar](repeating:0,count:Int(PATH_MAX))
        guard url.path.withCString({realpath($0,&resolved)}) != nil else{throw HostError.denied("所选文件不存在或无法访问")}
        // Foundation standardization folds /private/tmp back to /tmp. Preserve
        // the actual filesystem spelling required by the private Worker boundary.
        return URL(fileURLWithPath:String(cString:resolved))
    }
    public func grant(_ url:URL) throws -> String {
        let canonical=try Self.canonicalURL(url)
        var directory:ObjCBool=false
        guard canonical.isFileURL,FileManager.default.fileExists(atPath:canonical.path,isDirectory:&directory) else{throw HostError.denied("所选文件不存在")}
        let id=UUID().uuidString.lowercased();entries[id]=Grant(url:canonical,scope:canonical,directory:directory.boolValue);return id
    }
    public func resolve(_ ref:String) throws -> URL {
        guard let grant=entries[ref] else{throw HostError.denied("文件授权不存在，请重新选择文件")}
        let actual=try Self.canonicalURL(grant.url)
        guard actual.path == grant.scope.path || actual.path.hasPrefix(grant.scope.path+"/") else{throw HostError.denied("链接指向已授权目录之外，请单独选择目标文件")}
        guard FileManager.default.fileExists(atPath:actual.path) else{throw HostError.denied("文件已移动或不存在")}
        return actual
    }
    public func list(_ ref:String) throws -> [String:Any] {
        let url=try resolve(ref)
        guard let parent=entries[ref],parent.directory else{throw HostError.denied("单个文件授权不包含父目录，请选择文件夹")}
        let children=try FileManager.default.contentsOfDirectory(at:url,includingPropertiesForKeys:[.isDirectoryKey,.isSymbolicLinkKey,.fileSizeKey],options:[])
        let files=try children.sorted{$0.lastPathComponent.localizedStandardCompare($1.lastPathComponent) == .orderedAscending}.map { child -> [String:Any] in
            let values=try child.resourceValues(forKeys:[.isDirectoryKey,.isSymbolicLinkKey,.fileSizeKey])
            let symlink=values.isSymbolicLink==true, directory=values.isDirectory==true && !symlink
            let token=UUID().uuidString.lowercased();entries[token]=Grant(url:child,scope:parent.scope,directory:directory)
            let supported = !symlink && ["doc","docx","md","markdown","txt","html","htm","pdf","pptx","png","jpg","jpeg","webp","gif","mp4","mov","mp3","wav","m4a"].contains(child.pathExtension.lowercased())
            return ["ref":token,"name":child.lastPathComponent,"isDirectory":directory,"supported":supported,"size":values.fileSize ?? 0]
        }
        var result:[String:Any]=["directoryRef":ref,"pathLabel":Self.label(url),"entries":files]
        if url != parent.scope {
            let up=url.deletingLastPathComponent(),token=UUID().uuidString.lowercased();entries[token]=Grant(url:up,scope:parent.scope,directory:true);result["parentRef"]=token
        }
        return result
    }
    public static func label(_ url:URL)->String {let home=FileManager.default.homeDirectoryForCurrentUser.path;return url.path.hasPrefix(home+"/") ? "~"+url.path.dropFirst(home.count):url.lastPathComponent}
}

public final class DocumentAssetRegistry {
    private let dataRoot:URL
    private var roots:[String:URL]=[:]
    public static let extensions:Set<String>=["png","jpg","jpeg","gif","webp","bmp","avif","heic","mp4","m4v","mov","webm","mkv","mp3","m4a","aac","wav","ogg","opus"]
    public init(dataRoot:URL){self.dataRoot=dataRoot.resolvingSymlinksInPath().standardizedFileURL}
    public func register(documentRef:String,root:URL)throws{
        let actual=root.resolvingSymlinksInPath().standardizedFileURL
        let ref=documentRef.lowercased(),documentRoot=dataRoot.appendingPathComponent(ref).standardizedFileURL
        let previewRoot=dataRoot.appendingPathComponent("previews",isDirectory:true).appendingPathComponent(ref).standardizedFileURL
        let isPreview=UUID(uuidString:documentRef) != nil && actual==previewRoot
        guard documentRef.range(of:"^[A-Za-z0-9_-]{1,100}$",options:.regularExpression) != nil,
              actual==documentRoot || isPreview,
              (try? actual.resourceValues(forKeys:[.isDirectoryKey]).isDirectory)==true else{throw HostError.denied("Invalid private document root")}
        roots[ref]=actual
    }
    public func unregister(documentRef:String){roots.removeValue(forKey:documentRef.lowercased())}
    public func resolveForExternal(documentRef:String,path:String)throws->URL{
        guard let root=roots[documentRef.lowercased()],!path.isEmpty,!path.hasPrefix("/"),!path.contains("\\"),!path.contains("\0"),!path.contains(":"),!path.split(separator:"/",omittingEmptySubsequences:false).contains(where:{$0.isEmpty || $0=="." || $0==".."}) else{throw HostError.denied("Invalid document resource reference")}
        let file=root.appendingPathComponent(path).resolvingSymlinksInPath().standardizedFileURL
        let allowed=Self.extensions.union(["doc","docx","pdf","html","htm","md","markdown","txt"])
        guard file.path.hasPrefix(root.path+"/"),allowed.contains(file.pathExtension.lowercased()),!FileManager.default.isExecutableFile(atPath:file.path),(try? file.resourceValues(forKeys:[.isRegularFileKey]).isRegularFile)==true else{throw HostError.denied("Only ordinary document and media resources may be opened")}
        return file
    }
    public func resolve(_ url:URL)throws->URL{
        guard url.scheme=="maviso-file",url.user==nil,url.password==nil,url.port==nil,url.query==nil,url.fragment==nil,
              let host=url.host,let root=roots[host.lowercased()] else{throw HostError.denied("Unknown document resource")}
        let encoded=URLComponents(url:url,resolvingAgainstBaseURL:false)?.percentEncodedPath.lowercased() ?? ""
        guard !encoded.contains("%2f"),!encoded.contains("%5c") else{throw HostError.denied("Encoded resource separator")}
        let path=url.path
        guard !path.contains("\\"),!path.contains("\0"),!path.split(separator:"/",omittingEmptySubsequences:false).dropFirst().contains(where:{$0.isEmpty || $0==".." || $0=="."}) else{throw HostError.denied("Invalid resource path")}
        let file=root.appendingPathComponent(String(path.dropFirst())).resolvingSymlinksInPath().standardizedFileURL
        guard file.path.hasPrefix(root.path+"/"),Self.extensions.contains(file.pathExtension.lowercased()),FileManager.default.fileExists(atPath:file.path) else{throw HostError.denied("Only document media and rendered page images may be loaded")}
        return file
    }
}
