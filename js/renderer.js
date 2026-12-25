const BACKGROUND = [5 / 255, 8 / 255, 14 / 255, 1];
// The first upload is verified synchronously. Later uploads are sampled at a
// low fixed rate: synchronous gl.getError() on every frame is avoided on
// mobile, while a persistent error still stops playback quickly.
const GL_ERROR_CHECK_INTERVAL_MS = 500;

const VERTEX_URL = new URL('./shaders/vertex.glsl', import.meta.url);
const FRAGMENT_URL = new URL('./shaders/fragment.glsl', import.meta.url);

function compileShader(gl, type, source) {
  const shader = gl.createShader(type);
  if (!shader) throw new Error('无法创建 WebGL 着色器');
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader) || '着色器编译失败';
    gl.deleteShader(shader);
    throw new Error(log);
  }
  return shader;
}

function linkProgram(gl, vertexSource, fragmentSource) {
  const vertex = compileShader(gl, gl.VERTEX_SHADER, vertexSource);
  const fragment = compileShader(gl, gl.FRAGMENT_SHADER, fragmentSource);
  const program = gl.createProgram();
  if (!program) {
    gl.deleteShader(vertex);
    gl.deleteShader(fragment);
    throw new Error('无法创建 WebGL 程序');
  }
  gl.attachShader(program, vertex);
  gl.attachShader(program, fragment);
  gl.linkProgram(program);
  gl.deleteShader(vertex);
  gl.deleteShader(fragment);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(program) || '着色器链接失败';
    gl.deleteProgram(program);
    throw new Error(log);
  }
  return program;
}

function webglFailure(message, code) {
  const error = new Error(message);
  error.name = 'WebGLResourceError';
  error.webglCode = code;
  return error;
}

export class Renderer {
  constructor(canvas, { onContextLost, onContextRestored, onFatal } = {}) {
    this.canvas = canvas;
    this.onContextLost = onContextLost;
    this.onContextRestored = onContextRestored;
    this.onFatal = onFatal;
    this.gl = null;
    this.ready = false;
    this.contextLost = false;
    this.shaderSources = null;
    this.program = null;
    this.vao = null;
    this.vbo = null;
    this.texture = null;
    this.uniforms = null;
    this.sourceWidth = 0;
    this.sourceHeight = 0;
    this.sourceWithinLimit = false;
    this.firstUploadChecked = false;
    this.lastErrorCheckAt = -Infinity;
    this.lastError = null;
    this.metrics = {
      texImage2DCalls: 0,
      texSubImage2DCalls: 0,
      texturesCreated: 0,
      texturesDeleted: 0,
      liveTextures: 0,
      uploadBytes: 0,
      frameUploads: 0,
      framesRendered: 0,
      totalUploadMs: 0,
      totalRenderMs: 0,
      lastUploadMs: 0,
      lastRenderMs: 0,
      uploadMsEma: 0,
      renderMsEma: 0,
    };
    // Reused by uploadVideo so the per-frame path does not allocate result objects.
    this.uploadResult = {
      uploaded: false, reason: 'idle', ms: 0, width: 0, height: 0, error: null,
      outOfMemory: false,
    };
    this.contextOptions = {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      premultipliedAlpha: false,
      preserveDrawingBuffer: false,
      powerPreference: 'high-performance',
    };
    this._onLost = (event) => {
      event.preventDefault();
      this.contextLost = true;
      this.ready = false;
      this.texture = null;
      this.program = null;
      this.vao = null;
      this.vbo = null;
      this.uniforms = null;
      this.metrics.liveTextures = 0;
      this.sourceWidth = 0;
      this.sourceHeight = 0;
      this.onContextLost?.();
    };
    this._onRestored = () => {
      this.contextLost = false;
      this.initGL(true)
        .then(() => this.onContextRestored?.())
        .catch((error) => {
          this.lastError = error;
          this.onFatal?.(error);
        });
    };
    canvas.addEventListener('webglcontextlost', this._onLost);
    canvas.addEventListener('webglcontextrestored', this._onRestored);
    this.readyPromise = this.initGL(false);
  }

