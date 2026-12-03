import XCTest
import MavisoAcceptanceSupport

final class NativePanelAXTraversalTests: XCTestCase {
    private struct Element {
        let role: String
        let subrole: String
        let identifier: String
        let title: String
        let children: [Element]

        init(role: String, subrole: String = "", identifier: String = "", title: String = "", children: [Element] = []) {
            self.role = role
            self.subrole = subrole
            self.identifier = identifier
            self.title = title
            self.children = children
        }
    }

    func testBroadDirectoryDoesNotStarvePanelChromeAndLookalikesStillFail() throws {
        let save = Element(role: "AXButton", identifier: "OKButton", title: "Save")
        let cancel = Element(role: "AXButton", identifier: "CancelButton", title: "Cancel")
        let filename = Element(role: "AXTextField", identifier: "saveAsNameTextField")
        let rows = (0..<2_000).map { Element(role: "AXRow", identifier: "file-\($0)") }
        let fileItems = (0..<2_000).map { index in
            Element(role: "AXGroup", identifier: "file-\(index)", children: [
                Element(role: "AXImage", identifier: "icon-\(index)"),
                Element(role: "AXTextField", identifier: "name-\(index)"),
            ])
        }
        let directoryList = Element(role: "AXList", children: fileItems)
        let column = Element(role: "AXColumn", children: [directoryList])
        let browser = Element(role: "AXBrowser", identifier: "ColumnView", children: [column])
        let listing = Element(role: "AXOutline", identifier: "fileBrowser", children: rows)
        let footer = Element(role: "AXGroup", children: [save, cancel, filename])
        let replacePrompt = Element(role: "AXSheet", children: [
            Element(role: "AXStaticText", title: "File exists. Replace?"),
            Element(role: "AXButton", identifier: "action-button-1", title: "Replace"),
            Element(role: "AXButton", identifier: "action-button-2", title: "Cancel"),
        ])
        let sheet = Element(role: "AXSheet", identifier: "save-panel", children: [listing, browser, footer, replacePrompt])
        let openToolbar = Element(role: "AXButton", identifier: "openToolbarItem", title: "打开")
        let saveToolbar = Element(role: "AXButton", identifier: "saveToolbarItem", title: "保存")
        let mainToolbar = Element(role: "AXGroup", children: [openToolbar, saveToolbar])
        let windowListing = Element(role: "AXOutline", identifier: "windowListing", children: rows)
        let mainContent = Element(role: "AXGroup", identifier: "mainContent", children: [windowListing])
        let main = Element(role: "AXWindow", subrole: "AXStandardWindow", children: [mainToolbar, mainContent, sheet])
        var expandedListing = 0
        var expandedMainContent = 0
        var expandedBrowser = 0
        var expandedDirectoryList = 0
        var elapsedUnits = 0

        func describe(_ element: Element) -> NativePanelAXTraversal.Node<Element> {
            elapsedUnits += 1
            return NativePanelAXTraversal.Node(element: element, role: element.role, subrole: element.subrole,
                                               identifier: element.identifier, title: element.title)
        }
        func children(_ element: Element) -> [Element] {
            if element.role == "AXOutline" { expandedListing += 1 }
            if element.identifier == "mainContent" { expandedMainContent += 1 }
            if element.role == "AXBrowser" { expandedBrowser += 1 }
            if element.role == "AXList" { expandedDirectoryList += 1 }
            return element.children
        }
        let chromeBranch: (NativePanelAXTraversal.Node<Element>) -> Bool = {
            !NativePanelAXTraversal.isHighVolumeRole($0.role, identifier: $0.identifier)
        }
        let discovered = NativePanelAXTraversal.breadthFirst(
            roots: [main], maxVisited: 32, isExpired: { elapsedUnits >= 24 },
            describe: describe, children: children, shouldDescend: chromeBranch,
            stopAfter: { $0.role == "AXSheet" && $0.identifier == "save-panel" })
        let surface = try XCTUnwrap(discovered.first { $0.role == "AXSheet" && $0.identifier == "save-panel" })
        let remaining = 32 - discovered.count
        let panelNodes = NativePanelAXTraversal.breadthFirst(
            roots: [surface.element], maxVisited: remaining, isExpired: { elapsedUnits >= 24 },
            describe: describe, children: children, shouldDescend: chromeBranch)

        XCTAssertEqual(expandedListing, 0, "panel discovery must not enumerate directory rows")
        XCTAssertEqual(expandedMainContent, 0, "a direct child panel must be found before main-window content is expanded")
        XCTAssertEqual(expandedBrowser, 0, "panel chrome scan must prune the broad column-view browser")
        XCTAssertEqual(expandedDirectoryList, 0, "panel chrome scan must prune the browser file list")
        XCTAssertLessThan(elapsedUnits, 24, "required panel controls are discovered within the simulated scan deadline")
        XCTAssertTrue(panelNodes.contains { $0.identifier == "OKButton" })
        XCTAssertTrue(panelNodes.contains { $0.identifier == "CancelButton" })
        XCTAssertTrue(panelNodes.contains { $0.identifier == "saveAsNameTextField" })
        XCTAssertTrue(panelNodes.contains { $0.role == "AXButton" && $0.title == "Replace" })
        XCTAssertTrue(panelNodes.contains { $0.role == "AXButton" && $0.title == "Cancel" && $0.identifier == "action-button-2" })
        XCTAssertTrue(NativePanelAXTraversal.isNativeFilePanel(surface: surface, nodes: panelNodes, kind: .save))

        let menuLookalikes = [
            Element(role: "AXMenuItem", identifier: "OKButton", title: "Save"),
            Element(role: "AXMenuItem", identifier: "CancelButton", title: "Cancel"),
            filename,
        ].map(describe)
        XCTAssertFalse(NativePanelAXTraversal.isNativeFilePanel(surface: surface, nodes: menuLookalikes, kind: .save))
        XCTAssertFalse(NativePanelAXTraversal.isNativeFilePanel(surface: surface,
                      nodes: panelNodes.filter { $0.identifier != "saveAsNameTextField" }, kind: .save))
        XCTAssertFalse(NativePanelAXTraversal.isNativeFilePanel(
            surface: describe(Element(role: "AXSheet", identifier: "open-panel")),
            nodes: panelNodes, kind: .save))
        let toolbarLookalikes = [openToolbar, saveToolbar].map(describe)
        XCTAssertFalse(NativePanelAXTraversal.isNativeFilePanel(
            surface: describe(main), nodes: toolbarLookalikes, kind: .open))
        XCTAssertFalse(NativePanelAXTraversal.isNativeFilePanel(
            surface: describe(main), nodes: toolbarLookalikes, kind: .save))
        let composedMenuSurface = Element(role: "AXMenu", identifier: "save-panel", children: [
            Element(role: "AXMenuItem", identifier: "OKButton", title: "Save"),
            Element(role: "AXMenuItem", identifier: "CancelButton", title: "Cancel"),
            Element(role: "AXMenuItem", identifier: "saveAsNameTextField", title: "Save As"),
        ])
        elapsedUnits = 0
        let composedMenu = NativePanelAXTraversal.breadthFirst(
            roots: [composedMenuSurface], maxVisited: 32, isExpired: { elapsedUnits >= 24 },
            describe: describe, children: children, shouldDescend: chromeBranch)
        XCTAssertFalse(NativePanelAXTraversal.isNativeFilePanel(
            surface: try XCTUnwrap(composedMenu.first),
            nodes: composedMenu, kind: .save))
        XCTAssertLessThan(elapsedUnits, 24, "composed menu lookalikes are rejected within the panel scan deadline")

        elapsedUnits = 0
        let slowTree = Element(role: "AXGroup", children: rows)
        let deadlineBound = NativePanelAXTraversal.breadthFirst(
            roots: [slowTree], maxVisited: 8_000,
            isExpired: { elapsedUnits >= 7 },
            describe: describe,
            children: { $0.children }, shouldDescend: { _ in true })
        XCTAssertEqual(deadlineBound.count, 7, "deadline stops per-node traversal without relaxing the node budget")
        XCTAssertEqual(elapsedUnits, 7, "the scanner checks its deadline between AX elements")
    }

