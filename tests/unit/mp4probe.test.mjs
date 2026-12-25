import test from 'node:test';
import assert from 'node:assert/strict';
import { probeMp4 } from '../../js/mp4probe.js';

function u32(value) {
  const buf = Buffer.alloc(4);
  buf.writeUInt32BE(value >>> 0, 0);
  return buf;
}

function box(type, ...parts) {
  const body = Buffer.concat(parts);
  return Buffer.concat([u32(8 + body.length), Buffer.from(type, 'latin1'), body]);
}

function makeFakeFile(buf, name = 'sample.mp4') {
  return {
    name,
    size: buf.length,
    slice(start, end) {
      const sub = buf.subarray(start, end);
      return {
        async arrayBuffer() {
          return sub.buffer.slice(sub.byteOffset, sub.byteOffset + sub.byteLength);
        },
      };
    },
  };
}

function buildMinimalMp4({ codec = 'avc1', sampleEntryChildren = [], trakChildren = [], timescale = 30000, delta = 1000 } = {}) {
  const ftyp = box('ftyp', Buffer.from('isom\x00\x00\x02\x00isom', 'latin1'));
  const visualHeader = Buffer.alloc(78, 0);
  const sampleEntry = box(codec, visualHeader, ...sampleEntryChildren);
  const stsd = box('stsd', Buffer.alloc(4), u32(1), sampleEntry);
  const mdhd = box('mdhd', Buffer.alloc(12), u32(timescale), u32(delta * 30), Buffer.alloc(4));
  const stts = box('stts', Buffer.alloc(4), u32(1), u32(30), u32(delta));
  const stbl = box('stbl', stsd, stts);
  const minf = box('minf', stbl);
  const mdia = box('mdia', mdhd, minf);
  const trak = box('trak', mdia, ...trakChildren);
  const moov = box('moov', trak);
  const mdat = box('mdat', Buffer.alloc(64, 0xaa));
  return Buffer.concat([ftyp, moov, mdat]);
}

test('probeMp4 parses st3d SBS-LR and sv3d equi VR180 bounds', async () => {
  const st3d = box('st3d', Buffer.from([0, 0, 0, 0, 2])); // mode 2 = SBS LR
  // equi: ver/flags (4) + top(4) + bottom(4) + left(4) + right(4)
  const quarter = 0x40000000;
  const equi = box('equi', Buffer.alloc(4), u32(0), u32(0), u32(quarter), u32(quarter));
  const proj = box('proj', equi);
  const sv3d = box('sv3d', proj);
  const file = makeFakeFile(buildMinimalMp4({ sampleEntryChildren: [st3d, sv3d] }));
  const result = await probeMp4(file);
  assert.equal(result.codec, 'H.264 / AVC');
  assert.equal(result.fps, 30);
  assert.deepEqual(result.spatial, {
    projection: 'vr180',
    layout: 'sbs-lr',
    customStereo: false,
    spherical: true,
    projType: 'equi',
    source: 'st3d / sv3d',
  });
});

test('probeMp4 parses sv3d equi VR360 full bounds and st3d TB', async () => {
  const st3d = box('st3d', Buffer.from([0, 0, 0, 0, 1])); // mode 1 = TB
  const equi = box('equi', Buffer.alloc(4), u32(0), u32(0), u32(0), u32(0));
  const sv3d = box('sv3d', box('proj', equi));
  const file = makeFakeFile(buildMinimalMp4({ codec: 'hvc1', sampleEntryChildren: [st3d, sv3d] }));
  const result = await probeMp4(file);
  assert.equal(result.codec, 'HEVC / H.265');
  assert.equal(result.spatial.projection, 'vr360');
  assert.equal(result.spatial.layout, 'tb');
});

test('probeMp4 parses Google Spatial Media v1 GSpherical UUID XML', async () => {
  const xmp = `<rdf:RDF xmlns:GSpherical="http://ns.google.com/videos/1.0/spherical/">
    <GSpherical:Spherical>true</GSpherical:Spherical>
    <GSpherical:ProjectionType>equirectangular</GSpherical:ProjectionType>
    <GSpherical:StereoMode>top-bottom</GSpherical:StereoMode>
  </rdf:RDF>`;
  const uuid = box('uuid', Buffer.alloc(16, 0xff), Buffer.from(xmp, 'utf8'));
  const file = makeFakeFile(buildMinimalMp4({ trakChildren: [uuid] }));
  const result = await probeMp4(file);
  assert.deepEqual(result.spatial, {
    projection: 'vr360',
    layout: 'tb',
    customStereo: false,
    spherical: true,
    projType: 'equirectangular',
    source: 'GSpherical',
  });
});

test('probeMp4 treats st3d mode 3 as custom stereo and ignores missing crop width', async () => {
  const st3dCustom = box('st3d', Buffer.from([0, 0, 0, 0, 3]));
  const customFile = makeFakeFile(buildMinimalMp4({ sampleEntryChildren: [st3dCustom] }));
  const customRes = await probeMp4(customFile);
  assert.equal(customRes.spatial.layout, null);
  assert.equal(customRes.spatial.customStereo, true);

  const partialXmp = `<rdf:RDF xmlns:GSpherical="http://ns.google.com/videos/1.0/spherical/">
    <GSpherical:Spherical>true</GSpherical:Spherical>
    <GSpherical:ProjectionType>equirectangular</GSpherical:ProjectionType>
    <GSpherical:FullPanoWidthPixels>2048</GSpherical:FullPanoWidthPixels>
  </rdf:RDF>`;
  const partialFile = makeFakeFile(buildMinimalMp4({ trakChildren: [box('uuid', Buffer.alloc(16, 0xff), Buffer.from(partialXmp, 'utf8'))] }));
  const partialRes = await probeMp4(partialFile);
  assert.equal(partialRes.spatial.projection, 'vr360');
});
