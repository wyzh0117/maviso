import test from 'node:test';
import assert from 'node:assert/strict';
import { describeProcessResult } from './process-result.ts';
test('process diagnostics preserve signal, status, pid and bounded error without environment or arguments', () => {
 assert.deepEqual(describeProcessResult({ status: null, signal: 'SIGKILL', pid: 1234, error: undefined, stdout: '', stderr: '' }), {status:null,signal:'SIGKILL',pid:1234,error:null,stdout:'',stderr:''});
 const input={status:null,signal:'SIGTERM',pid:12,error:Object.assign(new Error('spawn timeout'),{code:'ETIMEDOUT'}),stdout:'a'.repeat(9000),stderr:'b'.repeat(9000),env:{SECRET:'no'}};
 const r=describeProcessResult(input);
 assert.equal(r.error,'spawn timeout');assert.equal(r.stdout.length,8000);assert.equal(r.stderr.length,8000);assert(!JSON.stringify(r).includes('SECRET'));
});