    func testPickerPruningIsScopedToExactNativePanelSurface() {
        XCTAssertTrue(NativePanelAXTraversal.isNativeFilePanelSurface(role: "AXSheet", subrole: "", identifier: "save-panel"))
        XCTAssertTrue(NativePanelAXTraversal.isNativeFilePanelSurface(role: "AXWindow", subrole: "AXDialog", identifier: "open-panel"))
        XCTAssertFalse(NativePanelAXTraversal.isNativeFilePanelSurface(role: "AXWindow", subrole: "AXStandardWindow", identifier: "save-panel"))
        XCTAssertFalse(NativePanelAXTraversal.isNativeFilePanelSurface(role: "AXMenu", subrole: "", identifier: "save-panel"))
        XCTAssertTrue(NativePanelAXTraversal.shouldDescend(role: "AXList", identifier: "", withinNativeFilePanel: false))
        XCTAssertFalse(NativePanelAXTraversal.shouldDescend(role: "AXList", identifier: "", withinNativeFilePanel: true))
        XCTAssertFalse(NativePanelAXTraversal.shouldDescend(role: "AXBrowser", identifier: "ColumnView", withinNativeFilePanel: true))
        XCTAssertTrue(NativePanelAXTraversal.shouldDescend(role: "AXSheet", identifier: "", withinNativeFilePanel: true))
    }
}
