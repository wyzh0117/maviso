import Foundation

enum NativeSaveTargetPolicy {
    static func accepts(format:String,fileExtension:String)->Bool{
        let ext=fileExtension.lowercased()
        switch format{
        case "html":return ["html","htm"].contains(ext)
        case "md":return ["md","markdown"].contains(ext)
        case "txt":return ext=="txt"
        default:return false
        }
    }
}
