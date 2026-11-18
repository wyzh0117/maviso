import test from 'node:test'; import assert from 'node:assert/strict'; import vm from 'node:vm'; import fs from 'node:fs';
const scriptPath='apps/macos/Sources/MavisoNative/Resources/SelectionCapture.js';
function fixture(sensitiveNodes=[]) {
 const listeners={},messages=[]; let selection={isCollapsed:true,rangeCount:0,toString:()=>''};
 const doc={querySelectorAll:()=>sensitiveNodes,title:'Forged page title',activeElement:{tagName:'BODY'},addEventListener:(n,f)=>{listeners[n]=f;}};
 const context={document:doc,window:{getSelection:()=>selection,webkit:{messageHandlers:{selectionCapture:{postMessage:p=>messages.push(p)}}}},setTimeout:f=>{f();return 1},clearTimeout(){},Date,Array,Math}; context.globalThis=context; vm.createContext(context);
 assert.ok(fs.existsSync(scriptPath),'selection capture is missing');vm.runInContext(fs.readFileSync(scriptPath,'utf8'),context);
 return {messages,send:(n,e={})=>listeners[n]?.({isTrusted:true,buttons:0,clientX:5,clientY:5,preventDefault(){},...e}),select:()=>{selection={isCollapsed:false,rangeCount:1,toString:()=> 'First line\nSecond line',getRangeAt:()=>({intersectsNode:node=>node.sensitive,getClientRects:()=>[{x:0,y:0,width:90,height:10},{x:0,y:20,width:50,height:10}],startContainer:{parentElement:{closest:()=>null}},endContainer:{parentElement:{closest:()=>null}}})}},doc};
}
test('a nonempty selection requires completed drag and hover on exact selected line, not bounding box gap',()=>{
 const f=fixture();f.select();f.send('selectionchange');f.send('mouseup');assert.equal(f.messages.filter(m=>m.type==='selection').length,0);
 f.send('mousemove',{clientX:5,clientY:15});assert.equal(f.messages.filter(m=>m.type==='selection').length,0);
 f.send('mousemove',{clientX:5,clientY:25});assert.equal(f.messages.at(-1).text,'First line\nSecond line');assert.equal(f.messages.at(-1).rects.length,2);
});
test('synthetic events, active drag, sensitive controls, and escaped selection never produce quote',()=>{
 for(const event of [{isTrusted:false},{buttons:1}]) { const f=fixture();f.select();f.send('mouseup');f.send('mousemove',event);assert.equal(f.messages.filter(m=>m.type==='selection').length,0); }
 const f=fixture();f.select();f.doc.activeElement={tagName:'INPUT'};f.send('mouseup');f.send('mousemove');assert.equal(f.messages.filter(m=>m.type==='selection').length,0);
 const g=fixture();g.select();g.send('mouseup');g.send('keydown',{key:'Escape'});g.send('mousemove');assert.equal(g.messages.filter(m=>m.type==='selection').length,0);
});
test('scroll hides a prior quote and cannot reuse stale selected geometry before a new hover',()=>{
 const f=fixture();f.select();f.send('mouseup');f.send('mousemove');assert.equal(f.messages.at(-1).type,'selection');f.send('scroll');assert.equal(f.messages.at(-1).type,'clear');
});

test('a body range crossing an editable middle node is never quoted',()=>{
 const f=fixture([{sensitive:true}]);f.select();f.send('mouseup');f.send('mousemove');assert.equal(f.messages.filter(m=>m.type==='selection').length,0);
});


test('the trusted physical quote shortcut tolerates an Option glyph without arming the hover overlay',()=>{
 const chord={key:'œ',code:'KeyQ',altKey:true,metaKey:true};
 const accepted=fixture();accepted.select();let suppressed=0;
 accepted.send('keydown',{...chord,preventDefault(){suppressed++}});
 assert.deepEqual(accepted.messages.map(m=>m.type),['keyboard-quote']);
 assert.equal(accepted.messages[0].text,'First line\nSecond line');
 assert.equal(suppressed,1);
 for(const disallowed of [{isTrusted:false},{code:'KeyW'},{altKey:false},{metaKey:false},{ctrlKey:true},{shiftKey:true},{repeat:true},{isComposing:true}]){
  const f=fixture();f.select();f.send('keydown',{...chord,...disallowed});assert.equal(f.messages.some(m=>m.type==='keyboard-quote'),false);
 }
 const noRange=fixture();noRange.send('keydown',chord);assert.equal(noRange.messages.length,0);
 for(const unavailable of [f=>f.send('scroll'),f=>f.send('keydown',{key:'Escape'}),f=>{f.doc.activeElement={tagName:'INPUT'}}]){
  const f=fixture();f.select();unavailable(f);f.send('keydown',chord);assert.equal(f.messages.some(m=>m.type==='keyboard-quote'),false);
 }
 const sensitive=fixture([{sensitive:true}]);sensitive.select();sensitive.send('keydown',chord);assert.equal(sensitive.messages.length,0);
});
