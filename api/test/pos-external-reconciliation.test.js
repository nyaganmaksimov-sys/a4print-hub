import test from 'node:test';
import assert from 'node:assert/strict';
import {compareDocument,inspectDocument} from '../src/pos-external-reconciliation.js';
test('cash sale matches in minor units',()=>assert.equal(compareDocument({total:12.34,payment_method:'Наличные'},{sum:1234,cashSum:1234,noCashSum:0,qrSum:0},'sale').status,'MATCH'));
test('payment mismatch is not a match',()=>assert.equal(compareDocument({total:100,payment_method:'СБП'},{sum:10000,cashSum:10000,noCashSum:0,qrSum:0},'sale').status,'MISMATCH'));
test('cash amount mismatch',()=>assert.equal(compareDocument({amount:200},{sum:10000},'cash').status,'MISMATCH'));
test('missing amount is unverified',()=>assert.equal(compareDocument({amount:0},{sum:null},'cash').status,'UNVERIFIED'));
test('unknown payment not assumed correct',()=>assert.equal(compareDocument({total:100,payment_method:'unknown'},{sum:10000},'sale').status,'UNVERIFIED'));
test('external inspection only reads and preserves unavailable status',async()=>{const result=await inspectDocument({token:'mock',local:{amount:100},kind:'cash',id:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',entity:'retaildrawercashin',fetcher:async(url,options)=>{assert.equal(options.method,'GET');return {status:429,ok:false}}});assert.equal(result.status,'UNAVAILABLE')});
