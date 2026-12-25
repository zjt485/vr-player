// Run from the repo root after npm ci and npm run test:fixtures.
// Uses only project fixtures. The temporary remux keeps mdat before moov.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { probeMp4 } from './js/mp4probe.js';
import { detectFormat } from './js/detector.js';
import { createStaticServer } from './tests/serve.mjs';
import { launchTestBrowser, createTestPage, fixturePath, openFixture } from './tests/browser/helpers.mjs';

const u32 = n => {const b = Buffer.alloc(4); b.writeUInt32BE(n); return b};
const box = (type,...parts) => {
  const payload = Buffer.concat(parts);
  return Buffer.concat([u32(payload.length + 8), Buffer.from(type), payload]);
};
const uuid = extra => box('uuid',Buffer.from('ffcc8263f8554a938814587a02521fdd','hex'),
  Buffer.from(`<rdf:SphericalVideo xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns:GSpherical="http://ns.google.com/videos/1.0/spherical/">
  <GSpherical:Spherical>true</GSpherical:Spherical><GSpherical:Stitched>true</GSpherical:Stitched>
  <GSpherical:ProjectionType>equirectangular</GSpherical:ProjectionType>
  <GSpherical:StereoMode>mono</GSpherical:StereoMode>${extra}</rdf:SphericalVideo>`));
function metadataOnly(entryChild,trackChild) {
  const entry=box('avc1',Buffer.alloc(78),entryChild);
  const stsd=box('stsd',u32(0),u32(1),entry);
  const mdia=box('mdia',box('minf',box('stbl',stsd)));
  return new Blob([box('ftyp',Buffer.from('isom'),u32(0)),box('moov',box('trak',mdia,trackChild))]);
}
const vr360={projection:'vr360',layout:'mono',spherical:true,projType:'equi',source:'st3d / sv3d'};
test('st3d mode 3 is custom, not evidence of a left/right split',async()=>{
  const file=metadataOnly(box('st3d',u32(0),Buffer.from([3])),Buffer.alloc(0));
  assert.notEqual((await probeMp4(file)).spatial?.layout,'sbs-lr');
});
test('A mesh tag alone cannot confirm a standard equirectangular mapping',()=>{
  const r=detectFormat({name:'VID_1234.mp4',width:1920,height:1440,
    spatial:{layout:'sbs-lr',projection:null,projType:'mshp',spherical:true,source:'st3d / sv3d'}});
  assert.notEqual(r.confidence,'strong');
});
test('Missing crop width must not become 0 degrees and select VR180',async()=>{
  const file=metadataOnly(Buffer.alloc(0),uuid('<GSpherical:FullPanoWidthPixels>1024</GSpherical:FullPanoWidthPixels>'));
  assert.notEqual((await probeMp4(file)).spatial?.projection,'vr180');
});
test('Filename 180 and embedded 360 must not agree with strong confidence',()=>{
  const d=detectFormat({name:'clip_180.mp4',width:1024,height:512,spatial:vr360});
  assert.ok(d.conflict || d.confidence==='uncertain' || d.projection==='vr360');
});

function makeVideo(dir) {
  const dst=path.join(dir,'VID_0006.mp4');
  execFileSync('ffmpeg',['-loglevel','error','-i',fixturePath('vr360-mono.mp4'),'-map','0:v:0','-c','copy',dst]);
  const src=fs.readFileSync(dst);
  const m=src.indexOf('moov')-4, t=src.indexOf('trak',m)-4;
  assert.ok(m>src.indexOf('mdat') && t>m);
  const end=t+src.readUInt32BE(t);
  const tag=uuid('');
  for(const at of [m,t])src.writeUInt32BE(src.readUInt32BE(at)+tag.length,at);
  fs.writeFileSync(dst,Buffer.concat([src.subarray(0,end),tag,src.subarray(end)]));
  return dst;
}
test('Embedded VR360 playback and saved format provenance',{timeout:120000},async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'vrflow-review6-'));
  const server=createStaticServer();
  let browser;
  try {
    const video=makeVideo(dir);
    await new Promise(r=>server.listen(0,'127.0.0.1',r));
    const base='http://127.0.0.1:'+server.address().port+'/vr-player/';
    browser=await launchTestBrowser();
    for(const mode of ['fresh','old auto','old manual','slow'])await t.test(mode,async()=>{
      const {page,context}=await createTestPage(browser,base,{viewport:{width:932,height:430},isMobile:true,hasTouch:true,deviceScaleFactor:3});
      try {
        await page.evaluate(async mode=>{
          const a=window.__vrflowApp;
          if(mode==='slow'){
            const slice=File.prototype.slice;
            window.probes=0;
            File.prototype.slice=function(start,end,...args){
              const part=slice.call(this,start,end,...args);
              if(this.name==='VID_0006.mp4' && start===0 && end===32){
                window.probes++;
                const read=part.arrayBuffer.bind(part);
                part.arrayBuffer=async()=>{await new Promise(r=>setTimeout(r,1600));return read()};
              }
              return part;
            };
          }
          if(mode.startsWith('old')){
            const {makeRecord}=await import('./js/storage.js');
            const {DEFAULT_STATE}=await import('./js/config.js');
            const get=a.store.getRecord.bind(a.store);
            a.store.getRecord=async id=> (await get(id)) || {
              ...makeRecord(a.currentIdentity,{config:{...DEFAULT_STATE,projection:'vr180',layout:'sbs-lr',yaw:15},manual:mode==='old manual'}),
              version:'1.0.5'
            };
          }
        },mode);
        await openFixture(page,video);
        await page.evaluate(()=>window.__vrflowApp.media.pause());
        await page.waitForFunction(()=>window.__vrflowApp.probe?.spatial?.layout==='mono');
        await page.waitForTimeout(300);
        const s=await page.evaluate(()=>{
          const a=window.__vrflowApp;
          return {active:[a.state.projection,a.state.layout],suggested:[a.detection.projection,a.detection.layout],
            yaw:a.state.yaw,reads:window.probes,badge:a.dom.formatBadge.textContent};
        });
        console.log(mode,s);
        assert.deepEqual(s.suggested,['vr360','mono']);
        if(mode==='slow'){
          assert.equal(s.reads,1);
          return; // Refresh the suggestion without forcing a mid-play switch.
        }
        if(mode.startsWith('old')) assert.equal(s.yaw,15);
        assert.deepEqual(s.active,mode==='old manual'?['vr180','sbs-lr']:['vr360','mono']);
      }finally{await context.close()}
    });
  }finally{
    if(browser)await browser.close();
    server.close();
    fs.rmSync(dir,{recursive:true,force:true});
  }
});
