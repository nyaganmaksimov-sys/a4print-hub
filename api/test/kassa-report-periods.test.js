import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
for(const path of ['modules.js','report-source-summary.js']){
 const source=readFileSync(new URL('../../kassa/'+path,import.meta.url),'utf8');
 const code=source.slice(source.indexOf('  function reportMoscowStart('),source.indexOf(path==='modules.js'?'  async function rangeFor(':'  async function range(){'));
 const {reportMoscowStart:start,reportShiftDate:shift}=vm.runInNewContext(code+'\n({reportMoscowStart,reportShiftDate})');
 test(path+' Moscow midnight and year boundary',()=>{
 const now=new Date('2026-12-31T22:15:00Z');
 assert.equal(start('today',now).toISOString(),'2026-12-31T21:00:00.000Z');
 assert.equal(start('year',now).toISOString(),'2026-12-31T21:00:00.000Z');
 assert.equal(start('7d',now).toISOString(),'2026-12-24T22:15:00.000Z');
 });
 test(path+' shift timestamp offset',()=>{
 assert.equal(shift('2026-12-08 10:00:00').toISOString(),'2026-12-08T07:00:00.000Z');
 assert.equal(shift('2026-12-08T10:00:00Z').toISOString(),'2026-12-08T10:00:00.000Z');
 });
}
