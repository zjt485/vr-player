import {
  APP_VERSION,
  ASPECT_LABELS,
  DB_NAME,
  DB_VERSION,
  DEFAULT_STATE,
  EYE_CALIB_KEYS,
  FISHEYE_MODEL_LABELS,
  FRAMING_LABELS,
  LAYOUT_LABELS,
  PERSISTED_CONFIG_KEYS,
  PLAYBACK_RATES,
  PROJECTION_LABELS,
  QUALITY_LABELS,
  VIEW_MODE_LABELS,
} from './config.js';
import { clamp, maxHfovForViewMode, normalizeYaw } from './camera.js';

const RECORD_STORE = 'records';
const FINGERPRINT_CHUNK = 16 * 1024;

function toHex(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) out += bytes[i].toString(16).padStart(2, '0');
  return out;
}

function fnv1a(bytes) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i += 1) {
    hash ^= bytes[i];
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

/**
 * A small, non-full-file fingerprint. Only the first, middle and last
 * 16 KiB are sampled; the video bytes are never read in full or uploaded.
 */
export async function fingerprintFile(file) {
  const size = Number(file?.size) || 0;
  const ranges = [];
  if (size <= 0) return 'empty';
  const addRange = (start, end) => {
    if (end > start) ranges.push([start, end]);
  };
  addRange(0, Math.min(size, FINGERPRINT_CHUNK));
  if (size > FINGERPRINT_CHUNK * 2) {
    const middle = Math.max(0, Math.floor(size / 2 - FINGERPRINT_CHUNK / 2));
    addRange(middle, Math.min(size, middle + FINGERPRINT_CHUNK));
    addRange(Math.max(0, size - FINGERPRINT_CHUNK), size);
  } else if (size > FINGERPRINT_CHUNK) {
    addRange(size - FINGERPRINT_CHUNK, size);
  }
  const buffers = [];
  let total = 0;
  for (const [start, end] of ranges) {
    const buffer = new Uint8Array(await file.slice(start, end).arrayBuffer());
    buffers.push(buffer);
    total += buffer.byteLength;
  }
  const sample = new Uint8Array(total);
  let offset = 0;
  for (const buffer of buffers) {
    sample.set(buffer, offset);
    offset += buffer.byteLength;
  }
  try {
    if (globalThis.crypto?.subtle?.digest) {
      const digest = await globalThis.crypto.subtle.digest('SHA-256', sample);
      return `sha256:${toHex(new Uint8Array(digest)).slice(0, 32)}`;
    }
  } catch {
    // crypto.subtle can be unavailable in non-secure contexts; FNV is enough
    // to disambiguate the sampled bytes for this local-only key.
  }
  return `fnv:${fnv1a(sample)}`;
}

export function makeBaseId(file) {
  return `${encodeURIComponent(file?.name || 'video')}|${Number(file?.size) || 0}|${Number(file?.lastModified) || 0}`;
}

export async function makeFileIdentity(file) {
  const baseId = makeBaseId(file);
  const fingerprint = await fingerprintFile(file);
  return {
    baseId,
    fingerprint,
    id: `${baseId}|${fingerprint}`,
    name: file?.name || 'video',
    size: Number(file?.size) || 0,
    lastModified: Number(file?.lastModified) || 0,
  };
}

export function sanitizeConfig(candidate) {
  const source = candidate && typeof candidate === 'object' ? candidate : {};
  const config = { ...DEFAULT_STATE };

  if (Object.hasOwn(PROJECTION_LABELS, source.projection)) config.projection = source.projection;
  if (Object.hasOwn(LAYOUT_LABELS, source.layout)) config.layout = source.layout;
  if (source.eye === 'left' || source.eye === 'right') config.eye = source.eye;
  if (Object.hasOwn(VIEW_MODE_LABELS, source.viewMode)) config.viewMode = source.viewMode;
  if (Object.hasOwn(ASPECT_LABELS, source.aspectMode)) config.aspectMode = source.aspectMode;
  if (Object.hasOwn(FRAMING_LABELS, source.framingMode)) config.framingMode = source.framingMode;
  if (Object.hasOwn(QUALITY_LABELS, source.quality)) config.quality = source.quality;
  if (['auto', 'exact', 'fast'].includes(source.seekMode)) config.seekMode = source.seekMode;

  const numeric = (value, fallback, min, max) => {
    const n = Number(value);
    return Number.isFinite(n) ? clamp(n, min, max) : fallback;
  };
  config.paniniD = numeric(source.paniniD, config.paniniD, 0, 2);
  config.paniniSqueeze = numeric(source.paniniSqueeze, config.paniniSqueeze, 0, 1);
  config.hfov = numeric(source.hfov, config.hfov, 40, maxHfovForViewMode(config.viewMode));
  config.yaw = normalizeYaw(numeric(source.yaw, config.yaw, -100000, 100000));
  config.pitch = numeric(source.pitch, config.pitch, -90, 90);
  config.roll = normalizeYaw(numeric(source.roll, config.roll, -100000, 100000));
  if (Object.hasOwn(FISHEYE_MODEL_LABELS, source.lensModel)) config.lensModel = source.lensModel;
  config.lensFov = numeric(source.lensFov, config.lensFov, 60, 220);
  config.lensCenterX = numeric(source.lensCenterX, config.lensCenterX, 0, 1);
  config.lensCenterY = numeric(source.lensCenterY, config.lensCenterY, 0, 1);
  config.lensRadius = numeric(source.lensRadius, config.lensRadius, 0.2, 1.5);
  config.lensCrop = numeric(source.lensCrop, config.lensCrop, 0.2, 1);
  config.offsetX = numeric(source.offsetX, config.offsetX, -0.25, 0.25);
  config.offsetY = numeric(source.offsetY, config.offsetY, -0.25, 0.25);
  config.imageRotation = normalizeYaw(numeric(source.imageRotation, config.imageRotation, -100000, 100000));
  if (source.eyeCalib && typeof source.eyeCalib === 'object') {
    const cleanEye = {};
    for (const side of ['left', 'right']) {
      const slot = source.eyeCalib[side];
      if (!slot || typeof slot !== 'object') continue;
      const entry = {};
      if (Object.hasOwn(FISHEYE_MODEL_LABELS, slot.lensModel)) entry.lensModel = slot.lensModel;
      entry.lensFov = numeric(slot.lensFov, DEFAULT_STATE.lensFov, 60, 220);
      entry.lensCenterX = numeric(slot.lensCenterX, DEFAULT_STATE.lensCenterX, 0, 1);
      entry.lensCenterY = numeric(slot.lensCenterY, DEFAULT_STATE.lensCenterY, 0, 1);
      entry.lensRadius = numeric(slot.lensRadius, DEFAULT_STATE.lensRadius, 0.2, 1.5);
      entry.lensCrop = numeric(slot.lensCrop, DEFAULT_STATE.lensCrop, 0.2, 1);
      entry.offsetX = numeric(slot.offsetX, DEFAULT_STATE.offsetX, -0.25, 0.25);
      entry.offsetY = numeric(slot.offsetY, DEFAULT_STATE.offsetY, -0.25, 0.25);
      entry.imageRotation = normalizeYaw(numeric(slot.imageRotation, DEFAULT_STATE.imageRotation, -100000, 100000));
      cleanEye[side] = entry;
    }
    config.eyeCalib = Object.keys(cleanEye).length ? cleanEye : null;
  } else {
    config.eyeCalib = null;
  }
  config.sensitivity = numeric(source.sensitivity, config.sensitivity, 0.3, 2.5);

  for (const key of ['loop', 'abEnabled', 'vr180Limit', 'viewLocked', 'muted']) {
    if (typeof source[key] === 'boolean') config[key] = source[key];
  }
  config.playbackRate = PLAYBACK_RATES.includes(Number(source.playbackRate))
    ? Number(source.playbackRate) : config.playbackRate;

  config.abA = Number.isFinite(Number(source.abA)) && source.abA !== null
    ? Math.max(0, Number(source.abA)) : null;
  config.abB = Number.isFinite(Number(source.abB)) && source.abB !== null
    ? Math.max(0, Number(source.abB)) : null;
  if (config.abA === null || config.abB === null || config.abB <= config.abA) {
    config.abEnabled = false;
  }
  return config;
}

export function extractPersistedConfig(config) {
  const clean = sanitizeConfig(config);
  const output = {};
  for (const key of PERSISTED_CONFIG_KEYS) output[key] = clean[key];
  return output;
}

export function makeRecord(identity, {
  position = 0,
  duration = 0,
  config,
  manual = false,
  formatSource = null,
  now = Date.now(),
} = {}) {
  const isManual = formatSource === 'manual' ? true : (formatSource === 'auto' ? false : Boolean(manual));
  return {
    id: identity.id,
    baseId: identity.baseId,
    fingerprint: identity.fingerprint,
    name: identity.name,
    size: identity.size,
    lastModified: identity.lastModified,
    position: Number.isFinite(Number(position)) ? Math.max(0, Number(position)) : 0,
    duration: Number.isFinite(Number(duration)) ? Math.max(0, Number(duration)) : 0,
    config: extractPersistedConfig(config),
    manual: isManual,
    formatSource: isManual ? 'manual' : 'auto',
    updatedAt: now,
    version: APP_VERSION,
  };
}

export function sanitizeRecord(candidate) {
  if (!candidate || typeof candidate !== 'object' || typeof candidate.id !== 'string') return null;
  const config = sanitizeConfig(candidate.config);
  const formatSource = candidate.formatSource === 'manual' || candidate.formatSource === 'auto'
    ? candidate.formatSource
    : (candidate.manual ? 'manual' : 'auto');
  return {
    id: candidate.id,
    baseId: typeof candidate.baseId === 'string' ? candidate.baseId : '',
    fingerprint: typeof candidate.fingerprint === 'string' ? candidate.fingerprint : '',
    name: typeof candidate.name === 'string' ? candidate.name : 'video',
    size: Number.isFinite(Number(candidate.size)) ? Number(candidate.size) : 0,
    lastModified: Number.isFinite(Number(candidate.lastModified)) ? Number(candidate.lastModified) : 0,
    position: Number.isFinite(Number(candidate.position)) ? Math.max(0, Number(candidate.position)) : 0,
    duration: Number.isFinite(Number(candidate.duration)) ? Math.max(0, Number(candidate.duration)) : 0,
    config,
    manual: formatSource === 'manual',
    formatSource,
    updatedAt: Number.isFinite(Number(candidate.updatedAt)) ? Number(candidate.updatedAt) : 0,
    version: typeof candidate.version === 'string' ? candidate.version : APP_VERSION,
  };
}

function requestToPromise(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('IndexedDB 请求失败'));
  });
}

function transactionDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('IndexedDB 事务失败'));
    tx.onabort = () => reject(tx.error || new Error('IndexedDB 事务中止'));
  });
}

export class LocalStore {
  constructor(factory = globalThis.indexedDB) {
    this.factory = factory;
    this.db = null;
    this.available = Boolean(factory);
    this.lastError = null;
  }

  async open() {
    if (this.db) return this.db;
    if (!this.factory) {
      this.available = false;
      this.lastError = new Error('IndexedDB 不可用');
      throw this.lastError;
    }
    try {
      this.db = await new Promise((resolve, reject) => {
        const request = this.factory.open(DB_NAME, DB_VERSION);
        request.onupgradeneeded = () => {
          const db = request.result;
          if (!db.objectStoreNames.contains(RECORD_STORE)) {
            const store = db.createObjectStore(RECORD_STORE, { keyPath: 'id' });
            store.createIndex('updatedAt', 'updatedAt', { unique: false });
            store.createIndex('baseId', 'baseId', { unique: false });
          }
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error || new Error('无法打开 IndexedDB'));
        request.onblocked = () => reject(new Error('IndexedDB 被其他页面占用'));
      });
      this.db.onversionchange = () => {
        try { this.db?.close(); } catch { /* already closed */ }
        this.db = null;
      };
      this.available = true;
      this.lastError = null;
      return this.db;
    } catch (error) {
      this.available = false;
      this.lastError = error;
      throw error;
    }
  }

