import test from 'node:test';
import assert from 'node:assert/strict';
import { File } from 'node:buffer';
import {
  extractPersistedConfig,
  fingerprintFile,
  makeBaseId,
  makeFileIdentity,
  makeRecord,
  sanitizeConfig,
  sanitizeRecord,
} from '../../js/storage.js';
import { DEFAULT_STATE, PERSISTED_CONFIG_KEYS } from '../../js/config.js';

function contentFile(name, size = 240000) {
  const buffer = Buffer.alloc(size);
  for (let i = 0; i < size; i += 1) buffer[i] = (i * 31 + 7) & 255;
  return new File([buffer], name, { lastModified: 1700000000000, type: 'video/mp4' });
}

test('file identity uses metadata plus sampled fingerprint, not a full-file hash', async () => {
  const file = contentFile('VR180_SBS.mp4', 2 * 1024 * 1024);
  const slices = [];
  const fake = {
    name: file.name,
    size: file.size,
    lastModified: file.lastModified,
    slice(start, end) {
      slices.push([start, end]);
      return file.slice(start, end);
    },
  };
  const fp = await fingerprintFile(fake);
  const readBytes = slices.reduce((sum, [start, end]) => sum + (end - start), 0);
  assert.match(fp, /^(sha256|fnv):/);
  assert.ok(readBytes <= 48 * 1024, `read ${readBytes} bytes instead of <= 48 KiB`);
  assert.ok(slices.length <= 3);
  assert.ok(slices.every(([start, end]) => end - start <= 16 * 1024));
  const identity = await makeFileIdentity(file);
  assert.equal(identity.baseId, makeBaseId(file));
  assert.ok(identity.id.startsWith(`${identity.baseId}|`));
  assert.equal(identity.name, 'VR180_SBS.mp4');
});

test('same metadata and size but different content produces different local IDs', async () => {
  const first = new File(['AAAA'.repeat(50000)], 'same.mp4', { lastModified: 42 });
  const second = new File(['BBBB'.repeat(50000)], 'same.mp4', { lastModified: 42 });
  const zero = new File(['CCCC'.repeat(50000)], 'same.mp4', { lastModified: 42 });
  assert.equal(first.size, second.size);
  const a = await makeFileIdentity(first);
  const b = await makeFileIdentity(second);
  const a2 = await makeFileIdentity(new File(['AAAA'.repeat(50000)], 'same.mp4', { lastModified: 42 }));
  assert.notEqual(a.id, b.id);
  assert.equal(a.id, a2.id);
  // Touching metadata changes the key while content fingerprint stays stable.
  const touched = await makeFileIdentity(new File(['AAAA'.repeat(50000)], 'same.mp4', { lastModified: 43 }));
  assert.notEqual(a.id, touched.id);
  assert.equal(a.fingerprint, touched.fingerprint);
  assert.notEqual(a.id, zero.size === first.size ? '' : 'unreachable');
});

test('sanitizeConfig bounds values, normalizes angles and disables invalid AB', () => {
  const config = sanitizeConfig({
    ...DEFAULT_STATE,
    projection: 'fisheye',
    layout: 'bt',
    eye: 'right',
    viewMode: 'raw',
    aspectMode: '9:16',
    quality: 'smooth',
    hfov: 999,
    yaw: 540,
    pitch: -200,
    roll: 725,
    lensFov: 12,
    lensCenterX: 5,
    lensCenterY: -2,
    lensRadius: 100,
    offsetX: -9,
    offsetY: 9,
    imageRotation: 725,
    sensitivity: 99,
    playbackRate: 3,
    abA: 10,
    abB: 10,
    abEnabled: true,
    loop: 'yes',
    bogus: 'ignored',
  });
  assert.equal(config.hfov, 130);
  assert.ok(Math.abs(config.yaw - 180) < 1e-12);
  assert.equal(config.pitch, -90);
  assert.ok(Math.abs(config.roll - 5) < 1e-12);
  assert.equal(config.lensFov, 60);
  assert.equal(config.lensCenterX, 1);
  assert.equal(config.lensCenterY, 0);
  assert.equal(config.lensRadius, 1.5);
  assert.equal(config.offsetX, -0.25);
  assert.equal(config.offsetY, 0.25);
  assert.equal(config.sensitivity, 2.5);
  assert.equal(config.playbackRate, 1);
  assert.equal(config.abEnabled, false);
  assert.equal(config.loop, false);
  assert.equal('bogus' in config, false);
  const invalid = sanitizeConfig(null);
  assert.deepEqual(invalid, { ...DEFAULT_STATE });
});

test('persisted config only includes the documented keys', () => {
  const config = { ...DEFAULT_STATE, projection: 'fisheye', extraSecret: 'not-saved' };
  const persisted = extractPersistedConfig(config);
  assert.deepEqual(Object.keys(persisted).sort(), [...PERSISTED_CONFIG_KEYS].sort());
  assert.equal('extraSecret' in persisted, false);
});

test('record stores metadata, progress, config and timestamps but never file bytes/URLs', async () => {
  const file = contentFile('clip.mp4');
  const identity = await makeFileIdentity(file);
  const config = { ...DEFAULT_STATE, yaw: 22, hfov: 101, projection: 'vr360', layout: 'mono' };
  const record = makeRecord(identity, { position: 12.5, duration: 120, config, manual: true, now: 12345 });
  assert.equal(record.id, identity.id);
  assert.equal(record.position, 12.5);
  assert.equal(record.duration, 120);
  assert.equal(record.manual, true);
  assert.equal(record.updatedAt, 12345);
  assert.equal(record.config.yaw, 22);
  assert.equal(record.config.projection, 'vr360');
  assert.equal(record.name, 'clip.mp4');
  assert.equal('url' in record, false);
  assert.equal('blob' in record, false);
  assert.equal('bytes' in record, false);
  assert.ok(JSON.stringify(record).length < 4000);
  assert.ok(JSON.stringify(record).includes('clip.mp4'));
});

test('sanitizeRecord rejects malformed data and sanitizes stored config', () => {
  assert.equal(sanitizeRecord(null), null);
  assert.equal(sanitizeRecord({}), null);
  assert.equal(sanitizeRecord({ id: 3 }), null);
  const record = sanitizeRecord({
    id: 'id', name: 'x.mp4', position: -4, duration: '10', updatedAt: 'nope',
    config: { hfov: 9999, projection: 'vr180', bogus: 1 }, size: '12',
  });
  assert.equal(record.position, 0);
  assert.equal(record.duration, 10);
  assert.equal(record.size, 12);
  assert.equal(record.config.hfov, 130);
  assert.equal(record.updatedAt, 0);
  assert.equal(record.config.bogus, undefined);
});
