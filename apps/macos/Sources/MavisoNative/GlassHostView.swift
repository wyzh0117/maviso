import AppKit

public final class GlassHostView: NSView {
    public let glass = NSGlassEffectView()
    public let logo = NSImageView()
    public let themeControl = NSSegmentedControl(labels:["Light","Dark"],trackingMode:.selectOne,target:nil,action:nil)
    public var onThemeChange: ((String)->Void)?
    public var isReducedTransparency: Bool { NSWorkspace.shared.accessibilityDisplayShouldReduceTransparency }
    public override init(frame:NSRect) {
        super.init(frame:frame)
        glass.cornerRadius=19
        let content=NSView()
        glass.contentView=content // Content is INSIDE the real material, never a sibling overlay.
        glass.translatesAutoresizingMaskIntoConstraints=false
        addSubview(glass)
        NSLayoutConstraint.activate([glass.leadingAnchor.constraint(equalTo:leadingAnchor),glass.trailingAnchor.constraint(equalTo:trailingAnchor),glass.topAnchor.constraint(equalTo:topAnchor),glass.bottomAnchor.constraint(equalTo:bottomAnchor)])
        logo.image=NSImage(contentsOf:NativeResources.root.appendingPathComponent("originalLogo.png"))
        logo.imageScaling = .scaleProportionallyUpOrDown
        logo.setAccessibilityLabel("满视 Maviso 原始透明管 Logo")
        let title=NSTextField(labelWithString:"满视 Maviso")
        title.font = .systemFont(ofSize:15,weight:.semibold)
        let caption=NSTextField(labelWithString:"整理内容")
        caption.font = .systemFont(ofSize:12,weight:.medium)
        caption.textColor = .secondaryLabelColor
        themeControl.selectedSegment=0
        themeControl.target=self; themeControl.action=#selector(changeTheme)
        themeControl.setAccessibilityLabel("界面主题：Light 或 Dark")
        for view in [logo,title,caption,themeControl] { view.translatesAutoresizingMaskIntoConstraints=false; content.addSubview(view) }
        NSLayoutConstraint.activate([
            logo.leadingAnchor.constraint(equalTo:content.leadingAnchor,constant:13),logo.widthAnchor.constraint(equalToConstant:36),logo.heightAnchor.constraint(equalToConstant:36),logo.centerYAnchor.constraint(equalTo:content.centerYAnchor),
            title.leadingAnchor.constraint(equalTo:logo.trailingAnchor,constant:8),title.centerYAnchor.constraint(equalTo:content.centerYAnchor),
            caption.leadingAnchor.constraint(equalTo:title.trailingAnchor,constant:28),caption.centerYAnchor.constraint(equalTo:content.centerYAnchor),
            themeControl.trailingAnchor.constraint(equalTo:content.trailingAnchor,constant:-13),themeControl.centerYAnchor.constraint(equalTo:content.centerYAnchor),themeControl.widthAnchor.constraint(equalToConstant:126)
        ])
    }
    required init?(coder:NSCoder) { fatalError("init(coder:) has not been implemented") }
    @objc private func changeTheme() { onThemeChange?(themeControl.selectedSegment==1 ? "dark":"light") }
}

final class FlippedView: NSView { override var isFlipped:Bool {true} }
