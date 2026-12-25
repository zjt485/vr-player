import test from 'node:test';
import assert from 'node:assert/strict';
import { dragPosition, probeMp4 } from '../../js/mp4probe.js';
import { MediaPlayer } from '../../js/player.js';
import { sanitizeConfig, extractPersistedConfig } from '../../js/storage.js';

const words = (...values) => {
  const b = Buffer.alloc(values.length * 4);
  values.forEach((x,i)=>b.writeUInt32BE(x >>> 0,i*4));
  return b;
};
const box = (type,...body) => {
  const bytes = Buffer.concat(body);
  return Buffer.concat([words(bytes.length+8), Buffer.from(type), bytes]);
};
function file(sync, rate = 65536) {
  const stsd = box('stsd',words(0,1),box('avc1',Buffer.alloc(78)));
  const stts = box('stts',words(0,2,3,100,5,200));
  const ctts = box('ctts', words(1<<24,2,3,100,5,-20));
  const stss = box('stss',words(0,sync.length,...sync));
  const mdhd = box('mdhd',words(0,0,0,1000,1300));
  const elst = box('elst',words(0,1,1300,100,rate));
  const stbl = box('stbl',stsd,stts,ctts,stss);
  return new Blob([box('moov',box('trak',box('edts',elst),box('mdia',mdhd,box('minf',stbl))))]);
}
test('index follows timing runs, signed composition offsets and edit start',async()=>{
  assert.deepEqual((await probeMp4(file([1,3,5,8]))).syncTimes,[0,0.2,0.38,0.98]);
});
test('invalid sample IDs and unsupported edits disable snapping without losing codec',async()=>{
  for (const sample of [file([0]),file([1,9]),file([1,3,2]),file([1],0)]) {
    const p = await probeMp4(sample);
    assert.equal(p.syncTimes,null);
    assert.equal(p.codecTag,'avc1');
  }
});
test('bounded snap works both directions and preserves endpoints and distant targets',()=>{
  const times=[0,2,3,6,8];
  for (const [target,key] of [[1.9,2],[2.2,2],[2.9,3],[7.6,8]]) {
    assert.ok(Math.abs(dragPosition(target,9,times,0.5)-key)<0.002);
  }
  for (const target of [0,1,4.1,9]) assert.equal(dragPosition(target,9,times,0.5),target);
  assert.equal(dragPosition(1.9,9,null,1),1.9);
});
test('native approximation is opt-in and falls back on exceptions or missing API',()=>{
  const video={currentTime:0,fastSeek(t){this.currentTime=Math.floor(t)}};
  const seek=MediaPlayer.prototype.seek.bind({video,seekableEnd:10});
  seek(2.5); assert.equal(video.currentTime,2.5);
  seek(2.5,{fast:true}); assert.equal(video.currentTime,2);
  video.fastSeek=()=>{throw Error('unsupported')};
  seek(3.5,{fast:true}); assert.equal(video.currentTime,3.5);
  delete video.fastSeek;
  seek(4.5,{fast:true}); assert.equal(video.currentTime,4.5);
});
test('seek preference round trips and legacy records default to auto',()=>{
  for(const seekMode of ['exact','fast','auto']) {
    assert.equal(extractPersistedConfig(sanitizeConfig({seekMode})).seekMode,seekMode);
  }
  assert.equal(sanitizeConfig({seekMode:'unknown'}).seekMode,'auto');
  assert.equal(sanitizeConfig({}).seekMode,'auto');
});
