// swift-tools-version: 6.0
import PackageDescription
let package = Package(
    name: "MavisoNative",
    platforms: [.macOS("26.0")],
    products: [.executable(name:"MavisoRenderPDF",targets:["MavisoRenderPDF"]), .executable(name:"Maviso",targets:["Maviso"]), .executable(name:"MavisoSelfTest",targets:["MavisoSelfTest"])],
    targets: [
        .target(name:"MavisoNative",resources:[.copy("Resources")]),
        .executableTarget(name:"MavisoRenderPDF",dependencies:["MavisoNative"]),
        .executableTarget(name:"Maviso",dependencies:["MavisoNative"],path:"Sources/MavisoApp"),
        .executableTarget(name:"MavisoSelfTest",dependencies:["MavisoNative"],path:"Tests/MavisoSelfTest"),
        .testTarget(name:"MavisoNativeTests",dependencies:["MavisoNative"])
    ],
    swiftLanguageModes: [.v5]
)
