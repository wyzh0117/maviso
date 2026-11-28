import Carbon
import Foundation

func fail(_ message: String) -> Never {
    FileHandle.standardError.write(Data((message + "\n").utf8))
    exit(1)
}

guard ProcessInfo.processInfo.environment["GITHUB_ACTIONS"] == "true" else {
    fail("CI-only Pinyin preflight requires GITHUB_ACTIONS=true; refusing to run outside GitHub Actions.")
}

let identifier = "com.apple.inputmethod.SCIM.ITABC"
let verificationSeconds = 15
let pollInterval: TimeInterval = 0.2

func sources(_ unmanaged: Unmanaged<CFArray>) -> [TISInputSource] {
    let list = unmanaged.takeRetainedValue()
    return (0..<CFArrayGetCount(list)).compactMap { index -> TISInputSource? in
        guard let value = CFArrayGetValueAtIndex(list, index) else { return nil }
        return unsafeBitCast(value, to: TISInputSource.self)
    }
}

func sourceID(_ source: TISInputSource) -> String? {
    guard let property = TISGetInputSourceProperty(source, kTISPropertyInputSourceID) else { return nil }
    return Unmanaged<CFString>.fromOpaque(property).takeUnretainedValue() as String
}

func isEnabled(_ source: TISInputSource) -> Bool {
    guard let property = TISGetInputSourceProperty(source, kTISPropertyInputSourceIsEnabled),
          CFGetTypeID(unsafeBitCast(property, to: CFTypeRef.self)) == CFBooleanGetTypeID() else { return false }
    let value = Unmanaged<CFBoolean>.fromOpaque(property).takeUnretainedValue()
    return CFBooleanGetValue(value)
}

guard let installedList = TISCreateInputSourceList(nil, true) else {
    fail("Cannot enumerate installed native input sources; refusing to run the IME gate.")
}
guard let source = sources(installedList).first(where: { sourceID($0) == identifier }) else {
    fail("Required Pinyin input source \(identifier) is not installed; provision Pinyin in the macOS runner image before IME acceptance.")
}

if isEnabled(source) {
    print("Required Pinyin input source \(identifier) is already enabled; verifying without changing it.")
} else {
    let status = TISEnableInputSource(source)
    guard status == noErr else {
        fail("Cannot enable required Pinyin input source \(identifier) (OSStatus \(status)); refusing to run the IME gate.")
    }
    print("Enabled required Pinyin input source \(identifier); verifying without selecting it.")
}

let deadline = Date().addingTimeInterval(TimeInterval(verificationSeconds))
var lastVerificationError: String?
repeat {
    let enabledList = TISCreateInputSourceList(nil, false)
    if let enabledList {
        lastVerificationError = nil
        if sources(enabledList).contains(where: { sourceID($0) == identifier }) {
            print("Verified \(identifier) in the enabled input source list; the IME gate may proceed.")
            exit(0)
        }
    } else {
        lastVerificationError = "Cannot enumerate enabled native input sources"
    }
    Thread.sleep(forTimeInterval: pollInterval)
} while Date() < deadline

let detail = lastVerificationError.map { " Last verification error: \($0)." } ?? ""
fail("Pinyin input source \(identifier) did not become enabled within \(verificationSeconds) seconds; refusing to run the IME gate.\(detail)")
