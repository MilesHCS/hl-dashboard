import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { TRADERS } from './traders.mjs';

const html=await fs.readFile(new URL('../index.html',import.meta.url),'utf8');
const scripts=[...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script\s*>/gi)].map(([,code])=>code);
const appScripts=scripts.filter(code=>code.includes('const CONFIG ='));
assert.equal(appScripts.length,1,'Expected one dashboard application script');
const app=appScripts[0], start=app.indexOf('  function analysisFreshness'), end=app.indexOf('  const requestedView');
assert.ok(start>=0 && end>start,'Expected analysis helper boundaries');
const compile=new Function('CONFIG','reports','esc','Date',app.slice(start,end)+
  'return {analysisFreshness,whaleOverviewPanel};');
const NOW=Date.parse('2026-12-03T12:00:00Z'), HOUR=3600000;
class FixedDate extends Date { static now() { return NOW; } }
const iso=ms=>new Date(ms).toISOString();
const validMarkets=()=>Object.fromEntries(['BTC','ETH','xyz:GOLD'].map(key=>[key,{ok:true}]));
const entry=(overrides={})=>({
  updatedAt:iso(NOW-HOUR),from:iso(NOW-25*HOUR),
  quantities:[0,0,0],previousQuantities:[0,0,0],marketStatus:validMarkets(),...overrides,
});
const esc=value=>String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const view=value=>compile({traders:[TRADERS[0]]},{[TRADERS[0].user]:value},esc,FixedDate);
function cells(markup) {
  const row=markup.match(/<article\b[^>]*>([\s\S]*?)<\/article>/)?.[1];
  assert.ok(row,'Expected the tracked address row');
  const result=[...row.matchAll(/<strong\b[^>]*>([\s\S]*?)<\/strong>\s*<span\b[^>]*>([\s\S]*?)<\/span>/g)]
    .map(([,position,change])=>({position,change}));
  assert.equal(result.length,3,'Expected separate BTC, ETH and GOLD states');
  return result;
}

test('failed or missing market success keeps zero quantity unknown, independently of other markets',()=>{
  for(const ok of [false,undefined]) {
    const marketStatus=validMarkets(); marketStatus.BTC={ok};
    const result=cells(view(entry({marketStatus})).whaleOverviewPanel());
    assert.deepEqual(result[0],{position:'未知',change:'缺有效市場快照'});
    assert.deepEqual(result.slice(1),[
      {position:'無倉',change:'持平'},{position:'無倉',change:'持平'},
    ]);
  }
});

test('missing prior quantities or comparison time establishes a baseline without inventing an operation',()=>{
  for(const prior of [null,undefined,[null,null,null]]) {
    const result=cells(view(entry({quantities:[0,5,-7],previousQuantities:prior})).whaleOverviewPanel());
    assert.deepEqual(result.map(cell=>cell.change),['建立基準','建立基準','建立基準']);
    assert.deepEqual(result.map(cell=>cell.position),['無倉','多 5','空 7']);
  }
  for(const from of [null,undefined,'invalid-time']) {
    const result=cells(view(entry({quantities:[0,5,-7],from})).whaleOverviewPanel());
    assert.deepEqual(result.map(cell=>cell.change),['建立基準','建立基準','建立基準']);
  }
});

test('a valid flat snapshot and a stale-data warning remain separate states',()=>{
  const recent=entry(), old=entry({updatedAt:iso(NOW-48*HOUR),from:iso(NOW-72*HOUR)});
  for(const value of [recent,old]) {
    assert.deepEqual(cells(view(value).whaleOverviewPanel()),[
      {position:'無倉',change:'持平'},{position:'無倉',change:'持平'},{position:'無倉',change:'持平'},
    ]);
  }
  assert.equal(view(recent).analysisFreshness(recent),'');
  const warning=view(old).analysisFreshness(old);
  assert.match(warning,/歷史快照/);
  assert.match(warning,/不能推論近日沒有調倉/);
  assert.doesNotMatch(warning,/缺有效市場快照/);
  assert.match(view(old).analysisFreshness({...old,updatedAt:'invalid-time'}),/資料時間未知/);
});

test('small nonzero long and short quantities remain visible instead of rounding to zero',()=>{
  const result=cells(view(entry({quantities:[0.0046,-0.0000046,0],previousQuantities:null})).whaleOverviewPanel());
  assert.match(result[0].position,/^多 0\.0046(?:（微量）)?$/);
  assert.match(result[1].position,/^空 0\.0000046(?:（微量）)?$/);
  assert.equal(result[2].position,'無倉');
  assert.deepEqual(result.map(cell=>cell.change),['建立基準','建立基準','建立基準']);
});
