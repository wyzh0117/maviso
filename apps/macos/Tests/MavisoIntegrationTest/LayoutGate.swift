import AppKit
import Foundation

extension IntegrationVerifier {
    func nativeDragSplitter(_ side:String,delta:Double)async throws{
        let selector="[aria-label=\\\"调整"+(side=="left" ? "左":"右")+"侧栏宽度\\\"]"
        let raw=try await evaluate(controller.workspace,"JSON.stringify((()=>{const r=document.querySelector('\(selector)').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})())") as? String ?? "{}"
        let p=try JSONSerialization.jsonObject(with:Data(raw.utf8)) as! [String:Double],frame=controller.workspace.frame,z=controller.workspace.pageZoom
        let start=NSPoint(x:frame.minX+p["x"]!*z,y:frame.minY+p["y"]!*z)
        mouse(.leftMouseDown,at:start)
        for index in 1...12{mouse(.leftMouseDragged,at:NSPoint(x:start.x+delta*Double(index)/12*z,y:start.y));await pause(25)}
        mouse(.leftMouseUp,at:NSPoint(x:start.x+delta*z,y:start.y));await pause(300)
    }
    func assertActiveBrowserRectangle(_ name:String)async throws{
        let raw=try await evaluate(controller.workspace,"JSON.stringify((()=>{const r=document.querySelector('.right-panel:not([hidden]) .browser-content-slot').getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height}})())") as? String ?? "{}"
        let r=try JSONSerialization.jsonObject(with:Data(raw.utf8)) as! [String:Double],base=controller.workspace.frame,z=controller.workspace.pageZoom,actual=controller.browser.webView.frame
        let expected=[base.minX+r["x"]!*z,base.minY+r["y"]!*z,r["width"]!*z,r["height"]!*z],observed=[actual.minX,actual.minY,actual.width,actual.height]
        record(name,zip(expected,observed).allSatisfy{pair in abs(pair.0-pair.1)<2},"expected=\(expected), native=\(observed)")
    }
    func runSidebarChecks()async throws{
        mark("actual full React sidebar interaction")
        try await clickElement("document.querySelector('button[aria-label=\"收起左侧栏\"]')")
        try await wait("left sidebar really collapsed"){(try? await self.evaluate(self.controller.workspace,"document.querySelector('.left-sidebar').getBoundingClientRect().width===48")) as? Bool==true}
        try await clickElement("document.querySelector('button[aria-label=\"展开左侧栏\"]')")
        try await wait("left sidebar really expanded"){(try? await self.evaluate(self.controller.workspace,"document.querySelector('.left-sidebar').getBoundingClientRect().width>=200")) as? Bool==true}
        try await clickElement("document.querySelector('button[aria-label=\"收起右侧栏\"]')")
        try await wait("right collapse hides native browser"){let collapsed=(try? await self.evaluate(self.controller.workspace,"document.querySelector('.right-sidebar').getBoundingClientRect().width===48")) as? Bool==true;return self.controller.browser.webView.isHidden && collapsed}
        try await clickElement("document.querySelector('button[aria-label=\"展开右侧栏\"]')")
        try await wait("right expand restores native browser"){let expanded=(try? await self.evaluate(self.controller.workspace,"document.querySelector('.right-sidebar').getBoundingClientRect().width>=280")) as? Bool==true;return !self.controller.browser.webView.isHidden && expanded}
        record("actual full React sidebar collapse/expand retains native browser",true)
        let left=(try await evaluate(controller.workspace,"document.querySelector('.left-sidebar').getBoundingClientRect().width")) as! Double,right=(try await evaluate(controller.workspace,"document.querySelector('.right-sidebar').getBoundingClientRect().width")) as! Double
        try await nativeDragSplitter("left",delta:500)
        let leftWide=(try await evaluate(controller.workspace,"document.querySelector('.left-sidebar').getBoundingClientRect().width")) as! Double
        record("native pointer drag changes left sidebar and clamps at 420",abs(leftWide-420)<2 && leftWide>left)
        try await nativeDragSplitter("right",delta:-500)
        let rightWide=(try await evaluate(controller.workspace,"document.querySelector('.right-sidebar').getBoundingClientRect().width")) as! Double
        record("native pointer drag changes right sidebar and clamps at 620",abs(rightWide-620)<2 && rightWide>right)
        try await assertActiveBrowserRectangle("full XYWH browser overlay follows dragged React splitter")
        try await capture("native-sidebar-drag-clamped")
        try await nativeDragSplitter("left",delta:left-leftWide)
        try await nativeDragSplitter("right",delta:rightWide-right)
        try await assertActiveBrowserRectangle("full XYWH browser overlay follows restored React layout")
    }
}
