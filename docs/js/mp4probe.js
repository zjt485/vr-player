const VIDEO_CODECS = {
  avc1: 'H.264 / AVC',
  avc3: 'H.264 / AVC',
  hvc1: 'HEVC / H.265',
  hev1: 'HEVC / H.265',
  vp09: 'VP9',
  av01: 'AV1',
  mp4v: 'MPEG-4 Part 2',
};

const CONTAINERS = new Set(['moov', 'trak', 'mdia', 'minf', 'stbl', 'edts', 'dinf', 'mvex']);
const MAX_MOOV_BYTES = 64 * 1024 * 1024;

function ascii(bytes, start = 0, length = 4) {
  let text = '';
  for (let i = 0; i < length; i += 1) text += String.fromCharCode(bytes[start + i] || 0);
  return text;
}

function readU32(view, offset) {
  return view.getUint32(offset, false);
}

function parseBoxHeader(bytes) {
  if (!bytes || bytes.length < 8) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let size = readU32(view, 0);
  const type = ascii(bytes, 4, 4);
  let header = 8;
  if (size === 1) {
    if (bytes.length < 16) return null;
    const large = view.getBigUint64(8, false);
    if (large > BigInt(Number.MAX_SAFE_INTEGER)) return null;
    size = Number(large);
    header = 16;
  } else if (size === 0) {
    size = Infinity;
  }
  if (size !== Infinity && size < header) return null;
  return { size, header, type };
}

function childBoxes(data, start = 0, end = data.byteLength) {
  const boxes = [];
  let offset = start;
  while (offset + 8 <= end && boxes.length < 2048) {
    const view = new DataView(data.buffer, data.byteOffset + offset, Math.min(end - offset, 32));
    let size = view.getUint32(0, false);
    const type = ascii(data, offset + 4, 4);
    let header = 8;
    if (size === 1) {
      if (offset + 16 > end) break;
      const large = view.getBigUint64(8, false);
      if (large > BigInt(Number.MAX_SAFE_INTEGER)) break;
      size = Number(large);
      header = 16;
    } else if (size === 0) {
      size = end - offset;
    }
    if (size < header || offset + size > end) break;
    boxes.push({ type, start: offset, payloadStart: offset + header, payloadEnd: offset + size, size });
    offset += size;
  }
  return boxes;
}

function findFirstDeep(data, start, end, target, depth = 0) {
  if (depth > 8) return null;
  for (const box of childBoxes(data, start, end)) {
    if (box.type === target) return box;
    if (CONTAINERS.has(box.type)) {
      const found = findFirstDeep(data, box.payloadStart, box.payloadEnd, target, depth + 1);
      if (found) return found;
    }
  }
  return null;
}

function parseStsdEntry(data, box) {
  const length = box.payloadEnd - box.payloadStart;
  if (length < 16) return null;
  const entries = childBoxes(data, box.payloadStart + 8, box.payloadEnd);
  for (const entry of entries) {
    if (VIDEO_CODECS[entry.type]) return entry;
  }
  const fallback = ascii(data, box.payloadStart + 12, 4);
  return VIDEO_CODECS[fallback]
    ? { type: fallback, payloadStart: box.payloadStart + 16, payloadEnd: box.payloadEnd }
    : null;
}

function parseSt3dLayout(data, box) {
  if (box.payloadEnd - box.payloadStart < 5) return null;
  const mode = data[box.payloadStart + 4];
  if (mode === 0) return { layout: 'mono', customStereo: false };
  if (mode === 1) return { layout: 'tb', customStereo: false };
  if (mode === 2) return { layout: 'sbs-lr', customStereo: false };
  // Mode 3 in Spherical Video V2 RFC is stereo_custom (not standard left/right).
  if (mode === 3) return { layout: null, customStereo: true };
  return null;
}

