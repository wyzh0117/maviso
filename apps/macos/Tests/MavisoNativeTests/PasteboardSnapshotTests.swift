import AppKit
import XCTest
import MavisoAcceptanceSupport

/// Reproduces the formal acceptance clipboard bug on a private, named pasteboard.
/// The general pasteboard is deliberately never touched: these tests must not read,
/// leak or overwrite the operator's clipboard.
final class PasteboardSnapshotTests: XCTestCase {
    private var pasteboard: NSPasteboard!
    private var pasteboardName: NSPasteboard.Name!

    override func setUp() {
        super.setUp()
        pasteboardName = NSPasteboard.Name("app.maviso.test.pasteboard." + UUID().uuidString)
        pasteboard = NSPasteboard(name: pasteboardName)
        pasteboard.clearContents()
    }

    override func tearDown() {
        pasteboard.clearContents()
        pasteboard.releaseGlobally()
        pasteboard = nil
        super.tearDown()
    }

    @discardableResult
    private func seed(_ rows: [[(String, String)]]) -> [NSPasteboardItem] {
        var seeded: [NSPasteboardItem] = []
        for row in rows {
            let item = NSPasteboardItem()
            for (type, value) in row {
                XCTAssertTrue(item.setString(value, forType: NSPasteboard.PasteboardType(type)))
            }
            seeded.append(item)
        }
        XCTAssertTrue(pasteboard.writeObjects(seeded))
        return pasteboard.pasteboardItems ?? []
    }

    func testSnapshotReturnsIndependentItems() {
        let live = seed([
            [("public.utf8-plain-text", "MAVISO-CLIPBOARD-SNAPSHOT-A"), ("public.html", "<p>MAVISO-CLIPBOARD-SNAPSHOT-A</p>")],
            [("public.utf8-plain-text", "MAVISO-CLIPBOARD-SNAPSHOT-B")],
        ])
        XCTAssertEqual(live.count, 2)

        let snapshot = snapshotPasteboardItems(pasteboard)
        XCTAssertEqual(snapshot.count, live.count)
        for (copied, original) in zip(snapshot, live) {
            XCTAssertFalse(copied === original,
                           "the snapshot must not keep the old pasteboard generation's item")
            XCTAssertEqual(copied.types, original.types)
            for type in original.types {
                XCTAssertEqual(copied.data(forType: type), original.data(forType: type))
            }
        }
    }

    func testRoundTripRestoresEveryItemAndType() {
        let live = seed([
            [("public.utf8-plain-text", "MAVISO-CLIPBOARD-SNAPSHOT-C"),
             ("public.html", "<p>MAVISO-CLIPBOARD-SNAPSHOT-C</p>"),
             ("app.maviso.test.clipboard", "MAVISO-CLIPBOARD-SNAPSHOT-C-CUSTOM")],
            [("public.utf8-plain-text", "MAVISO-CLIPBOARD-SNAPSHOT-D"),
             ("public.rtf", "{\\rtf1\\ansi MAVISO-CLIPBOARD-SNAPSHOT-D}")],
        ])
        let snapshot = snapshotPasteboardItems(pasteboard)
        XCTAssertEqual(snapshot.count, live.count)

        pasteboard.clearContents()
        XCTAssertTrue(pasteboard.setString("MAVISO-CLIPBOARD-SNAPSHOT-REPLACEMENT", forType: .string))
        XCTAssertTrue(restorePasteboard(pasteboard, items: snapshot))

        let restored = pasteboard.pasteboardItems ?? []
        XCTAssertEqual(restored.count, snapshot.count)
        // Compare against the independent snapshot: the old pasteboard items are detached
        // by clearContents() and legitimately lose their readable types.
        for (after, before) in zip(restored, snapshot) {
            XCTAssertEqual(after.types, before.types)
            for type in before.types {
                XCTAssertEqual(after.data(forType: type), before.data(forType: type))
            }
        }
    }

    func testEmptyPasteboardRoundTripStaysEmpty() {
        XCTAssertEqual(snapshotPasteboardItems(pasteboard).count, 0)
        XCTAssertTrue(restorePasteboard(pasteboard, items: []))
        XCTAssertEqual(pasteboard.pasteboardItems?.count ?? 0, 0)
    }
}
