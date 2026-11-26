import AppKit
import PDFKit

struct PDFPreviewBudget {
    static let maxPixelsPerPage:Int64=16_000_000
    static let maxPNGBytesPerPage=64*1024*1024
    static let maxTotalPNGBytes:Int64=512*1024*1024
    private(set) var totalPNGBytes:Int64=0

    static func rasterSize(width:CGFloat,height:CGFloat,scale:CGFloat)throws->(width:Int,height:Int){
        guard width.isFinite,height.isFinite,scale.isFinite,width>0,height>0,scale>0,
              width<=3000,height<=3000,scale<=2 else{throw HostError.invalid("PDF page dimensions are unsupported")}
        let scaledWidth=ceil(width*scale),scaledHeight=ceil(height*scale)
        guard scaledWidth.isFinite,scaledHeight.isFinite,scaledWidth>=1,scaledHeight>=1,
              scaledWidth<=6000,scaledHeight<=6000,
              Int64(scaledWidth)*Int64(scaledHeight)<=maxPixelsPerPage else{throw HostError.invalid("PDF page raster exceeds the preview pixel budget")}
        return(Int(scaledWidth),Int(scaledHeight))
    }

    mutating func accountPNG(_ byteCount:Int)throws{
        guard byteCount>0,byteCount<=Self.maxPNGBytesPerPage else{throw HostError.invalid("PDF page PNG exceeds the preview size limit")}
        let (next,overflow)=totalPNGBytes.addingReportingOverflow(Int64(byteCount))
        guard !overflow,next<=Self.maxTotalPNGBytes else{throw HostError.invalid("PDF preview total PNG output exceeds the size limit")}
        totalPNGBytes=next
    }
}

public enum PDFPreviewRenderer {
    @MainActor public static func extractText(input:URL)throws->[String] {
        guard let document=PDFDocument(url:input),!document.isLocked,document.allowsCopying,
              (1...500).contains(document.pageCount) else{throw HostError.invalid("PDF text is unavailable or exceeds 500 pages")}
        var remainingBytes=512_000
        return try (0..<document.pageCount).map { index in
            guard let page=document.page(at:index) else{throw HostError.invalid("PDF page is missing")}
            let text=page.string ?? ""
            remainingBytes-=text.utf8.count
            guard remainingBytes>=0 else{throw HostError.invalid("PDF text exceeds the byte limit")}
            return text
        }
    }

    @MainActor public static func render(input:URL,output:URL)throws->[URL]{
        guard let document=PDFDocument(url:input),!document.isLocked,document.pageCount>0,document.pageCount<=500 else{throw HostError.invalid("PDF cannot be rendered or exceeds 500 pages")}
        guard !FileManager.default.fileExists(atPath:output.path) else{throw HostError.denied("Preview output already exists")}
        let staging=output.deletingLastPathComponent().appendingPathComponent(".maviso-preview-"+UUID().uuidString)
        try FileManager.default.createDirectory(at:staging,withIntermediateDirectories:true)
        var complete=false;defer{if !complete{try? FileManager.default.removeItem(at:staging)}}
        var budget=PDFPreviewBudget()
        for index in 0..<document.pageCount{
            guard let page=document.page(at:index) else{throw HostError.invalid("PDF page is missing")}
            let box=page.bounds(for:.mediaBox),scale:CGFloat=2
            let pixels=try PDFPreviewBudget.rasterSize(width:box.width,height:box.height,scale:scale)
            guard let bitmap=NSBitmapImageRep(bitmapDataPlanes:nil,pixelsWide:pixels.width,pixelsHigh:pixels.height,bitsPerSample:8,samplesPerPixel:4,hasAlpha:true,isPlanar:false,colorSpaceName:.deviceRGB,bytesPerRow:0,bitsPerPixel:0),let context=NSGraphicsContext(bitmapImageRep:bitmap) else{throw HostError.invalid("PDF page dimensions are unsupported")}
            let cg=context.cgContext;cg.setFillColor(NSColor.white.cgColor);cg.fill(CGRect(x:0,y:0,width:CGFloat(bitmap.pixelsWide),height:CGFloat(bitmap.pixelsHigh)));cg.scaleBy(x:scale,y:scale);cg.translateBy(x:-box.minX,y:-box.minY);page.draw(with:.mediaBox,to:cg)
            guard let png=bitmap.representation(using:.png,properties:[:]),!png.isEmpty else{throw HostError.invalid("PDF page PNG failed")}
            try budget.accountPNG(png.count)
            // This is a fresh, private staging directory. Avoid an atomic-write
            // temp copy so the on-disk aggregate remains within the same budget.
            try png.write(to:staging.appendingPathComponent("page-\(index+1).png"))
        }
        try FileManager.default.moveItem(at:staging,to:output);complete=true
        return (1...document.pageCount).map{output.appendingPathComponent("page-\($0).png")}
    }
}
