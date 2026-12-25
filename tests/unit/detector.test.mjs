import test from 'node:test';
import assert from 'node:assert/strict';
import { confidenceLabel, detectFormat } from '../../js/detector.js';

test('VR180 SBS LR 8K name and 2:1 metadata is strongly recommended', () => {
  const result = detectFormat({ name: 'VR180_SBS_LR_8K.mp4', width: 7680, height: 3840 });
  assert.equal(result.projection, 'vr180');
  assert.equal(result.layout, 'sbs-lr');
  assert.equal(result.confidence, 'strong');
  assert.match(result.reasons.join(' '), /8K.*不单独决定投影/);
  assert.match(result.reasons.join(' '), /VR180/);
});

test('2:1 with only 8K is explicitly uncertain and suggests alternative', () => {
  const result = detectFormat({ name: 'holiday_8K.mp4', width: 7680, height: 3840 });
  assert.equal(result.projection, 'vr180');
  assert.equal(result.layout, 'sbs-lr');
  assert.equal(result.confidence, 'uncertain');
  assert.match(result.reasons.join(' '), /可能是 VR180 SBS，也可能是 VR360 单目/);
  assert.ok(result.alternatives.some((item) => item.includes('VR360')));
});

test('VR360 Mono and SBS LR/RL metadata are recognized', () => {
  const mono = detectFormat({ name: 'VR360_Mono_8K.mp4', width: 7680, height: 3840 });
  assert.deepEqual([mono.projection, mono.layout, mono.confidence], ['vr360', 'mono', 'strong']);
  const lr = detectFormat({ name: 'VR360_SBS_LR_8K.mp4', width: 7680, height: 1920 });
  assert.deepEqual([lr.projection, lr.layout, lr.confidence], ['vr360', 'sbs-lr', 'strong']);
  const rl = detectFormat({ name: 'VR360_SBS_RL_8K.mp4', width: 7680, height: 1920 });
  assert.deepEqual([rl.projection, rl.layout, rl.confidence], ['vr360', 'sbs-rl', 'strong']);
});

test('TB / OU / BT are distinct vertical layouts', () => {
  const tb = detectFormat({ name: 'VR180_TB_8K.mp4', width: 3840, height: 7680 });
  assert.deepEqual([tb.projection, tb.layout, tb.confidence], ['vr180', 'tb', 'strong']);
  const ou = detectFormat({ name: 'VR180_OU.mp4', width: 3840, height: 7680 });
  assert.equal(ou.layout, 'tb');
  const bt = detectFormat({ name: 'VR180_BT.mp4', width: 3840, height: 7680 });
  assert.equal(bt.layout, 'bt');
});

test('FISHEYE, MKX lens metadata, and 180 fisheye naming do not conflict', () => {
  const fisheye = detectFormat({ name: 'FISHEYE_180_MONO.MP4', width: 512, height: 512 });
  assert.deepEqual([fisheye.projection, fisheye.layout, fisheye.confidence], ['fisheye', 'mono', 'strong']);
  const mkx = detectFormat({ name: 'insta360_MKX200.mp4', width: 5760, height: 2880 });
  assert.equal(mkx.projection, 'fisheye');
  assert.equal(mkx.layout, 'sbs-lr');
  assert.equal(mkx.confidence, 'likely');
});

test('standalone 180 / 360 and Chinese tokens are weaker but useful', () => {
  const v180 = detectFormat({ name: 'clip_180.mp4', width: 1024, height: 1024 });
  assert.equal(v180.projection, 'vr180');
  assert.equal(v180.layout, 'mono');
  assert.equal(v180.confidence, 'likely');
  const v360 = detectFormat({ name: 'clip_360.mp4', width: 2048, height: 1024 });
  assert.equal(v360.projection, 'vr360');
  assert.equal(v360.layout, 'mono');
  assert.equal(v360.confidence, 'likely');
  const chinese = detectFormat({ name: '我的视频_左右_180度.mp4', width: 2048, height: 1024 });
  assert.deepEqual([chinese.projection, chinese.layout, chinese.confidence], ['vr180', 'sbs-lr', 'strong']);
});

