import Foundation
import MavisoNative
MainActor.assumeIsolated {
    guard CommandLine.arguments.count==3 else{fputs("Usage: MavisoRenderPDF <inputPDF> <outputDirectory>\n",stderr);exit(64)}
    do{let pages=try PDFPreviewRenderer.render(input:URL(fileURLWithPath:CommandLine.arguments[1]),output:URL(fileURLWithPath:CommandLine.arguments[2]));print("Rendered \(pages.count) actual PDF pages")}
    catch{fputs("PDF preview rendering failed: \(error.localizedDescription)\n",stderr);exit(1)}
}