function parseSv3dProjection(data, box) {
  const result = { spherical: true, projection: null, projType: null };
  for (const child of childBoxes(data, box.payloadStart, box.payloadEnd)) {
    if (child.type !== 'proj') continue;
    for (const projChild of childBoxes(data, child.payloadStart, child.payloadEnd)) {
      if (projChild.type === 'equi' && projChild.payloadEnd - projChild.payloadStart >= 20) {
        const view = new DataView(
          data.buffer, data.byteOffset + projChild.payloadStart, projChild.payloadEnd - projChild.payloadStart,
        );
        const left = view.getUint32(12, false) / 0x100000000;
        const right = view.getUint32(16, false) / 0x100000000;
        const coverage = 1 - left - right;
        result.projType = 'equi';
        result.projection = Number.isFinite(coverage) && coverage > 0 && coverage <= 0.6 ? 'vr180' : 'vr360';
        return result;
      }
      if (projChild.type === 'ytmp' || projChild.type === 'mshp' || projChild.type === 'cbmp') {
        result.projType = projChild.type;
      }
    }
  }
  return result;
}

function parseGsphericalXml(text) {
  if (!text || !/GSpherical:Spherical>\s*true\s*</i.test(text)) return null;
  const tagValue = (tag) => {
    const match = text.match(new RegExp(`<GSpherical:${tag}[^>]*>\\s*([^<]+?)\\s*</GSpherical:${tag}>`, 'i'));
    return match ? match[1].trim() : null;
  };
  let projection = null;
  const projType = (tagValue('ProjectionType') || '').toLowerCase();
  if (!projType || projType === 'equirectangular') {
    const rawCroppedW = tagValue('CroppedAreaImageWidthPixels');
    const rawFullW = tagValue('FullPanoWidthPixels');
    const croppedW = rawCroppedW !== null ? Number(rawCroppedW) : NaN;
    const fullW = rawFullW !== null ? Number(rawFullW) : NaN;
    if (Number.isFinite(croppedW) && Number.isFinite(fullW)
      && croppedW > 0 && fullW > 0 && croppedW <= fullW && croppedW / fullW <= 0.6) {
      projection = 'vr180';
    } else {
      projection = 'vr360';
    }
  }
  let layout = null;
  const stereo = (tagValue('StereoMode') || '').toLowerCase();
  if (stereo === 'left-right') layout = 'sbs-lr';
  else if (stereo === 'top-bottom') layout = 'tb';
  else if (stereo === 'mono') layout = 'mono';
  return { projection, layout, spherical: true, projType: projType || 'equirectangular', source: 'GSpherical' };
}

function parseTrackSpatial(data, track, stsdEntry) {
  let layout = null;
  let customStereo = false;
  let projection = null;
  let spherical = false;
  let projType = null;
  const sources = [];

  // VisualSampleEntry fixed fields are 78 bytes after the 8-byte box header.
  if (stsdEntry && stsdEntry.payloadStart + 78 < stsdEntry.payloadEnd) {
    for (const child of childBoxes(data, stsdEntry.payloadStart + 78, stsdEntry.payloadEnd)) {
      if (child.type === 'st3d') {
        const parsed = parseSt3dLayout(data, child);
        if (parsed) {
          if (parsed.layout) layout = parsed.layout;
          if (parsed.customStereo) customStereo = true;
          sources.push('st3d');
        }
      } else if (child.type === 'sv3d') {
        const sv3d = parseSv3dProjection(data, child);
        spherical = true;
        if (sv3d.projection) projection = sv3d.projection;
        if (sv3d.projType) projType = sv3d.projType;
        sources.push('sv3d');
      }
    }
  }

  // Google Spatial Media v1 XMP lives in a uuid box directly inside trak.
  if (!projection || !layout) {
    const decoder = typeof TextDecoder === 'function' ? new TextDecoder('utf-8') : null;
    for (const child of childBoxes(data, track.payloadStart, track.payloadEnd)) {
      if (child.type !== 'uuid' || child.payloadEnd - child.payloadStart <= 24) continue;
      const bytes = data.subarray(child.payloadStart + 16, Math.min(child.payloadEnd, child.payloadStart + 16 + 16384));
      const text = decoder ? decoder.decode(bytes) : ascii(bytes, 0, bytes.length);
      if (!text.includes('GSpherical')) continue;
      const xmp = parseGsphericalXml(text);
      if (xmp) {
        spherical = true;
        if (!projection && xmp.projection) projection = xmp.projection;
        if (!layout && xmp.layout) layout = xmp.layout;
        if (!projType && xmp.projType) projType = xmp.projType;
        sources.push('GSpherical');
        break;
      }
    }
  }

  if (!spherical && !layout && !customStereo) return null;
  return {
    projection,
    layout,
    customStereo,
    spherical,
    projType,
    source: [...new Set(sources)].join(' / ') || 'MP4',
  };
}

