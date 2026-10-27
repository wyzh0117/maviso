import AppKit

public final class GlassHostView:NSView {
    public let glass=NSGlassEffectView(),logo=NSImageView()
    public let themeControl=NSSegmentedControl(labels:["Light","Dark"],trackingMode:.selectOne,target:nil,action:nil)
    public let stageControl=NSSegmentedControl(labels:["整理内容","生成成品"],trackingMode:.selectOne,target:nil,action:nil)
    public let primaryButton=NSButton(title:"保存",target:nil,action:nil)
    private let newButton=NSButton(title:"新建",target:nil,action:nil),openButton=NSButton(title:"打开",target:nil,action:nil),settingsButton=NSButton(title:"设置",target:nil,action:nil)
    private let caption=NSTextField(labelWithString:"整理内容")
    private var productConstraints:[NSLayoutConstraint]=[]
    public var onThemeChange:((String)->Void)?
    public var onAction:((String)->Void)?
    public var isReducedTransparency:Bool{NSWorkspace.shared.accessibilityDisplayShouldReduceTransparency}
    public override init(frame:NSRect){
        super.init(frame:frame);glass.cornerRadius=19
        let content=NSView();glass.contentView=content
        glass.translatesAutoresizingMaskIntoConstraints=false;addSubview(glass)
        NSLayoutConstraint.activate([glass.leadingAnchor.constraint(equalTo:leadingAnchor),glass.trailingAnchor.constraint(equalTo:trailingAnchor),glass.topAnchor.constraint(equalTo:topAnchor),glass.bottomAnchor.constraint(equalTo:bottomAnchor)])
        logo.image=NSImage(contentsOf:NativeResources.root.appendingPathComponent("originalLogo.png"));logo.imageScaling = .scaleProportionallyUpOrDown;logo.setAccessibilityLabel("满视 Maviso 原始透明管 Logo")
        let title=NSTextField(labelWithString:"满视 Maviso");title.font = .systemFont(ofSize:15,weight:.semibold)
        caption.font = .systemFont(ofSize:12,weight:.medium);caption.textColor = .secondaryLabelColor
        themeControl.selectedSegment=0;themeControl.target=self;themeControl.action=#selector(changeTheme);themeControl.setAccessibilityLabel("界面主题：Light 或 Dark")
        stageControl.selectedSegment=0;stageControl.target=self;stageControl.action=#selector(changeStage);stageControl.setAccessibilityLabel("工作阶段：整理内容或生成成品")
        for (button,action) in [(newButton,"new"),(openButton,"open"),(primaryButton,"primary"),(settingsButton,"settings")]{button.identifier=NSUserInterfaceItemIdentifier(action);button.target=self;button.action=#selector(performAction(_:));button.bezelStyle = .rounded;button.font = .systemFont(ofSize:12,weight:.medium)}
        for view in [logo,title,caption,themeControl,stageControl,newButton,openButton,primaryButton,settingsButton]{view.translatesAutoresizingMaskIntoConstraints=false;content.addSubview(view)}
        NSLayoutConstraint.activate([
            logo.leadingAnchor.constraint(equalTo:content.leadingAnchor,constant:13),logo.widthAnchor.constraint(equalToConstant:36),logo.heightAnchor.constraint(equalToConstant:36),logo.centerYAnchor.constraint(equalTo:content.centerYAnchor),
            title.leadingAnchor.constraint(equalTo:logo.trailingAnchor,constant:8),title.centerYAnchor.constraint(equalTo:content.centerYAnchor),title.widthAnchor.constraint(equalToConstant:100),
            caption.leadingAnchor.constraint(equalTo:title.trailingAnchor,constant:20),caption.centerYAnchor.constraint(equalTo:content.centerYAnchor),
            themeControl.trailingAnchor.constraint(equalTo:content.trailingAnchor,constant:-13),themeControl.centerYAnchor.constraint(equalTo:content.centerYAnchor),themeControl.widthAnchor.constraint(equalToConstant:126)
        ])
        productConstraints=[stageControl.leadingAnchor.constraint(equalTo:title.trailingAnchor,constant:14),stageControl.widthAnchor.constraint(equalToConstant:164),stageControl.centerYAnchor.constraint(equalTo:content.centerYAnchor),
            settingsButton.trailingAnchor.constraint(equalTo:themeControl.leadingAnchor,constant:-10),settingsButton.widthAnchor.constraint(equalToConstant:56),
            primaryButton.trailingAnchor.constraint(equalTo:settingsButton.leadingAnchor,constant:-6),primaryButton.widthAnchor.constraint(equalToConstant:82),
            openButton.trailingAnchor.constraint(equalTo:primaryButton.leadingAnchor,constant:-6),openButton.widthAnchor.constraint(equalToConstant:48),
            newButton.trailingAnchor.constraint(equalTo:openButton.leadingAnchor,constant:-6),newButton.widthAnchor.constraint(equalToConstant:48),
            newButton.leadingAnchor.constraint(greaterThanOrEqualTo:stageControl.trailingAnchor,constant:8)]
        for button in [newButton,openButton,primaryButton,settingsButton]{productConstraints.append(button.centerYAnchor.constraint(equalTo:content.centerYAnchor))}
        configureProductControls(false)
    }
    public func configureProductControls(_ enabled:Bool){
        for view in [stageControl,newButton,openButton,primaryButton,settingsButton]{view.isHidden = !enabled}
        caption.isHidden=enabled
        if enabled{NSLayoutConstraint.activate(productConstraints)}else{NSLayoutConstraint.deactivate(productConstraints)}
    }
    public func applyState(title:String,stage:String,dirty:Bool,settings:Bool,canSave:Bool,canGenerate:Bool){
        stageControl.selectedSegment=stage=="generate" ? 1:0;stageControl.isEnabled = !settings
        primaryButton.title=stage=="generate" ? "生成成品":(dirty ? "保存更改":"保存")
        primaryButton.isEnabled = !settings && (stage=="generate" ? canGenerate:canSave)
        primaryButton.toolTip=title;settingsButton.title=settings ? "返回":"设置"
    }
    required init?(coder:NSCoder){fatalError("init(coder:) has not been implemented")}
    @objc private func changeTheme(){onThemeChange?(themeControl.selectedSegment==1 ? "dark":"light")}
    @objc private func changeStage(){onAction?(stageControl.selectedSegment==1 ? "stage.generate":"stage.organize")}
    @objc private func performAction(_ sender:NSButton){if let action=sender.identifier?.rawValue{onAction?(action)}}
}
final class FlippedView:NSView{override var isFlipped:Bool{true}}
