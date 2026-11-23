// swift-tools-version: 6.0
import PackageDescription
let package = Package(
    name: "MavisoNative",
    platforms: [.macOS("26.0")],
    products: [.executable(name:"MavisoIntegrationTest",targets:["MavisoIntegrationTest"]), .executable(name:"MavisoRenderPDF",targets:["MavisoRenderPDF"]), .executable(name:"Maviso",targets:["Maviso"]), .executable(name:"MavisoUpdateHelper",targets:["MavisoUpdateHelper"]), .executable(name:"MavisoSelfTest",targets:["MavisoSelfTest"])],
    targets: [
        .target(name:"MavisoNative",resources:[.copy("Resources")],swiftSettings:[.unsafeFlags(["-enable-testing"],.when(configuration:.debug))]),
        .target(name:"MavisoAcceptanceSupport",dependencies:["MavisoNative"],path:"Tests/AcceptanceSupport"),
        .executableTarget(name:"MavisoRenderPDF",dependencies:["MavisoNative"]),
        .executableTarget(name:"Maviso",dependencies:["MavisoNative"],path:"Sources/MavisoApp",exclude:["UpdateMenuController.swift"]),
        .executableTarget(name:"MavisoUpdateHelper",dependencies:["MavisoNative"],path:"Sources/MavisoUpdateHelper"),
        .executableTarget(name:"MavisoSelfTest",dependencies:["MavisoNative"],path:"Tests/MavisoSelfTest"),
        .executableTarget(name:"MavisoIntegrationTest",dependencies:["MavisoNative","MavisoAcceptanceSupport"],path:"Tests/MavisoIntegrationTest"),
        .testTarget(name:"MavisoNativeTests",dependencies:["MavisoNative","MavisoAcceptanceSupport"])
    ],
    swiftLanguageModes: [.v5]
)