function parseMdhdTimescale(data, box) {
  const length = box.payloadEnd - box.payloadStart;
  if (length < 20) return null;
  const view = new DataView(data.buffer, data.byteOffset + box.payloadStart, length);
  const version = view.getUint8(0);
  const offset = version === 1 ? 20 : 12;
  if (offset + 4 > length) return null;
  return view.getUint32(offset, false);
}

function parseSttsFps(data, box, timescale) {
  if (!timescale) return null;
  const length = box.payloadEnd - box.payloadStart;
  if (length < 16) return null;
  const view = new DataView(data.buffer, data.byteOffset + box.payloadStart, length);
  const entryCount = view.getUint32(4, false);
  let sampleCount = 0;
  let totalDelta = 0;
  const maxEntries = Math.min(entryCount, 2048);
  for (let i = 0; i < maxEntries; i += 1) {
    const offset = 8 + i * 8;
    if (offset + 8 > length) break;
    const count = view.getUint32(offset, false);
    const delta = view.getUint32(offset + 4, false);
    sampleCount += count;
    totalDelta += count * delta;
  }
  if (sampleCount <= 0 || totalDelta <= 0) return null;
  const fps = timescale / (totalDelta / sampleCount);
  return Number.isFinite(fps) && fps > 0 && fps < 241 ? fps : null;
}

/**
 * Sparse MP4 metadata probe. It only reads the top-level box headers and the
 * moov box (never mdat), so even a multi-gigabyte video needs no full read.
 */
export async function probeMp4(file) {
  if (!file || typeof file.slice !== 'function' || !(file.size > 0)) {
    return { container: null, codec: null, fps: null, spatial: null, reason: '不可用' };
  }
  let pos = 0;
  let moov = null;
  let container = null;
  for (let guard = 0; guard < 1024 && pos + 8 <= file.size; guard += 1) {
    const head = new Uint8Array(await file.slice(pos, Math.min(file.size, pos + 32)).arrayBuffer());
    const box = parseBoxHeader(head);
    if (!box) break;
    if (guard === 0 && box.type === 'ftyp') container = 'MP4';
    if (box.type === 'moov') {
      if (!Number.isFinite(box.size) || box.size > MAX_MOOV_BYTES) break;
      moov = new Uint8Array(await file.slice(pos + box.header, pos + box.size).arrayBuffer());
      break;
    }
    if (!Number.isFinite(box.size)) break;
    const next = pos + box.size;
    if (next <= pos) break;
    pos = next;
  }
  if (!moov) {
    return {
      container,
      codec: null,
      fps: null,
      spatial: null,
      reason: container ? '未找到可解析的 moov' : '不可用（仅探测 MP4）',
    };
  }
  for (const track of childBoxes(moov, 0, moov.byteLength).filter((box) => box.type === 'trak')) {
    const stsd = findFirstDeep(moov, track.payloadStart, track.payloadEnd, 'stsd');
    if (!stsd) continue;
    const stsdEntry = parseStsdEntry(moov, stsd);
    const entry = stsdEntry?.type;
    if (!entry || !VIDEO_CODECS[entry]) continue;
    const mdhd = findFirstDeep(moov, track.payloadStart, track.payloadEnd, 'mdhd');
    const stts = findFirstDeep(moov, track.payloadStart, track.payloadEnd, 'stts');
    const timescale = mdhd ? parseMdhdTimescale(moov, mdhd) : null;
    const spatial = parseTrackSpatial(moov, track, stsdEntry);
    return {
      container: container || 'MP4',
      codec: VIDEO_CODECS[entry],
      codecTag: entry,
      fps: stts ? parseSttsFps(moov, stts, timescale) : null,
      spatial,
      syncTimes: syncTimes(moov, track, timescale, stts),
      reason: null,
    };
  }
  return { container: container || 'MP4', codec: null, fps: null, spatial: null, reason: '未找到可识别的视频轨' };
}

