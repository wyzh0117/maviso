import Foundation
import MavisoNative
MainActor.assumeIsolated {
    let arguments=CommandLine.arguments
    let extracting=arguments.count==4 && arguments[1]=="--extract-text"
    guard extracting || arguments.count==3 else{fputs("Usage: MavisoRenderPDF <inputPDF> <outputDirectory> | --extract-text <inputPDF> <outputJSON>\n",stderr);exit(64)}
    let input=URL(fileURLWithPath:arguments[extracting ? 2:1]),output=URL(fileURLWithPath:arguments[extracting ? 3:2])
    do{
        if extracting{try JSONEncoder().encode(PDFPreviewRenderer.extractText(input:input)).write(to:output,options:.withoutOverwriting)}
        else{let pages=try PDFPreviewRenderer.render(input:input,output:output);print("Rendered \(pages.count) actual PDF pages")}
    }
    catch{fputs("PDF preview rendering failed: \(error.localizedDescription)\n",stderr);exit(1)}
}
