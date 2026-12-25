function abortError(message = '视频源已切换') {
  const error = new Error(message);
  error.name = 'AbortError';
  return error;
}

const FRAME_INFO = Object.freeze({ captured: false });
const CAPTURE_INFO = Object.freeze({ captured: true });

/**
 * Local-only HTMLVideoElement wrapper. A File is exposed to the element as
 * a short-lived blob URL; its bytes are never read into JS or sent out.
 */
export class MediaPlayer extends EventTarget {
  constructor(video) {
    super();
    this.video = video;
    this.generation = 0;
    this.objectUrl = null;
    this.file = null;
    this.destroyed = false;
    this.listeners = new AbortController();
    const eventTypes = [
      'loadedmetadata', 'durationchange', 'loadeddata', 'canplay', 'play', 'playing',
      'pause', 'waiting', 'timeupdate', 'seeking', 'seeked', 'ended', 'error',
      'ratechange', 'volumechange', 'stalled', 'emptied', 'abort',
    ];
    for (const type of eventTypes) {
      video.addEventListener(type, (originalEvent) => {
        if (this.destroyed) return;
        this.emit(type, { originalEvent });
      }, { signal: this.listeners.signal });
    }
  }

  emit(type, detail = {}) {
    this.dispatchEvent(new CustomEvent(type, {
      detail: { ...detail, generation: this.generation },
    }));
  }

  get duration() {
    const raw = this.video.duration;
    if (Number.isFinite(raw)) return Math.max(0, raw);
    try {
      const seekable = this.video.seekable;
      if (seekable.length > 0) return Math.max(0, seekable.end(seekable.length - 1));
    } catch {
      // Non-seekable live or still-loading media.
    }
    return 0;
  }

  get seekableEnd() {
    const duration = this.duration;
    if (duration > 0) return duration;
    try {
      const seekable = this.video.seekable;
      return seekable.length > 0 ? seekable.end(seekable.length - 1) : 0;
    } catch {
      return 0;
    }
  }

  get playing() {
    return !this.video.paused && !this.video.ended;
  }

  _releaseObjectUrl() {
    if (this.objectUrl) {
      URL.revokeObjectURL(this.objectUrl);
      this.objectUrl = null;
    }
    this.file = null;
  }

  open(file) {
    if (this.destroyed) throw new Error('播放器已销毁');
    this.generation += 1;
    try { this.video.pause(); } catch { /* not loaded yet */ }
    this._releaseObjectUrl();
    this.video.removeAttribute('src');
    this.video.load();
    this.file = file;
    this.objectUrl = URL.createObjectURL(file);
    this.video.src = this.objectUrl;
    this.video.load();
    this.emit('sourcechange', { file, url: this.objectUrl });
    return this.generation;
  }

  close() {
    this.generation += 1;
    try { this.video.pause(); } catch { /* no source */ }
    this.video.removeAttribute('src');
    this.video.load();
    this._releaseObjectUrl();
    this.emit('close');
  }

  async play() {
    if (this.destroyed || !this.objectUrl) return false;
    const generation = this.generation;
    try {
      await this.video.play();
      return true;
    } catch (error) {
      if (generation !== this.generation) return false;
      const name = error?.name || 'PlayError';
      if (name === 'AbortError') return false;
      if (name === 'NotAllowedError') {
        this.emit('playrejected', { error });
      } else {
        this.emit('playerror', { error });
      }
      return false;
    }
  }

  pause() {
    try { this.video.pause(); } catch { /* no source */ }
  }

  async toggle() {
    if (this.playing) {
      this.pause();
      return false;
    }
    return this.play();
  }

  seek(seconds) {
    const end = this.seekableEnd;
    if (!(end > 0) || !Number.isFinite(seconds)) return false;
    const target = Math.max(0, Math.min(end, seconds));
    try {
      this.video.currentTime = target;
      return true;
    } catch {
      return false;
    }
  }

  seekBy(deltaSeconds) {
    return this.seek((Number(this.video.currentTime) || 0) + deltaSeconds);
  }

  setPlaybackRate(rate) {
    try { this.video.playbackRate = Number(rate) || 1; } catch { /* unsupported rate */ }
  }

  setMuted(muted) {
    this.video.muted = Boolean(muted);
  }

  setLoop(loop) {
    this.video.loop = Boolean(loop);
  }

  waitForMetadata(generation) {
    return this._waitFor(generation, () => this.video.readyState >= 1, ['loadedmetadata']);
  }

  waitForData(generation) {
    return this._waitFor(generation, () => this.video.readyState >= 2, ['loadeddata', 'canplay']);
  }

