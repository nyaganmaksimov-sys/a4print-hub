import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const source=readFileSync(new URL('../src/pos-shift-fresh-open.js',import.meta.url),'utf8');
function fixture(){
 const routes=new Map();
 const express={application:{post(path,...handlers){routes.set(path,handlers.at(-1))}}};
 vm.runInNewContext(source.replace("import express from 'express';","").replace('export async function','async function'),{express});
 return {routes,app:express.application};
}
test('open delegates without automatic external closure',async()=>{
 const f=fixture();let calls=0;
 f.app.post('/api/v1/pos/shift/open',async()=>{calls++;return 'existing shift'});
 assert.equal(await f.routes.get('/api/v1/pos/shift/open')({},{}),'existing shift');assert.equal(calls,1);
});
test('simultaneous open and close are blocked',async()=>{
 const f=fixture();let release;let closeCalls=0;
 f.app.post('/api/v1/pos/shift/open',()=>new Promise(r=>{release=r}));
 f.app.post('/api/v1/pos/shift/close',async()=>{closeCalls++;return 'closed'});
 const first=f.routes.get('/api/v1/pos/shift/open')({},{});
 const res={status(n){assert.equal(n,409);return this},json(x){return x}};
 assert.equal((await f.routes.get('/api/v1/pos/shift/close')({},res)).error,'SHIFT_MUTATION_IN_PROGRESS');
 assert.equal(closeCalls,0);release('opened');await first;
 assert.equal(await f.routes.get('/api/v1/pos/shift/close')({},res),'closed');
});
test('failed operation releases lock',async()=>{
 const f=fixture();f.app.post('/api/v1/pos/shift/open',async()=>{throw Error('offline')});
 await assert.rejects(f.routes.get('/api/v1/pos/shift/open')({},{}),/offline/);
 f.app.post('/api/v1/pos/shift/close',async()=> 'ok');assert.equal(await f.routes.get('/api/v1/pos/shift/close')({},{}),'ok');
});
