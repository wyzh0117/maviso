import AppKit
import Foundation
import MavisoNative
import MavisoAcceptanceSupport

extension IntegrationVerifier {
    func modelSecureFields(in window: NSWindow) -> [NSSecureTextField] {
        window.contentView.map { descendants($0).compactMap { $0 as? NSSecureTextField } } ?? []
    }

    func cancelVisibleSecurePrompt() throws {
        guard let sheet = NSApp.windows.first(where: { $0.isVisible && modelSecureFields(in: $0).count == 1 }),
              let field = modelSecureFields(in: sheet).first,
              field.stringValue.isEmpty,
              let cancel = (sheet.contentView.map { descendants($0) } ?? []).compactMap({ $0 as? NSButton }).first(where: { $0.title == "取消" })
        else { throw HostError.unavailable("Visible empty native credential prompt or its Cancel control was not found") }
        cancel.performClick(nil)
    }

    func runModelCancelPreflight() async throws {
        let home = (try await evaluate(controller.workspace, "!!document.querySelector('.home-import-card') && !document.querySelector('.home-import-card').closest('[hidden]')")) as? Bool == true
        record("fresh empty home is visible", home, "no workpage or document was created")
        guard home else { throw HostError.unavailable("Expected the initial empty home before model settings") }

        let initial = try await bridge("models.list") as? [String: Any] ?? [:]
        let initialConnections = initial["connections"] as? [[String: Any]] ?? []
        record("model store starts empty", initialConnections.isEmpty)
        guard initialConnections.isEmpty else { throw HostError.denied("Model cancellation preflight requires a fresh empty model store") }

        clickNative(try nativeButton("settings"))
        try await wait("model settings opened directly from empty home") {
            (try? await self.evaluate(self.controller.workspace, "!!document.querySelector('[data-testid=model-settings]') && !document.querySelector('.settings-container').hidden")) as? Bool == true
        }
        record("native Settings opens from empty home", true, "did not use the Add Workpage menu")

        try await clickPublicButton("添加连接", scope: ".settings-container:not([hidden])")
        try await wait("new model connection form") {
            (try? await self.evaluate(self.controller.workspace, "!!document.querySelector('.settings-container:not([hidden]) [data-testid=model-setup-card]')")) as? Bool == true
        }
        let noModelId = (try await evaluate(controller.workspace, "!document.querySelector('.settings-container:not([hidden]) input[aria-label=\"模型 ID\"]') && !document.querySelector('.settings-container:not([hidden]) input[aria-label=\"手动模型 ID\"]')")) as? Bool == true
        let noWebSecret = (try await evaluate(controller.workspace, "!document.querySelector('.settings-container:not([hidden]) input[type=password]')")) as? Bool == true
        record("new connection has no model ID and no web credential field", noModelId && noWebSecret)
        guard noModelId && noWebSecret else { throw HostError.denied("The blank connection form exposed an unexpected model or credential field") }

        for attempt in 1...2 {
            try await clickPublicButton("输入 API Key 并获取模型", scope: ".settings-container:not([hidden])")
            try await wait("native secure prompt attempt \(attempt)", seconds: 10) { self.secureSheetVisible() }
            let sheet = NSApp.windows.first(where: { $0.isVisible && self.modelSecureFields(in: $0).count == 1 })
            let empty = sheet.flatMap { self.modelSecureFields(in: $0).first?.stringValue.isEmpty } == true
            record("attempt \(attempt) opens an empty native secure field", empty, "no credential was typed")
            guard empty else { throw HostError.denied("Native secure field did not start empty") }
            try cancelVisibleSecurePrompt()
            try await wait("native secure prompt cancellation \(attempt)", seconds: 10) { !self.secureSheetVisible() }
            try await wait("cancelled draft message \(attempt)", seconds: 10) {
                (try? await self.evaluate(self.controller.workspace, "document.querySelector('.settings-container:not([hidden])')?.innerText.includes('模型连接已取消')")) as? Bool == true
            }
            let after = try await bridge("models.list") as? [String: Any] ?? [:]
            let afterConnections = after["connections"] as? [[String: Any]] ?? []
            let webSecretStillAbsent = (try await evaluate(controller.workspace, "!document.querySelector('.settings-container:not([hidden]) input[type=password]')")) as? Bool == true
            let clean = afterConnections.isEmpty && webSecretStillAbsent && !secureSheetVisible()
            record("cancel \(attempt) leaves no saved model or web secret field", clean)
            guard clean else { throw HostError.denied("Cancelling the native prompt changed the saved model state") }

            if attempt == 1 {
                try await clickPublicButton("放弃此连接", scope: ".settings-container:not([hidden])")
                try await clickPublicButton("添加连接", scope: ".settings-container:not([hidden])")
            }
        }
    }
}