  _waitFor(generation, condition, successEvents) {
    if (generation !== this.generation) return Promise.reject(abortError());
    if (condition()) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const controller = new AbortController();
      const cleanup = () => controller.abort();
      const finish = (fn, value) => {
        cleanup();
        fn(value);
      };
      for (const type of successEvents) {
        this.addEventListener(type, (event) => {
          if (event.detail.generation !== generation) return;
          if (condition()) finish(resolve);
        }, { signal: controller.signal });
      }
      this.addEventListener('error', (event) => {
        if (event.detail.generation !== generation) return;
        finish(reject, this.video.error || new Error('媒体加载失败'));
      }, { signal: controller.signal });
      this.addEventListener('close', (event) => {
        if (event.detail.generation !== generation) finish(reject, abortError());
      }, { signal: controller.signal });
      this.addEventListener('sourcechange', (event) => {
        if (event.detail.generation !== generation) finish(reject, abortError());
      }, { signal: controller.signal });
    });
  }

  destroy() {
    if (this.destroyed) return;
    this.close();
    this.destroyed = true;
    this.listeners.abort();
  }
}

/**
 * rVFC-first frame delivery:
 * - with requestVideoFrameCallback, frames arrive only when the video presents
 *   a new frame and the callback is rescheduled once;
 * - without it, a rAF fallback uploads only when currentTime changes;
 * - camera-only renders request a rAF without uploading the video texture;
 * - paused seeks / pauses schedule one explicit frame capture.
 */
export class FrameScheduler {
  constructor(video, { onFrame, onRender }) {
    this.video = video;
    this.onFrame = onFrame;
    this.onRender = onRender;
    this.running = false;
    this.playing = false;
    this.hasRVFC = typeof video.requestVideoFrameCallback === 'function';
    this.rvfcId = null;
    this.fallbackId = null;
    this.captureId = null;
    this.renderId = null;
    this.lastFallbackTime = -1;
    this._onVideoFrame = this._onVideoFrame.bind(this);
    this._onFallback = this._onFallback.bind(this);
    this._onCapture = this._onCapture.bind(this);
    this._onRender = this._onRender.bind(this);
  }

  start(playing = false) {
    this.running = true;
    this.playing = Boolean(playing);
    this.lastFallbackTime = -1;
    this.sync();
  }

  setPlaying(playing) {
    const next = Boolean(playing);
    const wasPlaying = this.playing;
    this.playing = next;
    if (!this.running) return;
    if (next) {
      this._cancelPendingCapture();
      this.sync();
    } else {
      this._cancelServerFrameWait();
      this._cancelFallback();
      if (wasPlaying) this.requestCapture();
    }
  }

  sync() {
    if (!this.running) return;
    if (this.playing) {
      if (this.hasRVFC) this._scheduleVideoFrame();
      else this._startFallback();
    } else {
      this._cancelServerFrameWait();
      this._cancelFallback();
    }
  }

  stop() {
    this.running = false;
    this.playing = false;
    this._cancelServerFrameWait();
    this._cancelFallback();
    this._cancelPendingCapture();
    if (this.renderId !== null) {
      cancelAnimationFrame(this.renderId);
      this.renderId = null;
    }
  }

  requestCapture() {
    if (!this.running) return;
    this._cancelPendingCapture();
    this.captureId = requestAnimationFrame(this._onCapture);
  }

  requestRender() {
    if (!this.running || this.renderId !== null) return;
    this.renderId = requestAnimationFrame(this._onRender);
  }

  _scheduleVideoFrame() {
    if (!this.hasRVFC || this.rvfcId !== null || !this.running || !this.playing) return;
    try {
      this.rvfcId = this.video.requestVideoFrameCallback(this._onVideoFrame);
    } catch {
      this.rvfcId = null;
    }
  }

  _onVideoFrame(now, metadata) {
    this.rvfcId = null;
    if (!this.running) return;
    if (this.playing) {
      this.onFrame(now, metadata, FRAME_INFO);
      if (this.running && this.playing) this._scheduleVideoFrame();
    } else {
      this.onFrame(now, metadata, CAPTURE_INFO);
    }
  }

  _startFallback() {
    if (!this.playing || this.fallbackId !== null) return;
    this.fallbackId = requestAnimationFrame(this._onFallback);
  }

  _onFallback(now) {
    this.fallbackId = null;
    if (!this.running || !this.playing) return;
    const currentTime = this.video.currentTime;
    if (currentTime !== this.lastFallbackTime) {
      this.lastFallbackTime = currentTime;
      this.onFrame(now, null, FRAME_INFO);
    }
    if (this.running && this.playing) this.fallbackId = requestAnimationFrame(this._onFallback);
  }

  _onCapture(now) {
    this.captureId = null;
    if (!this.running) return;
    this.onFrame(now, null, CAPTURE_INFO);
  }

  _onRender(now) {
    this.renderId = null;
    if (!this.running) return;
    this.onRender(now);
  }

  _cancelServerFrameWait() {
    if (this.rvfcId !== null && typeof this.video.cancelVideoFrameCallback === 'function') {
      try { this.video.cancelVideoFrameCallback(this.rvfcId); } catch { /* already presented */ }
    }
    this.rvfcId = null;
  }

  _cancelFallback() {
    if (this.fallbackId !== null) {
      cancelAnimationFrame(this.fallbackId);
      this.fallbackId = null;
    }
  }

  _cancelPendingCapture() {
    if (this.captureId !== null) {
      cancelAnimationFrame(this.captureId);
      this.captureId = null;
    }
  }
}
