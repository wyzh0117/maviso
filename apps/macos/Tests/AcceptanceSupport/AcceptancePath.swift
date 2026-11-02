import Foundation
public enum AcceptancePath{
    /// NSSavePanel adds a directory slash; compare canonical file identities,
    /// not the URL spelling, while rejecting non-file destinations entirely.
    public static func matches(_ actual:URL?,_ expected:URL)->Bool{
        guard let actual,actual.isFileURL,expected.isFileURL else{return false}
        return actual.resolvingSymlinksInPath().standardizedFileURL.path==expected.resolvingSymlinksInPath().standardizedFileURL.path
    }
    /// Permit picker navigation only inside the owned output or existing public
    /// fixture tree, plus individually reviewed fixed fixtures outside that tree.
    public static func allowsPickerNavigation(_ location:URL,ownedOutput:URL,publicFixtureRoot:URL,exactFixtures:[URL]=[])->Bool{
        guard location.isFileURL else{return false}
        let originalPath=location.standardizedFileURL.path
        let resolvedPath=location.resolvingSymlinksInPath().standardizedFileURL.path
        guard originalPath==resolvedPath else{return false}
        let roots=[ownedOutput,publicFixtureRoot].map{$0.resolvingSymlinksInPath().standardizedFileURL.path}
        if roots.contains(where:{resolvedPath.hasPrefix($0.hasSuffix("/") ? $0 : $0+"/")}){return true}
        return exactFixtures.contains{fixture in
            guard fixture.isFileURL else{return false}
            let path=fixture.standardizedFileURL.path
            return path==resolvedPath && fixture.resolvingSymlinksInPath().standardizedFileURL.path==path
        }
    }
}
