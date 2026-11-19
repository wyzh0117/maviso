import XCTest
import WebKit
import JavaScriptCore
@testable import MavisoNative

final class NativeThemeStartupTests:XCTestCase {
    func testDarkPreferenceBootstrapsBeforePageScriptsAndAppliesToExistingRoot() throws {
        let script=NativeThemeBootstrap(preference:"dark").userScript
        XCTAssertEqual(script.injectionTime,WKUserScriptInjectionTime.atDocumentStart)
        XCTAssertTrue(script.isForMainFrameOnly)
        let context=try makeContext(rootPresent:true)
        context.evaluateScript(script.source)
        XCTAssertEqual(context.evaluateScript("window.mavisoInitialTheme")?.toString(),"dark")
        XCTAssertEqual(context.evaluateScript("document.documentElement.attributes['data-theme']")?.toString(),"dark")
    }

    func testDarkPreferenceWaitsForMissingDocumentRoot() throws {
        let script=NativeThemeBootstrap(preference:"dark",reducedTransparency:true).userScript
        let context=try makeContext(rootPresent:false)
        context.evaluateScript(script.source)
        XCTAssertEqual(context.evaluateScript("window.mavisoInitialTheme")?.toString(),"dark")
        context.evaluateScript("document.documentElement={attributes:{},setAttribute:function(name,value){this.attributes[name]=value;}};window.themeObserver.callback();")
        XCTAssertEqual(context.evaluateScript("document.documentElement.attributes['data-theme']")?.toString(),"dark")
        XCTAssertEqual(context.evaluateScript("document.documentElement.attributes['data-reduced-transparency']")?.toString(),"true")
        XCTAssertTrue(context.evaluateScript("window.themeObserver.disconnected")?.toBool() ?? false)
    }

    func testUnknownPreferenceBootstrapsLight() throws {
        let script=NativeThemeBootstrap(preference:"system").userScript
        XCTAssertEqual(script.injectionTime,WKUserScriptInjectionTime.atDocumentStart)
        let context=try makeContext(rootPresent:true)
        context.evaluateScript(script.source)
        XCTAssertEqual(context.evaluateScript("window.mavisoInitialTheme")?.toString(),"light")
        XCTAssertEqual(context.evaluateScript("document.documentElement.attributes['data-theme']")?.toString(),"light")
        XCTAssertEqual(context.evaluateScript("document.documentElement.attributes['data-reduced-transparency']")?.toString(),"false")
    }

    func testLiveTransparencyChangesUseCurrentRootAndPreserveTheme() throws {
        let context=try makeContext(rootPresent:true)
        context.evaluateScript(NativeThemeBootstrap(preference:"dark",reducedTransparency:true).userScript.source)
        for reduced in [true,false,true] {
            context.evaluateScript(NativeThemeBootstrap.transparencyAssignment(reduced))
            XCTAssertEqual(context.evaluateScript("document.documentElement.attributes['data-reduced-transparency']")?.toString(),String(reduced))
            XCTAssertEqual(context.evaluateScript("document.documentElement.attributes['data-theme']")?.toString(),"dark")
            XCTAssertNil(context.exception)
        }
    }

    private func makeContext(rootPresent:Bool)throws->JSContext {
        guard let context=JSContext() else{throw NSError(domain:"NativeThemeStartupTests",code:1)}
        context.evaluateScript("var window=globalThis;window.MutationObserver=class {constructor(callback){this.callback=callback;this.disconnected=false;window.themeObserver=this;}observe(target,options){this.target=target;this.options=options;}disconnect(){this.disconnected=true;}};var document={documentElement:null};")
        if rootPresent{context.evaluateScript("document.documentElement={attributes:{},setAttribute:function(name,value){this.attributes[name]=value;}};")}
        return context
    }
}
