# Next native integration surface

Frontend implementation owns apps/workspace; worker Node implementation owns workers/tasks. Native host retains all file grants and credentials. `window.maviso.request` methods are explicit (no shell, no arbitrary network, no arbitrary paths).

- document.new/open -> {snapshot, documentRef, pathLabel, fileRef?, sha256?}. open optional fileRef is existing native directory/file grant only; otherwise NSOpenPanel.
- document.save {documentRef,snapshot,format:'html'|'md',saveAs,expectedHash?} -> {documentRef,fileRef,sha256,pathLabel}. New/SaveAs uses NSSavePanel; conflicts require reload/SaveAs, never silently overwrite external edits.
- files.chooseDirectory {documentRef?}; files.list {directoryRef} -> {directoryRef,pathLabel,entries:FileEntry[],parentRef?}. Include unsupported filetypes. Directory grants are explicit NSOpenPanel, no ambient parent scanning from a single-file grant.
- files.open {ref}: explicit system-open; executable/application files require confirmation. Supported files may instead use document.open{fileRef}.
- media.import{documentRef} -> {media:MediaAsset[],sources:SourceRef[]}; originals/copies preserved under document root.
- models.list -> {connections:ModelConnection[],defaultId?,credentialStates:Record<id,'set'|'missing'|'unknown'>}. Public config in AppSupport; key only Keychain.
- models.save {connection,setDefault}; origin changes show actual destination, require explicit native acceptance and clear old credential association.
- models.credential {connectionId,action:'set'|'delete'|'status'} -> {status:'set'|'missing'|'unknown'}. Only native secure text field accepts a new secret; key never returns to WKWebView.
- models.delete {connectionId}: remove public config/Keychain after explicit UI action.
- tasks.start{kind:'model.check'|'discover'|'chat'|'generate'|'media.capture',documentRef?,input} -> JobRecord; native resolves file refs and injects credential only into private worker stdin.
- tasks.cancel{jobId}; tasks.get{jobId}. Events job.updated payload JobRecord, job.delta payload{jobId,text}. All task output remains data.
- browser.activate{tabId}, navigate{tabId,url}, back/forward/reload{tabId}, close{tabId}, setFrame{tabId,x,y,width,height,visible}. Preserve each browser's history; external browser has no privileged bridge. All browser events include tabId.
- outputs.save{documentRef,requestId}: explicit output directory picker copies only recorded generated output files, preserving relative assets; no arbitrary output paths supplied by web/model.
- theme.set{theme:'light'|'dark'}; theme.changed event{theme}.

## Worker stdio protocol
Requests {id,method,params}, responses {id,result} or {id,error:{code,message}}, events {type,payload}. Native host-only worker methods may include internal absolute roots/tool paths after grant resolution. These names are not bridge methods. Max message bytes bounded; worker stdout JSON only, stderr redacted. Node bundled runtime invoked via Process with arguments, no loopback service. Cancellation propagates AbortSignal and terminates child tool group.

## PDF preview helper
Native macOS CLI executable `MavisoRenderPDF <inputPDF> <outputDirectory>` uses PDFKit and emits `page-1.png` etc for every actual PDF page. Return nonzero on incomplete render; no placeholders accepted as previews. Worker generation receives pdfRendererPath from native bundled runtime, not web input.
