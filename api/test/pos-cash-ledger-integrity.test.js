import test from 'node:test';
import assert from 'node:assert/strict';
import {safeMoySkladUrl,parseMsTime} from '../src/pos-cash-ledger.js';
test('ledger allows only official HTTPS API URLs',()=>{
 assert.equal(safeMoySkladUrl('/entity/retailshift'),'https://api.moysklad.ru/api/remap/1.2/entity/retailshift');
 for(const url of ['https://example.com/api/remap/1.2/entity/retailshift','http://api.moysklad.ru/api/remap/1.2/entity/retailshift','https://api.moysklad.ru.evil.example/api/remap/1.2/entity/retailshift','https://api.moysklad.ru/other','https://user@api.moysklad.ru/api/remap/1.2/entity/retailshift'])assert.throws(()=>safeMoySkladUrl(url));
});
test('explicit timestamp offsets are preserved',()=>{
 assert.equal(parseMsTime('2026-12-09T10:00:00Z'),Date.parse('2026-12-09T10:00:00Z'));
 assert.equal(parseMsTime('2026-12-09T10:00:00+02:00'),Date.parse('2026-12-09T08:00:00Z'));
 assert.equal(parseMsTime('2026-12-09 10:00:00'),Date.parse('2026-12-09T07:00:00Z'));
});