// Build a sparse presentation-time index. Walk compressed timing runs, never
// allocate a per-frame table. Unknown edit rates or incomplete tables opt out.
function syncTimes(data, track, timescale, timing) {
  if (!timing || !timescale) return null;
  const find = type => findFirstDeep(data, track.payloadStart, track.payloadEnd, type);
  const read = box => new DataView(data.buffer, data.byteOffset + box.payloadStart,
    box.payloadEnd - box.payloadStart);
  const sync = find('stss');
  if (!sync) return null;
  const keys = read(sync);
  if (keys.byteLength < 8 || keys.getUint8(0) !== 0) return null;
  const count = keys.getUint32(4);
  if (!count || count > 100000 || keys.byteLength < 8 + count * 4) return null;
  let offset = 0;
  const edit = find('elst');
  if (edit) {
    const e = read(edit);
    if (e.byteLength < 20 || e.getUint8(0) !== 0 || e.getUint32(4) !== 1
      || e.getUint32(16) !== 65536) return null;
    offset = e.getInt32(12);
    if (offset < 0) return null;
  }
  function runs(box, composition) {
    const v = read(box);
    if (v.byteLength < 8 || v.getUint8(0) > (composition ? 1 : 0)) return null;
    const n = v.getUint32(4);
    if (n > 500000 || v.byteLength < 8 + n * 8) return null;
    let row = 0, end = 0, base = 0, value = 0;
    return sample => {
      while (end <= sample) {
        if (row >= n) return NaN;
        const pos = 8 + 8 * row++;
        const len = v.getUint32(pos);
        if (!len) return NaN;
        value = v.getUint8(0) ? v.getInt32(pos + 4) : v.getUint32(pos + 4);
        if (!composition && !value) return NaN;
        end += len;
        base += len * value;
      }
      return composition ? value : base - (end - sample) * value;
    };
  }
  const dts = runs(timing, false);
  const ctts = find('ctts');
  const shift = ctts ? runs(ctts, true) : () => 0;
  if (!dts || !shift) return null;
  const result = [];
  let last = -1;
  for (let i = 0; i < count; i++) {
    const sample = keys.getUint32(8 + i * 4) - 1;
    if (sample <= last) return null;
    last = sample;
    const pts = dts(sample) + shift(sample) - offset;
    if (!Number.isSafeInteger(pts)) return null;
    if (pts < 0) continue;
    const seconds = pts / timescale;
    if (result.length && seconds <= result[result.length - 1]) return null;
    result.push(seconds);
  }
  return result.length ? result : null;
}

export function dragPosition(target, duration, times, tolerance) {
  if (!times?.length || tolerance <= 0 || target <= 0 || target >= duration) return target;
  let lo = 0, hi = times.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (times[mid] < target) lo = mid + 1;
    else hi = mid;
  }
  const prev = times[lo - 1] ?? -Infinity;
  const next = times[lo] ?? Infinity;
  const key = target - prev <= next - target ? prev : next;
  if (key >= duration || Math.abs(key - target) > tolerance) return target;
  // A tiny positive bias prevents truncation into the previous GOP.
  return Math.min(key + 0.001, target + tolerance, duration);
}