  async fetchShaderSources() {
    if (this.shaderSources) return this.shaderSources;
    const [vertexResponse, fragmentResponse] = await Promise.all([
      fetch(VERTEX_URL),
      fetch(FRAGMENT_URL),
    ]);
    if (!vertexResponse.ok || !fragmentResponse.ok) {
      throw new Error('无法加载 WebGL 着色器资源');
    }
    this.shaderSources = {
      vertex: await vertexResponse.text(),
      fragment: await fragmentResponse.text(),
    };
    return this.shaderSources;
  }

  async initGL(restored) {
    if (this.gl && !restored) {
      // Keep the existing context on duplicate init calls.
    } else {
      const gl = this.canvas.getContext('webgl2', this.contextOptions);
      if (!gl) throw new Error('当前浏览器或设备不支持 WebGL2');
      this.gl = gl;
    }
    const gl = this.gl;
    if (gl.isContextLost()) throw new Error('WebGL 上下文不可用');
    await this.fetchShaderSources();
    if (gl.isContextLost()) throw new Error('WebGL 上下文在初始化时丢失');

    const oldProgram = this.program;
    const oldVao = this.vao;
    const oldVbo = this.vbo;
    if (oldProgram) gl.deleteProgram(oldProgram);
    if (oldVao) gl.deleteVertexArray(oldVao);
    if (oldVbo) gl.deleteBuffer(oldVbo);

    const program = linkProgram(gl, this.shaderSources.vertex, this.shaderSources.fragment);
    const vao = gl.createVertexArray();
    const vbo = gl.createBuffer();
    if (!vao || !vbo) throw new Error('无法创建全屏三角形缓冲区');
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.disable(gl.CULL_FACE);
    gl.clearColor(BACKGROUND[0], BACKGROUND[1], BACKGROUND[2], BACKGROUND[3]);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);