test('ordinary aspect ratios fall back to flat, uncertain 1:1/4:1 remain editable', () => {
  const flat = detectFormat({ name: 'clip.mp4', width: 1280, height: 720 });
  assert.deepEqual([flat.projection, flat.layout, flat.confidence], ['flat', 'mono', 'likely']);
  const square = detectFormat({ name: 'clip_1x1.mp4', width: 1000, height: 1000 });
  assert.equal(square.confidence, 'uncertain');
  assert.equal(square.projection, 'vr180');
  assert.ok(square.alternatives.length >= 1);
  const wide = detectFormat({ name: 'clip_4x1.mp4', width: 4000, height: 1000 });
  assert.deepEqual([wide.projection, wide.layout, wide.confidence], ['vr360', 'sbs-lr', 'uncertain']);
  const tall = detectFormat({ name: 'clip_1x2.mp4', width: 1000, height: 2000 });
  assert.deepEqual([tall.projection, tall.layout, tall.confidence], ['vr180', 'tb', 'uncertain']);
});

test('contradictory filename tokens and inconsistent metadata are marked uncertain', () => {
  const mismatch = detectFormat({ name: 'VR360_SBS_LR.mp4', width: 7680, height: 3840 });
  assert.equal(mismatch.confidence, 'uncertain');
  assert.match(mismatch.reasons.join(' '), /不一致/);
  const conflict = detectFormat({ name: 'VR180_SBS_TB.mp4', width: 1920, height: 1080 });
  assert.equal(conflict.conflict, true);
  assert.equal(conflict.confidence, 'uncertain');
  const projConflict = detectFormat({ name: 'VR180_VR360_SBS.mp4', width: 2048, height: 1024 });
  assert.equal(projConflict.conflict, true);
  assert.equal(confidenceLabel(projConflict.confidence), '不确定 · 可手动覆盖');
});

test('single SBS or RL token resolves without treating SBS as a conflicting LR', () => {
  const sbsRl = detectFormat({ name: 'SBS_RL.mp4', width: 1920, height: 1080 });
  assert.equal(sbsRl.layout, 'sbs-rl');
  assert.equal(sbsRl.conflict, false);
  const vrRl = detectFormat({ name: 'VR360_RL.mp4', width: 7680, height: 1920 });
  assert.equal(vrRl.layout, 'sbs-rl');
  assert.equal(vrRl.conflict, false);
});

test('very large numbers and extension-only names do not throw', () => {
  const result = detectFormat({ name: '8K.mp4', width: 3840, height: 2160 });
  assert.equal(result.projection, 'flat');
  assert.equal(result.layout, 'mono');
  const noMeta = detectFormat({ name: 'clip.mp4' });
  assert.equal(noMeta.confidence, 'uncertain');
  const none = detectFormat({ name: '', width: 0, height: 0 });
  assert.ok(['vr180', 'vr360', 'flat', 'fisheye'].includes(none.projection));
});

test('single-eye naming tokens resolve to mono instead of slicing in half as SBS', () => {
  const leftOnly = detectFormat({ name: 'video_180_lefteyeonly.mp4', width: 960, height: 1440 });
  assert.equal(leftOnly.projection, 'vr180');
  assert.equal(leftOnly.layout, 'mono');
  const cnSingle = detectFormat({ name: '测试_180_单眼.mp4', width: 1024, height: 1024 });
  assert.deepEqual([cnSingle.projection, cnSingle.layout, cnSingle.confidence], ['vr180', 'mono', 'strong']);
});

test('embedded MP4 spatial metadata resolves ambiguous 2:1 and treats mesh tags cautiously', () => {
  const generic360 = detectFormat({
    name: 'VID_20260101.mp4',
    width: 2048,
    height: 1024,
    spatial: { projection: 'vr360', layout: 'mono', spherical: true, projType: 'equi', source: 'st3d / sv3d' },
  });
  assert.deepEqual([generic360.projection, generic360.layout, generic360.confidence], ['vr360', 'mono', 'strong']);

  const mesh180 = detectFormat({
    name: 'video_180.mp4',
    width: 1920,
    height: 1440,
    spatial: { projection: null, layout: 'sbs-lr', spherical: true, projType: 'ytmp', source: 'st3d / sv3d' },
  });
  assert.equal(mesh180.projection, 'vr180');
  assert.equal(mesh180.layout, 'sbs-lr');
  assert.equal(mesh180.confidence, 'uncertain');
  assert.equal(mesh180.unsupportedMesh, true);
});
