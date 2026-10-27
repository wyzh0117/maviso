import test from 'node:test';import assert from 'node:assert/strict';import {pathToFileURL} from 'node:url';import path from 'node:path';
test('Mach-O closure distinguishes install IDs from dependencies without blessing unresolved placeholders',async()=>{
 const {parseLoadCommands}=await import(pathToFileURL(path.resolve(import.meta.dirname,'../../runtime/macho-policy.ts')).href);
 const actual=`Load command 2\n          cmd LC_ID_DYLIB\n      cmdsize 128\n         name /@.__________________________________________________OOO/lib/libCoinMP.1.dylib (offset 24)\nLoad command 3\n          cmd LC_LOAD_DYLIB\n      cmdsize 64\n         name @loader_path/libCbc.3.dylib (offset 24)\nLoad command 4\n          cmd LC_RPATH\n      cmdsize 64\n         path @loader_path/../../Resources/firebird (offset 12)\nLoad command 5\n          cmd LC_LOAD_WEAK_DYLIB\n      cmdsize 64\n         name /opt/homebrew/lib/evil.dylib (offset 24)`;
 assert.deepEqual(parseLoadCommands(actual),{ids:['/@.__________________________________________________OOO/lib/libCoinMP.1.dylib'],dependencies:['@loader_path/libCbc.3.dylib','/opt/homebrew/lib/evil.dylib'],rpaths:['@loader_path/../../Resources/firebird']});
 assert.deepEqual(parseLoadCommands(actual.replace('LC_ID_DYLIB','LC_LOAD_DYLIB')).dependencies[0],'/@.__________________________________________________OOO/lib/libCoinMP.1.dylib');
});
test('only exact unsupported upstream Firebird dependency receives an explicit exception',async()=>{
 const {isUnsupportedOptionalDependency}=await import(pathToFileURL(path.resolve(import.meta.dirname,'../../runtime/macho-policy.ts')).href);
 const file='LibreOffice.app/Contents/Frameworks/intl/libfbintl.dylib',dep='@rpath/lib/libfbclient.dylib',hash='ca074e0b13571efb30a31fc531c5f95e997030637325e5d5de92d67aefdf0dfc';
 assert.equal(isUnsupportedOptionalDependency(file,dep,hash),true);
 assert.equal(isUnsupportedOptionalDependency(file,'/opt/homebrew/lib/libfbclient.dylib',hash),false);
 assert.equal(isUnsupportedOptionalDependency('LibreOffice.app/Contents/Frameworks/libswlo.dylib',dep,hash),false);
 assert.equal(isUnsupportedOptionalDependency(file,dep,'0'.repeat(64)),false);
});
