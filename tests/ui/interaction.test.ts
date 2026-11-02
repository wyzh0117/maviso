import test from 'node:test';
import assert from 'node:assert/strict';
import { documentLink, sameConnection, validatedConnection, validatedDiscoveryDraft } from '../../apps/workspace/src/interaction.ts';
import type {ModelConnection} from '../../packages/models/src/types.ts';
const connection:ModelConnection={id:'a',name:'A',provider:'openai-compatible',protocol:'openai',baseURL:'https://api.example.org/v1',model:'model',credentialOrigin:'https://api.example.org',timeoutMs:60000,maxOutputTokens:4096};
test('document href classification never turns relative files or unsupported schemes into websites',()=>{
 assert.deepEqual(documentLink('https://example.org/a'),{kind:'web',url:'https://example.org/a'});
 assert.deepEqual(documentLink('originals/a%20b.docx'),{kind:'resource',path:'originals/a b.docx'});
 assert.deepEqual(documentLink('./assets/a.png'),{kind:'resource',path:'assets/a.png'});
 assert.deepEqual(documentLink('#footnote-1'),{kind:'fragment',id:'footnote-1'});
 for(const path of ['../a','a/../../secret','%2e%2e/a','//example.org/a','file:///etc/passwd','mailto:person@example.org','javascript:alert(1)','a%252f..%252fb'])assert.equal(documentLink(path).kind,'unavailable',path);
});
test('model form validation matches HTTPS, 300 second and 32768 token adapter limits',()=>{
 assert.equal(validatedConnection({...connection,timeoutMs:300000,maxOutputTokens:32768}).credentialOrigin,'https://api.example.org');
 for(const patch of [{baseURL:'http://api.example.org/v1'},{baseURL:'https://u:p@example.org/v1'},{baseURL:'https://api.example.org/v1?key=not-allowed'},{timeoutMs:300001},{timeoutMs:0},{maxOutputTokens:32769},{maxOutputTokens:1.5},{temperature:3}])assert.throws(()=>validatedConnection({...connection,...patch}));
});
test('new model discovery validates protocol and endpoint before a model ID or saved config exists',()=>{
 const draft={...connection,name:'新模型连接',model:'',credentialOrigin:''};
 const validated=validatedDiscoveryDraft(draft);
 assert.equal(validated.model,'');assert.equal(validated.credentialOrigin,'https://api.example.org');
 assert.throws(()=>validatedConnection(draft),'final connection save still requires a selected model ID');
 for(const patch of [{baseURL:'http://api.example.org/v1'},{protocol:'unsupported' as ModelConnection['protocol']},{provider:'unsupported' as ModelConnection['provider']},{baseURL:'https://models.example/v1',provider:'deepseek' as ModelConnection['provider']}])assert.throws(()=>validatedDiscoveryDraft({...draft,...patch}));
 assert.equal(validatedDiscoveryDraft({...draft,baseURL:'https://api.deepseek.com/v1',provider:'deepseek'}).credentialOrigin,'https://api.deepseek.com');
});
test('model dirty comparison is property-order independent but detects every public configuration change',()=>{
 const reordered=Object.fromEntries(Object.entries(connection).reverse()) as unknown as ModelConnection;
 assert.equal(sameConnection(connection,reordered),true);
 assert.equal(sameConnection(connection,{...reordered,temperature:undefined,thinking:undefined}),true);
 assert.equal(sameConnection(connection,undefined),false);
 const changes:Partial<ModelConnection>[]=[{id:'different'},{name:'Different'},{provider:'deepseek'},{protocol:'different' as ModelConnection['protocol']},{baseURL:'https://other.example'},{model:'other-model'},{credentialOrigin:'https://other.example'},{timeoutMs:1},{maxOutputTokens:1},{temperature:0},{thinking:'disabled'}];
 for(const patch of changes)assert.equal(sameConnection(connection,{...connection,...patch}),false,JSON.stringify(patch));
});
