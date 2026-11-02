import Foundation
public enum SubprocessEnvironment {
    /// Utility children never inherit the host process environment or model secrets.
    public static func utility(overrides:[String:String]?=nil)->[String:String]{
        var values=["PATH":"/usr/bin:/bin:/usr/sbin:/sbin","LANG":"en_US.UTF-8"]
        values["HOME"]=overrides?["HOME"] ?? FileManager.default.homeDirectoryForCurrentUser.path
        values["TMPDIR"]=overrides?["TMPDIR"] ?? NSTemporaryDirectory()
        if let fixedHome=overrides?["CFFIXED_USER_HOME"]{values["CFFIXED_USER_HOME"]=fixedHome}
        return values
    }
}
