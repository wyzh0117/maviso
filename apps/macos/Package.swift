// swift-tools-version: 6.0
import PackageDescription
let package = Package(
    name: "MavisoNative",
    platforms: [.macOS("26.0")],
    products: [.executable(name:"MavisoIntegrationTest",targets:["MavisoIntegrationTest"]), .executable(name:"MavisoRenderPDF",targets:["MavisoRenderPDF"]), .executable(name:"Maviso",targets:["Maviso"]), .executable(name:"MavisoSelfTest",targets:["MavisoSelfTest"])],
    targets: [
        .target(name:"MavisoNative",resources:[.copy("Resources")]),
        .executableTarget(name:"MavisoRenderPDF",dependencies:["MavisoNative"]),
        .executableTarget(name:"Maviso",dependencies:["MavisoNative"],path:"Sources/MavisoApp"),
        .executableTarget(name:"MavisoSelfTest",dependencies:["MavisoNative"],path:"Tests/MavisoSelfTest"),
        .executableTarget(name:"MavisoIntegrationTest",dependencies:["MavisoNative"],path:"Tests/MavisoIntegrationTest"),
        .testTarget(name:"MavisoNativeTests",dependencies:["MavisoNative"])
    ],
    swiftLanguageModes: [.v5]
)
