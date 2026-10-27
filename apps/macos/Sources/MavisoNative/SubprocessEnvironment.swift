import Foundation
public enum SubprocessEnvironment {
    /// Utility children never inherit the host process environment or model secrets.
    public static func utility()->[String:String]{["PATH":"/usr/bin:/bin:/usr/sbin:/sbin","HOME":FileManager.default.homeDirectoryForCurrentUser.path,"TMPDIR":NSTemporaryDirectory(),"LANG":"en_US.UTF-8"]}
}
