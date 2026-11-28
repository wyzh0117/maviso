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

func enabledInputSources() -> [TISInputSource]? {
    guard let list = TISCreateInputSourceList(nil, false) else { return nil }
    return sources(list)
}

func stringProperty(_ source: TISInputSource, _ key: CFString) -> String? {
    guard let property = TISGetInputSourceProperty(source, key),
          CFGetTypeID(unsafeBitCast(property, to: CFTypeRef.self)) == CFStringGetTypeID() else { return nil }
    return Unmanaged<CFString>.fromOpaque(property).takeUnretainedValue() as String
}

func sourceID(_ source: TISInputSource) -> String? {
    stringProperty(source, kTISPropertyInputSourceID)
}

func isEnableCapable(_ source: TISInputSource) -> Bool {
    guard let property = TISGetInputSourceProperty(source, kTISPropertyInputSourceIsEnableCapable),
          CFGetTypeID(unsafeBitCast(property, to: CFTypeRef.self)) == CFBooleanGetTypeID() else { return false }
    let value = Unmanaged<CFBoolean>.fromOpaque(property).takeUnretainedValue()
    return CFBooleanGetValue(value)
}

// This unfiltered enabled-list snapshot is exactly the form consumed by IMEGate.
// Check it before any installed-list lookup so an already-enabled runner is read-only.
guard let initiallyEnabled = enabledInputSources() else {
    fail("Cannot enumerate enabled native input sources; refusing to run the IME gate.")
}
if initiallyEnabled.contains(where: { sourceID($0) == identifier }) {
    print("Required Pinyin input source \(identifier) is already enabled; verifying without changing it.")
    exit(0)
}

let installedFilter = [kTISPropertyInputSourceID: identifier] as CFDictionary
guard let installedList = TISCreateInputSourceList(installedFilter, true) else {
    fail("Cannot enumerate installed native input sources; refusing to run the IME gate.")
}
let installedMatches = sources(installedList).filter { sourceID($0) == identifier }
guard installedMatches.count == 1, let source = installedMatches.first else {
    fail("Required Pinyin input source \(identifier) is not installed uniquely; provision Pinyin in the macOS runner image before IME acceptance.")
}
guard stringProperty(source, kTISPropertyInputSourceType) == (kTISTypeKeyboardInputMode as String) else {
    fail("Required Pinyin input source \(identifier) is not a keyboard input mode on this runner; refusing to run the IME gate.")
}
guard isEnableCapable(source) else {
    fail("Required Pinyin input source \(identifier) cannot be programmatically enabled; refusing to run the IME gate.")
}
guard let bundleID = stringProperty(source, kTISPropertyBundleID), !bundleID.isEmpty else {
    fail("Cannot identify the parent input method bundle for \(identifier); refusing to run the IME gate.")
}

// Carbon requires a mode's parent input method to be enabled first. Enabling only
// SCIM.ITABC can return noErr while the mode remains absent from the enabled list.
let parentFilter = [
    kTISPropertyBundleID: bundleID,
    kTISPropertyInputSourceType: kTISTypeKeyboardInputMethodModeEnabled as CFString
] as CFDictionary
guard let parentList = TISCreateInputSourceList(parentFilter, true) else {
    fail("Cannot enumerate the parent input method for \(identifier); refusing to run the IME gate.")
}
let parentMatches = sources(parentList).filter {
    stringProperty($0, kTISPropertyBundleID) == bundleID
        && stringProperty($0, kTISPropertyInputSourceType) == (kTISTypeKeyboardInputMethodModeEnabled as String)
}
guard parentMatches.count == 1, let parent = parentMatches.first,
      let parentID = sourceID(parent), parentID != identifier else {
    fail("Cannot uniquely identify the parent input method for \(identifier); refusing to run the IME gate.")
}
guard isEnableCapable(parent) else {
    fail("Parent input method \(parentID) cannot be programmatically enabled; refusing to run the IME gate.")
}

let deadline = Date().addingTimeInterval(TimeInterval(verificationSeconds))
var parentEnableRequested = false
var modeEnableRequested = false
var lastVerificationError: String?
repeat {
    if let enabledList = TISCreateInputSourceList(nil, false) {
        let enabled = sources(enabledList)
        lastVerificationError = nil
        if enabled.contains(where: { sourceID($0) == identifier }) {
            print("Verified \(identifier) in the enabled input source list after enabling its parent when needed; the IME gate may proceed.")
            exit(0)
        }

        if !enabled.contains(where: { sourceID($0) == parentID }) {
            if !parentEnableRequested {
                let status = TISEnableInputSource(parent)
                guard status == noErr else {
                    fail("Cannot enable parent input method \(parentID) for \(identifier) (OSStatus \(status)); refusing to run the IME gate.")
                }
                parentEnableRequested = true
                print("Enabled parent input method \(parentID); verifying it before enabling \(identifier), without selecting either source.")
            }
        } else if !modeEnableRequested {
            let status = TISEnableInputSource(source)
            guard status == noErr else {
                fail("Cannot enable required Pinyin input source \(identifier) (OSStatus \(status)); refusing to run the IME gate.")
            }
            modeEnableRequested = true
            print("Enabled required Pinyin input source \(identifier) after verifying parent \(parentID); verifying without selecting it.")
        }
    } else {
        lastVerificationError = "Cannot enumerate enabled native input sources"
    }
    Thread.sleep(forTimeInterval: pollInterval)
} while Date() < deadline

let detail = lastVerificationError.map { " Last verification error: \($0)." } ?? ""
fail("Pinyin input source \(identifier) did not become enabled within \(verificationSeconds) seconds after provisioning parent \(parentID); refusing to run the IME gate.\(detail)")
