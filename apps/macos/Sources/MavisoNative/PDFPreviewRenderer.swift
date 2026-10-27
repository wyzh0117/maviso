import AppKit
import PDFKit

public enum PDFPreviewRenderer {
    @MainActor public static func render(input:URL,output:URL)throws->[URL]{
        guard let document=PDFDocument(url:input),!document.isLocked,document.pageCount>0,document.pageCount<=500 else{throw HostError.invalid("PDF cannot be rendered or exceeds 500 pages")}
        guard !FileManager.default.fileExists(atPath:output.path) else{throw HostError.denied("Preview output already exists")}
        let staging=output.deletingLastPathComponent().appendingPathComponent(".maviso-preview-"+UUID().uuidString)
        try FileManager.default.createDirectory(at:staging,withIntermediateDirectories:true)
        var complete=false;defer{if !complete{try? FileManager.default.removeItem(at:staging)}}
        for index in 0..<document.pageCount{
            guard let page=document.page(at:index) else{throw HostError.invalid("PDF page is missing")}
            let box=page.bounds(for:.mediaBox),scale:CGFloat=2
            guard box.width>0,box.height>0,box.width<=3000,box.height<=3000,
                  let bitmap=NSBitmapImageRep(bitmapDataPlanes:nil,pixelsWide:Int(ceil(box.width*scale)),pixelsHigh:Int(ceil(box.height*scale)),bitsPerSample:8,samplesPerPixel:4,hasAlpha:true,isPlanar:false,colorSpaceName:.deviceRGB,bytesPerRow:0,bitsPerPixel:0),let context=NSGraphicsContext(bitmapImageRep:bitmap) else{throw HostError.invalid("PDF page dimensions are unsupported")}
            let cg=context.cgContext;cg.setFillColor(NSColor.white.cgColor);cg.fill(CGRect(x:0,y:0,width:CGFloat(bitmap.pixelsWide),height:CGFloat(bitmap.pixelsHigh)));cg.scaleBy(x:scale,y:scale);cg.translateBy(x:-box.minX,y:-box.minY);page.draw(with:.mediaBox,to:cg)
            guard let png=bitmap.representation(using:.png,properties:[:]),!png.isEmpty else{throw HostError.invalid("PDF page PNG failed")}
            try png.write(to:staging.appendingPathComponent("page-\(index+1).png"),options:.atomic)
        }
        try FileManager.default.moveItem(at:staging,to:output);complete=true
        return (1...document.pageCount).map{output.appendingPathComponent("page-\($0).png")}
    }
}
