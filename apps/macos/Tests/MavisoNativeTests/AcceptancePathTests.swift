import XCTest
import MavisoAcceptanceSupport
final class AcceptancePathTests:XCTestCase{
    func testDirectoryURLSpellingDoesNotChangeNativeDestinationIdentity()throws{
        let root=FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer{try? FileManager.default.removeItem(at:root)}
        try FileManager.default.createDirectory(at:root,withIntermediateDirectories:true)
        let target=root.appendingPathComponent("approved",isDirectory:false)
        try FileManager.default.createDirectory(at:target,withIntermediateDirectories:true)
        let panelURL=URL(fileURLWithPath:target.path,isDirectory:true)
        XCTAssertTrue(AcceptancePath.matches(panelURL,target))
        let alias=root.appendingPathComponent("alias")
        try FileManager.default.createSymbolicLink(at:alias,withDestinationURL:target)
        XCTAssertTrue(AcceptancePath.matches(alias,target))
        XCTAssertFalse(AcceptancePath.matches(root.appendingPathComponent("other"),target))
        XCTAssertFalse(AcceptancePath.matches(nil,target))
        XCTAssertFalse(AcceptancePath.matches(URL(string:"https://example.com"+target.path),target))
        let html=target.appendingPathComponent("integration.html")
        XCTAssertFalse(AcceptancePath.matches(target.appendingPathComponent("integration.html.html"),html))
    }
    func testPickerNavigationAllowsOnlyOwnedOutputPublicFixturesAndExactExtraFixture()throws{
        let root=FileManager.default.temporaryDirectory.appendingPathComponent("maviso-picker-roots-"+UUID().uuidString,isDirectory:true)
        defer{try? FileManager.default.removeItem(at:root)}
        let output=root.appendingPathComponent("owned-output",isDirectory:true)
        let publicFixtures=root.appendingPathComponent("tests/fixtures",isDirectory:true)
        let extraFixtures=root.appendingPathComponent("dist/native-acceptance/test-fixtures",isDirectory:true)
        let outside=root.appendingPathComponent("outside",isDirectory:true)
        for directory in [output,publicFixtures,extraFixtures,outside]{
            try FileManager.default.createDirectory(at:directory,withIntermediateDirectories:true)
        }
        let ownedOutput=output.appendingPathComponent("result.html")
        let publicFixture=publicFixtures.appendingPathComponent("public.txt")
        let fixedFixture=extraFixtures.appendingPathComponent("complex-two-pages.docx")
        let sibling=extraFixtures.appendingPathComponent("unreviewed.docx")
        let external=outside.appendingPathComponent("private.docx")
        for file in [ownedOutput,publicFixture,fixedFixture,sibling,external]{try Data("synthetic".utf8).write(to:file)}
        XCTAssertTrue(AcceptancePath.allowsPickerNavigation(ownedOutput,ownedOutput:output,publicFixtureRoot:publicFixtures,exactFixtures:[fixedFixture]))
        XCTAssertTrue(AcceptancePath.allowsPickerNavigation(publicFixture,ownedOutput:output,publicFixtureRoot:publicFixtures,exactFixtures:[fixedFixture]))
        XCTAssertTrue(AcceptancePath.allowsPickerNavigation(fixedFixture,ownedOutput:output,publicFixtureRoot:publicFixtures,exactFixtures:[fixedFixture]))
        XCTAssertFalse(AcceptancePath.allowsPickerNavigation(sibling,ownedOutput:output,publicFixtureRoot:publicFixtures,exactFixtures:[fixedFixture]))
        let escapingAlias=extraFixtures.appendingPathComponent("escape.docx")
        try FileManager.default.createSymbolicLink(at:escapingAlias,withDestinationURL:external)
        XCTAssertFalse(AcceptancePath.allowsPickerNavigation(escapingAlias,ownedOutput:output,publicFixtureRoot:publicFixtures,exactFixtures:[fixedFixture]))
        XCTAssertFalse(AcceptancePath.allowsPickerNavigation(URL(string:"https://example.com/private.docx")!,ownedOutput:output,publicFixtureRoot:publicFixtures,exactFixtures:[fixedFixture]))
    }
}