    this.program = program;
    this.vao = vao;
    this.vbo = vbo;
    this.uniforms = {
      uTexture: gl.getUniformLocation(program, 'uTexture'),
      uTextureSize: gl.getUniformLocation(program, 'uTextureSize'),
      uAspect: gl.getUniformLocation(program, 'uAspect'),
      uHfov: gl.getUniformLocation(program, 'uHfov'),
      uAngles: gl.getUniformLocation(program, 'uAngles'),
      uProjection: gl.getUniformLocation(program, 'uProjection'),
      uLayout: gl.getUniformLocation(program, 'uLayout'),
      uEye: gl.getUniformLocation(program, 'uEye'),
      uViewMode: gl.getUniformLocation(program, 'uViewMode'),
      uViewParams: gl.getUniformLocation(program, 'uViewParams'),
      uLens: gl.getUniformLocation(program, 'uLens'),
      uLensExtra: gl.getUniformLocation(program, 'uLensExtra'),
      uCalibration: gl.getUniformLocation(program, 'uCalibration'),
    };
    this.texture = null;
    this.sourceWidth = 0;
    this.sourceHeight = 0;
    this.sourceWithinLimit = false;
    this.firstUploadChecked = false;
    this.lastErrorCheckAt = -Infinity;
    this.metrics.liveTextures = 0;
    this.contextLost = false;
    this.ready = true;
    return true;
  }

  get maxTextureSize() {
    if (!this.gl || this.gl.isContextLost()) return 0;
    return this.gl.getParameter(this.gl.MAX_TEXTURE_SIZE) || 0;
  }

  get glVersion() {
    if (!this.gl || this.gl.isContextLost()) return '不可用';
    return this.gl.getParameter(this.gl.VERSION) || 'WebGL2';
  }

  get rendererName() {
    if (!this.gl || this.gl.isContextLost()) return '不可用';
    const ext = this.gl.getExtension('WEBGL_debug_renderer_info');
    if (!ext) return '不可用';
    return this.gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || '不可用';
  }

  sourceFits(width, height) {
    if (this.contextLost) return false;
    if (!(Number(width) > 0) || !(Number(height) > 0)) return false;
    const max = this.maxTextureSize;
    return max > 0 && width <= max && height <= max;
  }

  setSourceSize(width, height) {
    this.sourceWidth = Math.max(0, Math.floor(Number(width) || 0));
    this.sourceHeight = Math.max(0, Math.floor(Number(height) || 0));
    this.sourceWithinLimit = this.sourceFits(this.sourceWidth, this.sourceHeight);
    this.firstUploadChecked = false;
    return this.sourceWithinLimit;
  }

  releaseSource() {
    const gl = this.gl;
    if (gl && this.texture && !gl.isContextLost()) {
      try {
        gl.deleteTexture(this.texture);
        this.metrics.texturesDeleted += 1;
      } catch {
        // A lost context has already released its objects.
      }
    }
    this.texture = null;
    this.sourceWidth = 0;
    this.sourceHeight = 0;
    this.sourceWithinLimit = false;
    this.firstUploadChecked = false;
    this.metrics.liveTextures = 0;
  }

  createSourceTexture() {
    const gl = this.gl;
    const texture = gl.createTexture();
    if (!texture) throw new Error('无法创建视频纹理');
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(
      gl.TEXTURE_2D, 0, gl.RGBA8, this.sourceWidth, this.sourceHeight, 0,
      gl.RGBA, gl.UNSIGNED_BYTE, null,
    );
    this.metrics.texImage2DCalls += 1;
    this.metrics.texturesCreated += 1;
    this.metrics.liveTextures = 1;
    this.texture = texture;
    const error = gl.getError();
    if (error !== gl.NO_ERROR) {
      gl.deleteTexture(texture);
      this.texture = null;
      this.metrics.texturesDeleted += 1;
      this.metrics.liveTextures = 0;
      throw webglFailure(`WebGL 纹理分配失败（错误 ${error}）`, error);
    }
  }

  uploadVideo(video, now = performance.now()) {
    const gl = this.gl;
    const result = this.uploadResult;
    result.uploaded = false;
    result.reason = 'context';
    result.ms = 0;
    result.width = 0;
    result.height = 0;
    result.error = null;
    result.outOfMemory = false;
    if (!this.ready || this.contextLost || !gl || gl.isContextLost()) {
      return result;
    }
    if (!video || video.readyState < 2 || !video.videoWidth || !video.videoHeight) {
      result.reason = 'no-frame';
      return result;
    }
    const width = video.videoWidth;
    const height = video.videoHeight;
    if (!this.sourceFits(width, height)) {
      result.reason = 'texture-limit';
      return result;
    }
    if (width !== this.sourceWidth || height !== this.sourceHeight) {
      if (this.texture && !gl.isContextLost()) {
        gl.deleteTexture(this.texture);
        this.metrics.texturesDeleted += 1;
      }
      this.texture = null;
      this.metrics.liveTextures = 0;
      this.sourceWidth = width;
      this.sourceHeight = height;
      this.sourceWithinLimit = true;
      this.firstUploadChecked = false;
    }
    const start = performance.now();
    try {
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      if (!this.texture) this.createSourceTexture();
      else gl.bindTexture(gl.TEXTURE_2D, this.texture);
      gl.texSubImage2D(
        gl.TEXTURE_2D, 0, 0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, video,
      );
      this.metrics.texSubImage2DCalls += 1;
      const checkingFirst = !this.firstUploadChecked;
      if (checkingFirst || start - this.lastErrorCheckAt >= GL_ERROR_CHECK_INTERVAL_MS) {
        this.lastErrorCheckAt = start;
        const error = gl.getError();
        if (error !== gl.NO_ERROR) {
          if (gl.isContextLost() || error === gl.CONTEXT_LOST_WEBGL) {
            // The context-loss event owns this path; it is not an upload
            // failure and must not show a misleading renderer error card.
            this.firstUploadChecked = false;
            result.reason = 'context';
            return result;
          }
          this.firstUploadChecked = false;
          throw webglFailure(`WebGL 视频上传或渲染失败（错误 ${error}）`, error);
        }
        // Only mark the upload path verified after it really succeeded. A
        // failed first attempt must keep checking the next attempt instead of
        // silently accepting a broken texture forever.
        if (checkingFirst) this.firstUploadChecked = true;
      }
    } catch (error) {
      this.lastError = error;
      result.reason = 'upload-error';
      result.error = error;
      result.outOfMemory = Boolean(gl && error?.webglCode === gl.OUT_OF_MEMORY);
      return result;
    }
    const uploadMs = performance.now() - start;
    const m = this.metrics;
    m.lastUploadMs = uploadMs;
    m.totalUploadMs += uploadMs;
    m.uploadMsEma = m.uploadMsEma ? m.uploadMsEma * 0.9 + uploadMs * 0.1 : uploadMs;
    m.frameUploads += 1;
    m.uploadBytes += width * height * 4;
    this.lastUploadAt = now;
    result.uploaded = true;
    result.reason = null;
    result.ms = uploadMs;
    result.width = width;
    result.height = height;
    return result;
  }

  render(params, now = performance.now()) {
    const gl = this.gl;
    if (!this.ready || this.contextLost || !gl || gl.isContextLost()) return false;
    const start = performance.now();
    const width = this.canvas.width;
    const height = this.canvas.height;
    if (width < 1 || height < 1) return false;
    gl.viewport(0, 0, width, height);
    gl.clearColor(BACKGROUND[0], BACKGROUND[1], BACKGROUND[2], BACKGROUND[3]);
    gl.clear(gl.COLOR_BUFFER_BIT);
    if (!this.texture || !this.sourceWidth || !this.sourceHeight) {
      this.metrics.framesRendered += 1;
      return true;
    }
    gl.useProgram(this.program);
    gl.bindVertexArray(this.vao);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    const u = this.uniforms;
    gl.uniform1i(u.uTexture, 0);
    gl.uniform2f(u.uTextureSize, this.sourceWidth, this.sourceHeight);
    gl.uniform1f(u.uAspect, width / height);
    gl.uniform1f(u.uHfov, params.hfov);
    gl.uniform3f(u.uAngles, params.yaw, params.pitch, params.roll);
    gl.uniform1i(u.uProjection, params.projection);
    gl.uniform1i(u.uLayout, params.layout);
    gl.uniform1i(u.uEye, params.eye);
    gl.uniform1i(u.uViewMode, params.viewMode);
    gl.uniform2f(u.uViewParams, params.paniniD ?? 1, params.paniniSqueeze ?? 0);
    gl.uniform4f(
      u.uLens, params.lensCenterX, params.lensCenterY, params.lensRadius, params.lensHalfFov,
    );
    gl.uniform2f(u.uLensExtra, params.lensModel ?? 0, params.lensCrop ?? 1);
    gl.uniform3f(u.uCalibration, params.offsetX, params.offsetY, params.imageRotation);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);
    const elapsed = performance.now() - start;
    const m = this.metrics;
    m.lastRenderMs = elapsed;
    m.totalRenderMs += elapsed;
    m.renderMsEma = m.renderMsEma ? m.renderMsEma * 0.9 + elapsed * 0.1 : elapsed;
    m.framesRendered += 1;
    this.lastRenderAt = now;
    return true;
  }

  readPixel(normalizedX, normalizedY) {
    const gl = this.gl;
    if (!gl || !this.ready || gl.isContextLost()) return [0, 0, 0, 0];
    const width = this.canvas.width;
    const height = this.canvas.height;
    const x = Math.max(0, Math.min(width - 1, Math.floor(normalizedX * width)));
    const top = Math.max(0, Math.min(height - 1, Math.floor(normalizedY * height)));
    const pixel = new Uint8Array(4);
    gl.readPixels(x, height - 1 - top, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
    return Array.from(pixel);
  }

  sampleNormalized(points) {
    return points.map(([x, y]) => this.readPixel(x, y));
  }

  snapshotMetrics() {
    return { ...this.metrics };
  }

  dispose() {
    this.releaseSource();
    const gl = this.gl;
    if (gl && !gl.isContextLost()) {
      try {
        if (this.program) gl.deleteProgram(this.program);
        if (this.vao) gl.deleteVertexArray(this.vao);
        if (this.vbo) gl.deleteBuffer(this.vbo);
      } catch {
        // Best-effort cleanup while leaving the page.
      }
    }
    this.program = null;
    this.vao = null;
    this.vbo = null;
    this.ready = false;
    this.canvas.removeEventListener('webglcontextlost', this._onLost);
    this.canvas.removeEventListener('webglcontextrestored', this._onRestored);
  }
}

export { BACKGROUND };
