import Foundation
public enum AcceptanceInput{
    /// WindowServer routes HID input only to this process's unobstructed foreground key window.
    public static func permitsHIDWindowInput(applicationActive:Bool,isForegroundProcess:Bool,windowVisible:Bool,windowKey:Bool,hasAttachedSheet:Bool,hasModalWindow:Bool)->Bool{
        applicationActive && isForegroundProcess && windowVisible && windowKey && !hasAttachedSheet && !hasModalWindow
    }
    /// Conservative Quartz Unicode payload size; never splits a UTF-16 pair.
    /// Chunking changes event transport only, not the public input text.
    public static func keyChunks(_ text:String)->[String]{
        var chunks:[String]=[],current="",units=0
        for scalar in text.unicodeScalars{
            let count=scalar.value>0xFFFF ? 2:1
            if units+count>16{chunks.append(current);current="";units=0}
            current.unicodeScalars.append(scalar);units+=count
        }
        if !current.isEmpty{chunks.append(current)}
        return chunks
    }
}