  async getRecord(id) {
    let db;
    try {
      db = await this.open();
      const tx = db.transaction(RECORD_STORE, 'readonly');
      const record = await requestToPromise(tx.objectStore(RECORD_STORE).get(id));
      return sanitizeRecord(record);
    } catch (error) {
      this.lastError = error;
      if (error?.name === 'InvalidStateError' && db && this.db === db) {
        db.close();
        this.db = null;
      }
      // A failed read is not the same as "this file has no record". Callers
      // must be able to keep the old record and the mute-safe startup state.
      throw error;
    }
  }

  async listRecords() {
    try {
      const db = await this.open();
      const tx = db.transaction(RECORD_STORE, 'readonly');
      const records = await requestToPromise(tx.objectStore(RECORD_STORE).getAll());
      return (records || []).map(sanitizeRecord).filter(Boolean);
    } catch (error) {
      this.lastError = error;
      return [];
    }
  }

  async latestRecord() {
    const records = await this.listRecords();
    records.sort((a, b) => b.updatedAt - a.updatedAt);
    return records[0] || null;
  }

  async saveRecord(record) {
    try {
      const clean = sanitizeRecord(record);
      if (!clean) throw new Error('记录格式无效');
      const db = await this.open();
      const tx = db.transaction(RECORD_STORE, 'readwrite');
      tx.objectStore(RECORD_STORE).put(clean);
      await transactionDone(tx);
      return true;
    } catch (error) {
      this.lastError = error;
      return false;
    }
  }

  async deleteRecord(id) {
    try {
      const db = await this.open();
      const tx = db.transaction(RECORD_STORE, 'readwrite');
      tx.objectStore(RECORD_STORE).delete(id);
      await transactionDone(tx);
      return true;
    } catch (error) {
      this.lastError = error;
      return false;
    }
  }

  async clearAll() {
    try {
      const db = await this.open();
      const tx = db.transaction(RECORD_STORE, 'readwrite');
      tx.objectStore(RECORD_STORE).clear();
      await transactionDone(tx);
      return true;
    } catch (error) {
      this.lastError = error;
      return false;
    }
  }
}
