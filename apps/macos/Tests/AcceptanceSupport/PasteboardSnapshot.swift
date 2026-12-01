import AppKit

/// Copy every pasteboard item into a fresh, unassociated `NSPasteboardItem`.
///
/// A pasteboard item belongs to the pasteboard generation that produced it. After
/// `clearContents()` AppKit refuses to write the old instance back and raises an
/// Objective-C exception ("already associated with another pasteboard") that Swift
/// `do/catch` cannot intercept. The acceptance harness used to keep those old
/// instances, so a non-empty general clipboard stalled the main queue inside an
/// async `defer`. Copying each type's bytes into a new item keeps the restore data
/// without keeping the stale pasteboard association; types whose bytes cannot be
/// read are skipped, exactly as the acceptance restore semantics require.
public func snapshotPasteboardItems(_ pasteboard:NSPasteboard)->[NSPasteboardItem]{
    (pasteboard.pasteboardItems ?? []).compactMap{item in
        let copy=NSPasteboardItem()
        var copied=false
        for type in item.types{
            if let data=item.data(forType:type){copy.setData(data,forType:type);copied=true}
        }
        return copied ? copy:nil
    }
}

/// Restore a snapshot taken by `snapshotPasteboardItems` onto the same pasteboard.
/// Returns whether AppKit accepted the write, so the caller always restores the
/// previous clipboard instead of silently leaving it cleared.
@discardableResult
public func restorePasteboard(_ pasteboard:NSPasteboard,items:[NSPasteboardItem])->Bool{
    pasteboard.clearContents()
    guard !items.isEmpty else{return true}
    return pasteboard.writeObjects(items)
}
