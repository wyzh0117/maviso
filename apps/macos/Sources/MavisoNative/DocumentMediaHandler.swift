import Foundation
import WebKit
import UniformTypeIdentifiers

public struct MediaByteRange:Equatable {
    public let start:UInt64,end:UInt64,partial:Bool
    public var count:UInt64{end-start+1}
    public static func parse(_ header:String?,size:UInt64)throws->MediaByteRange{
        guard size>0 else{throw HostError.invalid("Empty media file")}
        guard let header else{return MediaByteRange(start:0,end:size-1,partial:false)}
        guard header.hasPrefix("bytes="),!header.contains(",") else{throw HostError.invalid("Unsupported media range")}
        let values=header.dropFirst(6).split(separator:"-",omittingEmptySubsequences:false)
        guard values.count==2 else{throw HostError.invalid("Invalid media range")}
        if values[0].isEmpty{guard let suffix=UInt64(values[1]),suffix>0 else{throw HostError.invalid("Invalid suffix range")};return MediaByteRange(start:size-min(size,suffix),end:size-1,partial:true)}
        guard let start=UInt64(values[0]),start<size else{throw HostError.invalid("Range outside media")}
        let end:UInt64
        if values[1].isEmpty{end=size-1}else{guard let parsed=UInt64(values[1]),parsed>=start else{throw HostError.invalid("Invalid range end")};end=min(parsed,size-1)}
        return MediaByteRange(start:start,end:end,partial:true)
    }
}

@MainActor final class DocumentMediaHandler:NSObject,WKURLSchemeHandler {
    let registry:DocumentAssetRegistry
    private var active:[ObjectIdentifier:Task<Void,Never>]=[:]
    init(registry:DocumentAssetRegistry){self.registry=registry}
    static func contentType(forExtension ext:String)->String {
        if let mime=UTType(filenameExtension:ext)?.preferredMIMEType{return mime}
        if ext.lowercased()=="mkv"{return "video/matroska"}
        return "application/octet-stream"
    }
    func webView(_ webView:WKWebView,start urlSchemeTask:WKURLSchemeTask){
        let id=ObjectIdentifier(urlSchemeTask)
        active[id]=Task{@MainActor [weak self] in
            guard let self else{return};defer{self.active.removeValue(forKey:id)}
            do{
                guard let url=urlSchemeTask.request.url,["GET","HEAD"].contains(urlSchemeTask.request.httpMethod ?? "GET") else{throw HostError.denied("Media requests are read-only")}
                let file=try registry.resolve(url),attributes=try FileManager.default.attributesOfItem(atPath:file.path)
                guard attributes[.type] as? FileAttributeType == .typeRegular,let length=attributes[.size] as? NSNumber else{throw HostError.denied("Media resource is not a regular file")}
                let size=length.uint64Value,range:MediaByteRange
                do{range=try MediaByteRange.parse(urlSchemeTask.request.value(forHTTPHeaderField:"Range"),size:size)}catch{
                    urlSchemeTask.didReceive(HTTPURLResponse(url:url,statusCode:416,httpVersion:"HTTP/1.1",headerFields:["Content-Range":"bytes */\(size)"])!);urlSchemeTask.didFinish();return
                }
                let handle=try FileHandle(forReadingFrom:file);defer{try? handle.close()};try handle.seek(toOffset:range.start)
                let mime=Self.contentType(forExtension:file.pathExtension)
                var headers=["Content-Type":mime,"Content-Length":String(range.count),"Accept-Ranges":"bytes","Access-Control-Allow-Origin":"maviso://app","X-Content-Type-Options":"nosniff","Content-Security-Policy":"default-src 'none'; sandbox","Cache-Control":"no-store"]
                if range.partial{headers["Content-Range"]="bytes \(range.start)-\(range.end)/\(size)"}
                urlSchemeTask.didReceive(HTTPURLResponse(url:url,statusCode:range.partial ? 206:200,httpVersion:"HTTP/1.1",headerFields:headers)!)
                if urlSchemeTask.request.httpMethod != "HEAD"{
                    var remaining=range.count
                    while remaining>0{
                        try Task.checkCancellation();guard let chunk=try handle.read(upToCount:Int(min(remaining,65536))),!chunk.isEmpty else{throw HostError.unavailable("Media file changed while reading")}
                        urlSchemeTask.didReceive(chunk);remaining-=UInt64(chunk.count);await Task.yield()
                    }
                }
                try Task.checkCancellation();urlSchemeTask.didFinish()
            }catch is CancellationError{/* WebKit stopped the request; do not send callbacks afterwards. */}
            catch{if !Task.isCancelled{urlSchemeTask.didFailWithError(error)}}
        }
    }
    func webView(_ webView:WKWebView,stop urlSchemeTask:WKURLSchemeTask){active.removeValue(forKey:ObjectIdentifier(urlSchemeTask))?.cancel()}
}
