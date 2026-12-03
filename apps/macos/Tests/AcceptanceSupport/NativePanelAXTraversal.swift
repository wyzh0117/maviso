import Foundation

public enum NativePanelAXTraversal {
    public enum Kind { case open, save }

    public struct Node<Element> {
        public let element: Element
        public let role: String
        public let subrole: String
        public let identifier: String
        public let title: String

        public init(element: Element, role: String, subrole: String, identifier: String, title: String) {
            self.element = element
            self.role = role
            self.subrole = subrole
            self.identifier = identifier
            self.title = title
        }
    }

    public static func isHighVolumeRole(_ role: String, identifier: String = "") -> Bool {
        ["AXOutline", "AXTable", "AXRow", "AXCell", "AXList"].contains(role)
            || role == "AXBrowser" && identifier == "ColumnView"
    }

    public static func isNativeFilePanelSurface(role: String, subrole: String, identifier: String) -> Bool {
        let nativeSurface = role == "AXSheet" || (role == "AXWindow" && subrole == "AXDialog")
        return nativeSurface && ["open-panel", "save-panel"].contains(identifier)
    }

    public static func shouldDescend(role: String, identifier: String, withinNativeFilePanel: Bool) -> Bool {
        !withinNativeFilePanel || !isHighVolumeRole(role, identifier: identifier)
    }

    public static func breadthFirst<Element>(
        roots: [Element], maxVisited: Int, isExpired: () -> Bool,
        describe: (Element) -> Node<Element>, children: (Element) -> [Element],
        shouldDescend: (Node<Element>) -> Bool, stopAfter: (Node<Element>) -> Bool = { _ in false }
    ) -> [Node<Element>] {
        guard maxVisited > 0 else { return [] }
        var frontier = roots
        var visited: [Node<Element>] = []
        while !frontier.isEmpty && visited.count < maxVisited && !isExpired() {
            var level: [Node<Element>] = []
            for element in frontier {
                guard visited.count + level.count < maxVisited, !isExpired() else { break }
                let node = describe(element)
                level.append(node)
                if stopAfter(node) {
                    visited.append(contentsOf: level.sorted(by: precedes))
                    return visited
                }
            }
            level.sort(by: precedes)
            visited.append(contentsOf: level)
            var next: [Element] = []
            for node in level {
                guard visited.count < maxVisited, !isExpired() else { break }
                if shouldDescend(node) { next.append(contentsOf: children(node.element)) }
            }
            frontier = next
        }
        return visited
    }

    public static func isSurface<Element>(_ node: Node<Element>) -> Bool {
        ["AXSheet", "AXDialog"].contains(node.role)
            || node.subrole.contains("Dialog") || node.subrole.contains("Sheet")
    }

    public static func isNativeFilePanel<Element>(
        surface: Node<Element>, nodes: [Node<Element>], kind: Kind
    ) -> Bool {
        let expectedIdentifier = kind == .open ? "open-panel" : "save-panel"
        guard surface.identifier == expectedIdentifier,
              isNativeFilePanelSurface(role: surface.role, subrole: surface.subrole, identifier: surface.identifier),
              nodes.contains(where: { $0.role == "AXButton" && $0.identifier == "OKButton" }),
              nodes.contains(where: { $0.role == "AXButton" && $0.identifier == "CancelButton" }) else {
            return false
        }
        let confirmTitles = kind == .open ? ["打开", "Choose", "Open"] : ["存储", "Save", "另存为"]
        guard nodes.contains(where: { confirmTitles.contains($0.title) }) else { return false }
        if kind == .open { return true }
        return nodes.contains(where: { $0.role == "AXTextField" && $0.identifier == "saveAsNameTextField" })
    }

    private static func precedes<Element>(_ lhs: Node<Element>, _ rhs: Node<Element>) -> Bool {
        priority(lhs) < priority(rhs)
    }

    private static func priority<Element>(_ node: Node<Element>) -> Int {
        if isSurface(node) { return 0 }
        if node.role == "AXButton" || node.role == "AXTextField" || node.role == "AXStaticText" { return 1 }
        if isHighVolumeRole(node.role, identifier: node.identifier) { return 4 }
        return 2
    }
}
