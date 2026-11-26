import XCTest
@testable import MavisoNative
final class BrowserNavigationTests:XCTestCase{
    let old=URL(string:"https://example.com/committed")!,attempt=URL(string:"https://example.com/unavailable")!
    func testFailedAddressAndRetryRemainAttemptedNotCommitted(){
        var state=BrowserNavigationState();state.request(attempt)
        XCTAssertEqual(state.displayURL(committed:old),attempt)
        XCTAssertTrue(state.fail(NSError(domain:NSURLErrorDomain,code:NSURLErrorCannotConnectToHost),committed:old))
        XCTAssertEqual(state.displayURL(committed:old),attempt)
        XCTAssertEqual(state.retryURL,attempt)
        // Display/retry state is not a source URL and cannot authorize a quote.
        XCTAssertFalse(SelectionSourcePolicy.permits(capturedURL:attempt,currentURL:old,frameURL:old,isLoading:false))
        state.finish();XCTAssertEqual(state.displayURL(committed:old),old);XCTAssertNil(state.retryURL)
    }
    func testRedirectFailureUsesOnlyValidatedNativeErrorURL(){
        let redirected=URL(string:"https://example.org/redirected")!
        var state=BrowserNavigationState();state.request(attempt)
        XCTAssertTrue(state.fail(NSError(domain:NSURLErrorDomain,code:NSURLErrorTimedOut,userInfo:[NSURLErrorFailingURLErrorKey:redirected]),committed:old))
        XCTAssertEqual(state.retryURL,redirected)
        state.request(attempt)
        XCTAssertTrue(state.fail(NSError(domain:NSURLErrorDomain,code:NSURLErrorTimedOut,userInfo:[NSURLErrorFailingURLErrorKey:URL(string:"file:///tmp/private")!]),committed:old))
        XCTAssertEqual(state.retryURL,attempt)
    }
    func testCancelledPriorNavigationDoesNotOverwriteCurrentAttempt(){
        var state=BrowserNavigationState();state.request(attempt)
        XCTAssertFalse(state.fail(NSError(domain:NSURLErrorDomain,code:NSURLErrorCancelled,userInfo:[NSURLErrorFailingURLErrorKey:old]),committed:old))
        XCTAssertEqual(state.displayURL(committed:old),attempt);XCTAssertNil(state.retryURL)
    }
    func testDocumentAcceptanceBlocksNetworkBrowserActions()async throws{
        try await MainActor.run{
            for method in ["browser.navigate","browser.back","browser.forward","browser.reload","browser.quoteSelection"]{
                XCTAssertFalse(WorkspaceWindowController.permitsBrowserRequest(method,documentAcceptance:true))
                XCTAssertTrue(WorkspaceWindowController.permitsBrowserRequest(method,documentAcceptance:false))
            }
            let browser=BrowserHost(allowsNetworkNavigation:false)
            XCTAssertThrowsError(try browser.navigate(URL(string:"https://example.invalid")!))
            XCTAssertEqual(browser.blockedNavigationCount,1)
        }
    }
    func testTabReactivationRepublishesFailedDisplayURLNotCommittedURL()async throws{
        try await MainActor.run{
            let host=BrowserHost();var events:[[String:Any]]=[]
            host.onEvent={kind,payload in if kind=="browser.state"{events.append(payload)}}
            let error=NSError(domain:NSURLErrorDomain,code:NSURLErrorCannotConnectToHost,userInfo:[NSURLErrorFailingURLErrorKey:self.attempt])
            host.webView(host.webView,didFailProvisionalNavigation:nil,withError:error)
            events=[];host.publishCurrentState()
            XCTAssertEqual(events.last?["url"] as? String,self.attempt.absoluteString)
            XCTAssertEqual(events.last?["status"] as? String,"failed")
            XCTAssertThrowsError(try host.quoteSelection())
        }
    }
    @MainActor func testReaderFallsBackToTextContentWhenInnerTextIsEmpty()async throws{
        let host=BrowserHost(),loaded=expectation(description:"reader page loaded")
        host.onEvent={kind,payload in if kind=="browser.state",payload["status"] as? String=="loaded"{loaded.fulfill()}}
        host.webView.loadHTMLString("<script>Object.defineProperty(HTMLElement.prototype,'innerText',{configurable:true,get:()=>''})</script><main><p>Reader fallback text</p><script>ignored()</script></main>",baseURL:URL(string:"https://example.test/reader")!)
        await fulfillment(of:[loaded],timeout:5)
        let content=try await host.readingContent()
        XCTAssertEqual(content["text"],"Reader fallback text")
    }
    @MainActor func testReaderWaitsForDocumentReplacementToSettle()async throws{
        let host=BrowserHost(),loaded=expectation(description:"reader replacement page loaded")
        host.onEvent={kind,payload in if kind=="browser.state",payload["status"] as? String=="loaded"{loaded.fulfill()}}
        let base=URL(string:"https://example.test/reload")!
        host.webView.loadHTMLString("<main>Reader replacement text</main>",baseURL:base)
        await fulfillment(of:[loaded],timeout:5)
        host.onEvent=nil
        host.webView.loadHTMLString("<main>Reader replacement text</main>",baseURL:base)
        let content=try await host.readingContent()
        XCTAssertEqual(content["text"],"Reader replacement text")
    }

}
