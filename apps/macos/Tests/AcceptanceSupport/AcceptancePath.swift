import Foundation
public enum AcceptancePath{
    /// NSSavePanel adds a directory slash; compare canonical file identities,
    /// not the URL spelling, while rejecting non-file destinations entirely.
    public static func matches(_ actual:URL?,_ expected:URL)->Bool{
        guard let actual,actual.isFileURL,expected.isFileURL else{return false}
        return actual.resolvingSymlinksInPath().standardizedFileURL.path==expected.resolvingSymlinksInPath().standardizedFileURL.path
    }
}
