import {
  ASPECT_LABELS,
  ASPECT_RATIOS,
  AUTO_QUALITY_STEPS,
  DEFAULT_STATE,
  DEG2RAD,
  EYE_CALIB_KEYS,
  EYE_CODES,
  FISHEYE_MODEL_CODES,
  LAYOUT_CODES,
  LAYOUT_LABELS,
  PLAYBACK_RATES,
  PROJECTION_CODES,
  PROJECTION_LABELS,
  QUALITY_LABELS,
  VIDEO_EXTENSIONS,
  VIEW_MODE_CODES,
  VIEW_MODE_LABELS,
  VIEWING_PRESETS,
} from './config.js';
import {
  clamp,
  maxHfovForViewMode,
  normalizeView,
  normalizeYaw,
  verticalFovDegrees,
} from './camera.js';
import { computeViewportCoverage, getEyeRect, layoutLabel, projectionLabel } from './projection.js';
import { confidenceLabel, detectFormat } from './detector.js';
import {
  LocalStore,
  extractPersistedConfig,
  makeFileIdentity,
  makeRecord,
  sanitizeConfig,
} from './storage.js';
import {
  AutoQualityGovernor,
  computeOutputSize,
  expectedRenderFps,
  fitAspect,
} from './performance.js';
import { Renderer } from './renderer.js';
import { FrameScheduler, MediaPlayer } from './player.js';
import { GestureController } from './gestures.js';
import { dragPosition, probeMp4 } from './mp4probe.js';
import { estimateLensCalibrationFromVideo } from './calibration.js';

const ELEMENT_IDS = [
  'homeView', 'openVideoHome', 'resumeCard', 'resumeName', 'resumeMeta', 'resumeBtn',
  'clearAllHome', 'homeStorageNote', 'homeDropOverlay', 'homeToast',
  'playerView', 'stage', 'canvasLayer', 'safeBox', 'viewport', 'glCanvas',
  'bufferingOverlay', 'bufferingText', 'playPrompt', 'errorOverlay', 'errorTitle',
  'errorMessage', 'errorDetail', 'errorRetryBtn', 'errorSwitchBtn', 'errorHomeBtn', 'playerHeader',
  'backBtn', 'fileName', 'formatBadge', 'fovReadout', 'switchBtn', 'lockBtn', 'settingsBtn',
  'fovMinimapWrap', 'fovMinimap', 'fovMinimapLabel',
  'rawToggleBtn', 'quickAspectBtn', 'framingMetrics', 'minimapToggle',
  'playerFooter', 'currentTime', 'seekBar', 'duration', 'timelineFill',
  'seekPreview', 'seekThumbCanvas', 'seekPreviewTime', 'seekPreviewNote',
  'presetGrid', 'defaultPresetStatus', 'undoPresetBtn', 'setDefaultPresetBtn',
  'abMarkerA', 'abMarkerB', 'rewindBtn', 'playBtn', 'playIcon', 'pauseIcon',
  'forwardBtn', 'speedSelect', 'resetBtn', 'muteBtn', 'muteIcon', 'volumeIcon',
  'fullscreenBtn', 'fullscreenIcon', 'exitFullscreenIcon', 'lockBadge', 'unlockBtn',
  'drawerScrim', 'settingsDrawer', 'closeSettingsBtn', 'settingsScroll',
  'detectionBox', 'detectionConfidence', 'detectionSummary', 'detectionReasons',
  'applySuggestionBtn', 'projectionSelect', 'layoutSelect', 'viewModeSelect',
  'paniniGroup', 'paniniDRange', 'paniniDValue', 'paniniSqueezeRange', 'paniniSqueezeValue',
  'hfovRange', 'hfovValue', 'yawRange', 'yawValue', 'pitchRange', 'pitchValue',
  'rollRange', 'rollValue', 'lensGroup', 'eyeCalibNote', 'lensModelSelect', 'lensFovRange', 'lensFovValue',
  'lensCenterXRange', 'lensCenterXValue', 'lensCenterYRange', 'lensCenterYValue',
  'lensRadiusRange', 'lensRadiusValue', 'lensCropRange', 'lensCropValue',
  'autoCalibBtn', 'autoCalibResult', 'autoCalibActions', 'applyAutoCalibBtn', 'undoAutoCalibBtn',
  'fisheyePresetBtn', 'copyEyeCalibBtn', 'offsetXRange',
  'offsetXValue', 'offsetYRange', 'offsetYValue', 'imageRotationRange',
  'imageRotationValue', 'sensitivityRange', 'sensitivityValue', 'viewLockedToggle',
  'vr180LimitToggle', 'aspectSelect', 'qualitySelect', 'seekMode', 'loopToggle', 'debugToggle',
  'abStatus', 'setABtn', 'setBBtn', 'clearABBtn', 'abLoopToggle', 'storageState',
  'clearDataBtn', 'debugPanel', 'closeDebugBtn', 'debugMetrics', 'playerToast',
  'video', 'fileInput', 'confirmDialog', 'confirmTitle', 'confirmMessage',
  'confirmCancelBtn', 'confirmAcceptBtn', 'recordIssueDialog', 'recordIssueTitle',
  'recordIssueMessage', 'recordIssueRetryBtn', 'recordIssueContinueBtn', 'recordIssueHomeBtn',
];

// The muted pre-roll only preserves the autoplay permission granted by the
// file-opening gesture. It is never shown as formal playback: it is bounded
// and stopped before the real start position is applied.
const PREPLAY_LIMIT_MS = 350;
const SEEK_SETTLE_TIMEOUT_MS = 2000;
const SEEK_POSITION_TOLERANCE = 0.25;
// A decoded first picture can be slow on large files or a busy device. Only
// after this bounded wait do we turn the silent wait into a clickable retry.
const FIRST_FRAME_STALL_MS = 1800;
const PREVIEW_INTERVAL_MS = 250;
const PREVIEW_TIMEOUT_MS = 1200;
const SEEK_SETTLE_BADGE_DELAY_MS = 260;
const SEEK_RECOVERY_TIMEOUT_MS = 4500;
// Avoid spawning a second hardware decoder on 6K/8K sources (> ~10 MP).
const THUMBNAIL_MAX_PIXELS = 4200 * 2400;
const DEFAULT_PRESET_STORAGE_KEY = 'vrflow.defaultPreset';

function formatTime(seconds) {
  const value = Number(seconds);
  if (!Number.isFinite(value) || value <= 0) return '00:00';
  const total = Math.floor(value);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  const mm = String(minutes).padStart(2, '0');
  const ss = String(secs).padStart(2, '0');
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
}

function hasFilePayload(event) {
  const types = event.dataTransfer?.types;
  if (!types) return false;
  for (let i = 0; i < types.length; i += 1) {
    if (types[i] === 'Files') return true;
  }
  return false;
}

function isLikelyVideoFile(file) {
  if (!file) return false;
  const type = String(file.type || '').toLowerCase();
  if (type.startsWith('video/')) return true;
  const name = String(file.name || '').toLowerCase();
  return VIDEO_EXTENSIONS.some((extension) => name.endsWith(extension));
}

function readableError(error) {
  if (!error) return '未知错误';
  const message = String(error.message || error.name || error);
  return message.length > 180 ? `${message.slice(0, 177)}…` : message;
}

// SVGElement has no reflected `hidden` property; setting it only creates an
// expando and never changes the rendered icon. The attribute toggle works
// with the stylesheet's [hidden] rule for both HTML and SVG elements.
function setElementHidden(element, hidden) {
  if (element) element.toggleAttribute('hidden', Boolean(hidden));
}

class VrFlowApp {
  constructor() {
    this.dom = {};
    this.state = { ...DEFAULT_STATE };
    this.smooth = { hfov: 90, yaw: 0, pitch: 0, roll: 0 };
    this.renderParams = {};
    this.outputInfo = null;
    this.outputAspect = 16 / 9;
    this.viewportWidth = 1;
    this.viewportHeight = 1;
    this.playerActive = false;
    this.loading = false;
    this.buffering = false;
    this.contextLostUi = false;
    this.errorActive = false;
    this.errorKind = null;
    this.textureLimitError = false;
    this.pipelineReady = false;
    this.pipelineActive = false;
    this.currentFile = null;
    this.currentIdentity = null;
    this.currentRecord = null;
    this.currentGeneration = 0;
    this.detection = null;
    this.probe = null;
    this.probeGeneration = 0;
    this.formatManual = false;
    this.sourceWidth = 0;
    this.sourceHeight = 0;
    this.sourceFps = null;
    this.lastMediaTime = null;
    this.autoStep = 2;
    this.governor = new AutoQualityGovernor(2);
    this.needsPlayGesture = false;
    this.abSeeking = false;
    this.drawerOpen = false;
    this.touchLocked = false;
    this.pseudoFullscreen = false;
    this.nativeFullscreen = false;
    this.fullscreenMode = null;
    this.lastFocusBeforeDrawer = null;
    this.pendingResume = false;
    this.seekDragging = false;
    this.scrubFrames = new Map();
    this.seekPointer = null;
    this.resumeAfterDrag = false;
    this.dragTarget = null;
    this.beforeCinema = null;
    this.beforePreset = null;
    this.activePresetId = null;
    this.defaultPresetId = this.loadGlobalDefaultPreset();
    this.beforeRawView = null;
    this.pendingAutoCalib = null;
    this.beforeAutoCalib = null;
    this.minimapVisible = false;
    this.previewVideo = null;
    this.previewBusy = false;
    this.previewPendingTarget = null;
    this.previewTimer = null;
    this.previewTimeoutTimer = null;
    this.previewLastAt = 0;
    this.previewDegraded = false;
    this.previewFailures = 0;
    this.seekSettling = false;
    this.seekSettleTarget = null;
    this.seekSettleBadgeTimer = null;
    this.seekRecoveryTimer = null;
    this.dragDepth = 0;
    this.autosaveSuppressed = false;
    this.saveTimer = null;
    this.saveReady = false;
    this.saveReadyGeneration = 0;
    this.preplayTimer = null;
    this.autoplayBlocked = false;
    this.formalStartPending = false;
    this.firstFrameStalled = false;
    this.firstFrameStallTimer = null;
    this.userPausedBeforeStart = false;
    this.recordIssue = null;
    this.hideTimer = null;
    this.smoothingRaf = null;
    this.layoutRaf = null;
    this.statsInterval = null;
    this.lastSmoothTime = 0;
    this.lastAutoSaveAt = 0;
    this.toastTimers = { player: null, home: null };
    this.confirmResolver = null;
    this.stats = {
      fps: 0,
      videoFps: 0,
      videoFpsEstimated: false,
      redrawFps: 0,
      uploadsPerSecond: 0,
      uploadMsEma: 0,
      renderMsEma: 0,
      droppedFrames: null,
      droppedDelta: null,
      bottleneck: '等待播放数据',
      updatedAt: 0,
    };
    this.statsPrev = null;
    this.videoFrameDeliveries = 0;
    this.store = new LocalStore();
    this.storeAvailable = this.store.available;
    this.storageFailed = false;
    this.storageFailureReported = false;
    this.hasAnyRecords = false;
    this.latestRecord = null;
    this.renderer = null;
    this.rendererFatalError = null;
    this.wakeLock = null;
    this.wakeLockRequestPending = false;
    this.wakeLockPending = new Set();
    this.lastLockedHintAt = 0;
    this.pendingFormatFocus = false;
    this.sourceIsPlayingBeforeHidden = false;

    this.cacheDom();
    this.media = new MediaPlayer(this.dom.video);
    this.scheduler = new FrameScheduler(this.dom.video, {
      onFrame: (now, metadata, info) => this.handleVideoFrame(now, metadata, info),
      onRender: (now) => this.renderNow(now),
    });
    this.bindUiEvents();
    this.bindMediaEvents();
    this.bindWindowEvents();
    this.setupGesture();
    this.setupRenderer();
    this.syncRenderParams();
    this.syncControls();
    this.updatePlaybackUi();
    this.updateTimeUi();
    this.updateStorageUi();
    this.dom.playPromptLabel = this.dom.playPrompt.querySelector('span:last-child');
    this.loadInitialState();
  }

  cacheDom() {
    for (const id of ELEMENT_IDS) this.dom[id] = document.getElementById(id);
    this.dom.scrubPreview = this.dom.seekPreview;
    this.dom.eyeInputs = [...document.querySelectorAll('input[name="eye"]')];
    this.dom.framingInputs = [...document.querySelectorAll('input[name="framingMode"]')];
    this.dom.presetButtons = [...document.querySelectorAll('#presetGrid [data-preset]')];
  }

  async loadInitialState() {
    await this.ensureRendererReady();
    try {
      await this.store.open();
      this.storeAvailable = true;
      this.storageFailed = false;
    } catch {
      this.storeAvailable = false;
      this.storageFailed = true;
    }
    this.updateStorageUi();
    await this.refreshHomeRecord();
    this.registerServiceWorker();
  }

  setupRenderer() {
    try {
      this.renderer = new Renderer(this.dom.glCanvas, {
        onContextLost: () => this.handleContextLost(),
        onContextRestored: () => this.handleContextRestored(),
        onFatal: (error) => this.handleRendererFatal(error),
      });
      this.renderer.readyPromise.then(() => {
        this.rendererFatalError = null;
        this.updateDebugPanel();
      }).catch((error) => {
        this.rendererFatalError = error;
      });
    } catch (error) {
      this.renderer = null;
      this.rendererFatalError = error;
    }
  }

  async ensureRendererReady() {
    if (!this.renderer) return false;
    try {
      await this.renderer.readyPromise;
      this.rendererFatalError = null;
      return true;
    } catch (error) {
      this.rendererFatalError = error;
      return false;
    }
  }

  setupGesture() {
    this.gestures = new GestureController(this.dom.viewport, {
      canEditView: () => this.playerActive
        && !this.touchLocked && !this.drawerOpen && !this.errorActive && !this.loading,
      isViewLocked: () => this.state.viewLocked,
      onLockedAttempt: () => this.showLockedHint(),
      getHfov: () => this.state.hfov,
      onDrag: (dx, dy) => this.handleViewDrag(dx, dy),
      onPinch: (hfov) => this.setView({ hfov }),
      onWheel: (deltaY) => this.handleViewWheel(deltaY),
      onTap: () => {
        if (!this.drawerOpen) this.revealControls();
      },
      onDoubleTap: () => {
        if (!this.state.viewLocked) {
          this.resetView();
          this.revealControls();
        }
      },
    });
  }

  bindUiEvents() {
    const d = this.dom;
    const picker = (resume) => this.requestFilePicker(resume);
    d.openVideoHome.addEventListener('click', () => picker(false));
    d.resumeBtn.addEventListener('click', () => picker(true));
    d.switchBtn.addEventListener('click', () => picker(false));
    d.errorSwitchBtn.addEventListener('click', () => picker(false));
    d.errorRetryBtn.addEventListener('click', () => this.retryRendering());
    d.fileInput.addEventListener('change', () => this.handleFileInput());

    d.backBtn.addEventListener('click', () => this.goHome({ save: true }));
    d.errorHomeBtn.addEventListener('click', () => this.goHome({ save: false }));
    d.formatBadge.addEventListener('click', () => this.openSettings({ focus: 'format' }));
    d.settingsBtn.addEventListener('click', () => {
      if (this.drawerOpen) this.closeSettings();
      else this.openSettings();
    });
    d.closeSettingsBtn.addEventListener('click', () => this.closeSettings());
    d.drawerScrim.addEventListener('click', () => this.closeSettings());
    d.lockBtn.addEventListener('click', () => this.setTouchLocked(true));
    d.unlockBtn.addEventListener('click', () => this.setTouchLocked(false));
    d.clearAllHome.addEventListener('click', () => this.confirmClearAll());
    d.clearDataBtn.addEventListener('click', () => this.confirmClearAll());

    d.playBtn.addEventListener('click', () => this.togglePlayback());
    d.playPrompt.addEventListener('click', () => this.handlePlayPrompt());
    d.rewindBtn.addEventListener('click', () => this.seekBy(-10));
    d.forwardBtn.addEventListener('click', () => this.seekBy(10));
    d.resetBtn.addEventListener('click', () => this.resetView());
    d.muteBtn.addEventListener('click', () => this.toggleMute());
    d.fullscreenBtn.addEventListener('click', () => this.toggleFullscreen());
    d.speedSelect.addEventListener('change', () => {
      const rate = Number(d.speedSelect.value);
      this.setPlaybackRate(rate);
    });
    const preset = document.getElementById('cinemaPreset');
    d.cinemaPreset = preset;
    preset.addEventListener('click', () => {
      const { viewMode, hfov, aspectMode } = this.state;
      const restore = this.beforeCinema;
      this.beforeCinema = restore ? null : { viewMode, hfov, aspectMode };
      this.applyConfigPatch(restore || { viewMode: 'cylindrical', hfov: 125, aspectMode: '4:3' }, {
        fromCinemaPreset: true,
      });
      this.syncCinemaPresetUi();
    });
    for (const button of d.presetButtons || []) {
      button.addEventListener('click', () => this.applyViewingPreset(button.dataset.preset));
    }
    d.undoPresetBtn?.addEventListener('click', () => this.undoViewingPreset());
    d.setDefaultPresetBtn?.addEventListener('click', () => this.toggleGlobalDefaultPreset());

    // A pointer owns the entire timeline until release. Keyboard and
    // accessibility input without a pointer still seeks immediately.
    d.seekBar.addEventListener('pointerdown', (event) => {
      if (this.seekDragging || !event.isPrimary || event.button !== 0
        || this.loading || this.errorActive || this.recordIssue || !this.media.duration) return;
      this.seekDragging = true;
      this.seekPointer = event.pointerId;
      this.resumeAfterDrag = this.media.playing;
      this.dragTarget = null;
      if (this.resumeAfterDrag) this.media.pause();
      this.revealControls({ resetTimer: false });
      const initial = clamp(Number(d.seekBar.value) || 0, 0, this.media.duration);
      this.updateSeekPreview(initial, this.media.duration);
    });
    d.seekBar.addEventListener('input', () => {
      if (this.loading || this.errorActive || this.recordIssue) return;
      const duration = this.media?.duration || 0;
      if (!(duration > 0)) return;
      const target = clamp(Number(d.seekBar.value) || 0, 0, duration);
      if (this.seekDragging) {
        this.dragTarget = target;
        this.updateSeekPreview(target, duration);
      } else {
        this.media.seek(target);
      }
      this.updateTimeUi(target);
    });
    const finishSeekDrag = (event) => {
      if (!this.seekDragging || (event.pointerId != null && event.pointerId !== this.seekPointer)) return;
      const resume = this.resumeAfterDrag && this.playerActive && !this.errorActive && !document.hidden;
      const target = this.dragTarget;
      this.resetSeekDrag();
      if (target !== null && event.type !== 'pointercancel' && event.type !== 'blur') {
        this.seekFromSlider(target, { resumeAfter: resume });
      }
      this.updateTimeUi();
      if (resume) this.media.play();
      this.revealControls();
    };
    d.seekBar.addEventListener('change', finishSeekDrag);
    window.addEventListener('pointerup', finishSeekDrag);
    window.addEventListener('pointercancel', finishSeekDrag);
    window.addEventListener('blur', finishSeekDrag);

    d.projectionSelect.addEventListener('change', () => {
      this.formatManual = true;
      this.applyConfigPatch({ projection: d.projectionSelect.value });
    });
    d.layoutSelect.addEventListener('change', () => {
      this.formatManual = true;
      this.applyConfigPatch({ layout: d.layoutSelect.value });
    });
    d.viewModeSelect.addEventListener('change', () => {
      this.applyConfigPatch({ viewMode: d.viewModeSelect.value });
    });
    for (const input of d.eyeInputs) {
      input.addEventListener('change', () => {
        if (input.checked) {
          this.formatManual = true;
          this.applyConfigPatch({ eye: input.value });
        }
      });
    }
    d.hfovRange.addEventListener('input', () => this.setView({ hfov: Number(d.hfovRange.value) }, { immediate: true }));
    d.yawRange.addEventListener('input', () => this.setView({ yaw: Number(d.yawRange.value) }, { immediate: true }));
    d.pitchRange.addEventListener('input', () => this.setView({ pitch: Number(d.pitchRange.value) }, { immediate: true }));
    d.rollRange.addEventListener('input', () => this.setView({ roll: Number(d.rollRange.value) }, { immediate: true }));
    this.bindNumericRange('paniniDRange', 'paniniD');
    this.bindNumericRange('paniniSqueezeRange', 'paniniSqueeze');
    d.lensModelSelect?.addEventListener('change', () => {
      this.applyConfigPatch({ lensModel: d.lensModelSelect.value });
    });
    this.bindNumericRange('lensFovRange', 'lensFov');
    this.bindNumericRange('lensCenterXRange', 'lensCenterX');
    this.bindNumericRange('lensCenterYRange', 'lensCenterY');
    this.bindNumericRange('lensRadiusRange', 'lensRadius');
    this.bindNumericRange('lensCropRange', 'lensCrop');
    this.bindNumericRange('offsetXRange', 'offsetX');
    this.bindNumericRange('offsetYRange', 'offsetY');
    this.bindNumericRange('imageRotationRange', 'imageRotation');
    this.bindNumericRange('sensitivityRange', 'sensitivity');
    d.fisheyePresetBtn.addEventListener('click', () => {
      this.applyConfigPatch({
        lensModel: 'equidistant', lensFov: 180, lensCenterX: 0.5, lensCenterY: 0.5, lensRadius: 1, lensCrop: 1,
      });
      this.showToast('鱼眼已恢复 180° 居中圆形标定');
    });
    d.autoCalibBtn?.addEventListener('click', () => this.runAutoLensCalibration());
    d.applyAutoCalibBtn?.addEventListener('click', () => this.applyPendingAutoCalib());
    d.undoAutoCalibBtn?.addEventListener('click', () => this.undoAutoCalib());
    d.copyEyeCalibBtn?.addEventListener('click', () => this.copyCurrentEyeCalibToOther());
    d.applySuggestionBtn.addEventListener('click', () => this.applyDetectionSuggestion());

    d.viewLockedToggle.addEventListener('change', () => {
      this.applyConfigPatch({ viewLocked: d.viewLockedToggle.checked });
      this.showToast(d.viewLockedToggle.checked ? '视角已锁定' : '视角已解锁');
    });
    d.vr180LimitToggle.addEventListener('change', () => {
      this.applyConfigPatch({ vr180Limit: d.vr180LimitToggle.checked });
    });
    d.loopToggle.addEventListener('change', () => {
      this.applyConfigPatch({ loop: d.loopToggle.checked });
    });
    d.debugToggle.addEventListener('change', () => this.setDebugVisible(d.debugToggle.checked));
    d.closeDebugBtn.addEventListener('click', () => this.setDebugVisible(false));

    d.aspectSelect.addEventListener('change', () => {
      this.applyConfigPatch({ aspectMode: d.aspectSelect.value });
    });
    for (const input of d.framingInputs) {
      input.addEventListener('change', () => {
        if (input.checked) this.applyFramingMode(input.value);
      });
    }
    d.rawToggleBtn?.addEventListener('click', () => this.toggleRawSingleEye());
    d.quickAspectBtn?.addEventListener('click', () => this.cycleQuickAspect());
    d.minimapToggle?.addEventListener('change', () => this.setMinimapVisible(d.minimapToggle.checked));
    d.seekMode.addEventListener('change', () => {
      this.applyConfigPatch({ seekMode: d.seekMode.value });
    });
    d.qualitySelect.addEventListener('change', () => {
      this.setQualityMode(d.qualitySelect.value);
    });
    d.setABtn.addEventListener('click', () => this.setPointA());
    d.setBBtn.addEventListener('click', () => this.setPointB());
    d.clearABBtn.addEventListener('click', () => this.clearAB());
    d.abLoopToggle.addEventListener('change', () => this.setAbEnabled(d.abLoopToggle.checked));

    d.confirmCancelBtn.addEventListener('click', () => this.finishConfirm(false));
    d.confirmAcceptBtn.addEventListener('click', () => this.finishConfirm(true));
    d.confirmDialog.addEventListener('cancel', (event) => {
      event.preventDefault();
      this.finishConfirm(false);
    });
    d.confirmDialog.addEventListener('close', () => {
      if (this.confirmResolver) {
        const resolver = this.confirmResolver;
        this.confirmResolver = null;
        resolver(false);
      }
    });
    d.recordIssueRetryBtn.addEventListener('click', () => this.retryRecordIssue());
    d.recordIssueContinueBtn.addEventListener('click', () => this.continueRecordIssue());
    d.recordIssueHomeBtn.addEventListener('click', () => this.goHome({ save: false }));
    d.recordIssueDialog.addEventListener('cancel', (event) => {
      // An unresolved record state must stay explicit: the user picks retry,
      // silent restart, or goes home instead of dismissing into an ambiguous
      // paused/playing state.
      event.preventDefault();
    });

    d.viewport.addEventListener('pointerdown', () => {
      if (document.activeElement !== d.viewport) d.viewport.focus({ preventScroll: true });
    });
    d.stage.addEventListener('pointerdown', () => {
      if (!this.drawerOpen && !this.touchLocked) this.revealControls();
    });
    d.stage.addEventListener('pointermove', (event) => {
      if (event.pointerType !== 'mouse' || this.drawerOpen || this.touchLocked) return;
      this.revealControls();
    });
    const releasePointer = () => {
      if (!this.drawerOpen && !this.touchLocked && this.media?.playing) this.scheduleHide();
    };
    d.stage.addEventListener('pointerup', releasePointer);
    d.stage.addEventListener('pointercancel', releasePointer);
  }

  bindNumericRange(rangeId, key) {
    const range = this.dom[rangeId];
    range.addEventListener('input', () => {
      this.applyConfigPatch({ [key]: Number(range.value) });
    });
  }

  bindMediaEvents() {
    const types = [
      'loadedmetadata', 'durationchange', 'loadeddata', 'canplay', 'play', 'playing',
      'pause', 'waiting', 'timeupdate', 'seeking', 'seeked', 'ended', 'error',
      'ratechange', 'volumechange', 'stalled',
    ];
    for (const type of types) {
      this.media.addEventListener(type, (event) => this.onMediaEvent(type, event));
    }
    this.media.addEventListener('playrejected', (event) => {
      if (!this.isCurrentEvent(event)) return;
      this.autoplayBlocked = true;
      this.firstFrameStalled = false;
      this.needsPlayGesture = true;
      this.updatePlaybackUi();
    });
    this.media.addEventListener('playerror', (event) => {
      if (!this.isCurrentEvent(event)) return;
      if (!this.errorActive) {
        this.handlePlaybackError(event.detail.error, '浏览器未能开始播放。请轻触播放，或换一个视频。');
      }
    });
  }

  bindWindowEvents() {
    document.addEventListener('visibilitychange', () => this.handleVisibilityChange());
    window.addEventListener('pagehide', () => {
      if (this.playerActive) this.saveRecordNow('pagehide');
      this.releaseWakeLock();
    });
    window.addEventListener('pageshow', (event) => {
      if (event.persisted && this.playerActive && !document.hidden) this.resumeFromForeground();
    });
    window.addEventListener('resize', () => this.queueLayout());
    window.visualViewport?.addEventListener('resize', () => this.queueLayout());
    window.addEventListener('orientationchange', () => {
      setTimeout(() => this.queueLayout(), 80);
    });
    window.addEventListener('keydown', (event) => this.handleKeydown(event));
    document.addEventListener('fullscreenchange', () => this.syncFullscreenState());
    document.addEventListener('webkitfullscreenchange', () => this.syncFullscreenState());
    if ('ResizeObserver' in window) {
      this.resizeObserver = new ResizeObserver(() => this.queueLayout());
      this.resizeObserver.observe(this.dom.stage);
      this.resizeObserver.observe(this.dom.safeBox);
    }

    window.addEventListener('dragenter', (event) => {
      if (!hasFilePayload(event)) return;
      event.preventDefault();
      this.dragDepth += 1;
      if (this.playerActive) this.revealControls();
      else this.dom.homeView.classList.add('is-dragging');
    });
    window.addEventListener('dragover', (event) => {
      if (!hasFilePayload(event)) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
    });
    window.addEventListener('dragleave', (event) => {
      if (!hasFilePayload(event)) return;
      this.dragDepth = Math.max(0, this.dragDepth - 1);
      if (this.dragDepth === 0) this.dom.homeView.classList.remove('is-dragging');
    });
    window.addEventListener('drop', (event) => {
      if (!hasFilePayload(event)) return;
      event.preventDefault();
      this.dragDepth = 0;
      this.dom.homeView.classList.remove('is-dragging');
      const file = event.dataTransfer?.files?.[0];
      if (file) {
        this.pendingResume = false;
        this.openSelectedFile(file, { fromResume: false });
      }
    });
  }

  registerServiceWorker() {
    if (!('serviceWorker' in navigator) || !/^https?:$/.test(location.protocol)) return;
    navigator.serviceWorker.register(new URL('../sw.js', import.meta.url), {
      scope: new URL('../', import.meta.url).pathname,
    }).then((registration) => {
      registration.addEventListener('updatefound', () => {
        const worker = registration.installing;
        if (!worker) return;
        worker.addEventListener('statechange', () => {
          if (worker.state === 'installed' && navigator.serviceWorker.controller) {
            this.showToast('应用资源已更新，下次打开生效');
          }
        });
      });
    }).catch(() => {
      // Local file viewing does not depend on service worker support.
    });
  }

  /* ---------- View and state ---------- */

  showView(view) {
    const player = view === 'player';
    this.dom.playerView.hidden = !player;
    this.dom.homeView.hidden = player;
    document.body.dataset.view = view;
  }

  currentAspect() {
    return this.outputAspect || 16 / 9;
  }

  syncRenderParams() {
    const s = this.state;
    const m = this.smooth;
    const target = this.renderParams;
    target.hfov = m.hfov * DEG2RAD;
    target.yaw = m.yaw * DEG2RAD;
    target.pitch = m.pitch * DEG2RAD;
    target.roll = m.roll * DEG2RAD;
    target.projection = PROJECTION_CODES[s.projection] ?? 1;
    target.layout = LAYOUT_CODES[s.layout] ?? 1;
    target.eye = EYE_CODES[s.eye] ?? 0;
    target.viewMode = VIEW_MODE_CODES[s.viewMode] ?? 0;
    target.paniniD = s.paniniD ?? 1;
    target.paniniSqueeze = s.paniniSqueeze ?? 0;
    target.lensCenterX = s.lensCenterX;
    target.lensCenterY = s.lensCenterY;
    target.lensRadius = s.lensRadius;
    target.lensHalfFov = s.lensFov * DEG2RAD / 2;
    target.lensModel = FISHEYE_MODEL_CODES[s.lensModel] ?? 0;
    target.lensCrop = s.lensCrop ?? 1;
    target.offsetX = s.offsetX;
    target.offsetY = s.offsetY;
    target.imageRotation = s.imageRotation * DEG2RAD;
  }

  snapSmoothToState() {
    this.smooth.hfov = this.state.hfov;
    this.smooth.yaw = this.state.yaw;
    this.smooth.pitch = this.state.pitch;
    this.smooth.roll = this.state.roll;
  }

  scheduleSmoothing() {
    if (this.smoothingRaf !== null) return;
    this.lastSmoothTime = performance.now();
    this.smoothingRaf = requestAnimationFrame((now) => this.stepSmoothing(now));
  }

  stepSmoothing(now) {
    this.smoothingRaf = null;
    if (!this.playerActive) return;
    const dt = clamp((now - this.lastSmoothTime) / 1000, 0.001, 0.05);
    this.lastSmoothTime = now;
    const alpha = 1 - Math.exp(-dt / 0.045);
    let moving = false;
    for (const key of ['yaw', 'roll']) {
      let diff = ((this.state[key] - this.smooth[key] + 540) % 360 + 360) % 360 - 180;
      if (Math.abs(diff) < 0.015) {
        this.smooth[key] = this.state[key];
      } else {
        this.smooth[key] = normalizeYaw(this.smooth[key] + diff * alpha);
        moving = true;
      }
    }
    for (const key of ['pitch', 'hfov']) {
      const diff = this.state[key] - this.smooth[key];
      if (Math.abs(diff) < 0.015) {
        this.smooth[key] = this.state[key];
      } else {
        this.smooth[key] += diff * alpha;
        moving = true;
      }
    }
    this.syncRenderParams();
    this.updateFovHud();
    if (this.pipelineReady && this.scheduler?.running) this.scheduler.requestRender();
    if (this.debugVisible()) this.updateDebugPanel();
    if (moving) {
      this.smoothingRaf = requestAnimationFrame((next) => this.stepSmoothing(next));
    } else {
      this.snapSmoothToState();
      this.syncRenderParams();
    }
  }

  syncCinemaPresetUi() {
    const preset = this.dom.cinemaPreset || document.getElementById('cinemaPreset');
    if (!preset) return;
    const active = Boolean(this.beforeCinema);
    preset.textContent = active ? '撤销人物观影' : '人物观影 · 柱面 125° · 4:3';
    preset.setAttribute('aria-pressed', String(active));
  }

  clearCinemaPreset() {
    if (!this.beforeCinema) return;
    this.beforeCinema = null;
    this.syncCinemaPresetUi();
  }

  seekFromSlider(target, { resumeAfter = false } = {}) {
    const duration = this.media.duration;
    const mode = this.state.seekMode;
    const large = Math.max(this.sourceWidth, this.sourceHeight) >= 3840;
    const exact = mode === 'exact' || (mode === 'auto' && !large) || this.hasActiveAbLoop()
      || target <= 0 || target >= duration || Math.abs(this.dom.video.currentTime - target) < 1;
    const times = this.probe?.syncTimes;
    const t = exact ? target : dragPosition(target, duration, times, mode === 'fast' ? 1 : 0.5);
    const fast = !exact && !times?.length && mode === 'fast';
    if (!this.media.seek(t, { fast })) {
      this.showToast('无法跳转，请重试');
      return false;
    }
    this.beginSeekSettle(t, resumeAfter);
    this.updateBusyUi();
    return true;
  }

  // Downsample the projected frame immediately after drawing, before WebGL
  // invalidates the buffer. Never open another decoder or read ahead.
  rememberScrubFrame(now, time) {
    if (!Number.isFinite(time) || this.seekDragging || this.dom.video.seeking
      || !this.media.playing || now < (this.nextPreviewAt || 0)) return;
    this.nextPreviewAt = now + 3000;
    const src = this.dom.glCanvas;
    if (!(src.width > 0 && src.height > 0)
      || this.renderer.metrics.uploadMsEma > 30
      || src.width * src.height > 2500000) return;
    const slot = Math.floor(time / 3);
    if (this.scrubFrames.has(slot)) return;
    const start = performance.now();
    try {
      const canvas = document.createElement('canvas');
      canvas.width = 160;
      canvas.height = 90;
      const scale = Math.min(160 / src.width, 90 / src.height);
      const w = src.width * scale;
      const h = src.height * scale;
      canvas.getContext('2d').drawImage(src, (160 - w) / 2, (90 - h) / 2, w, h);
      if (performance.now() - start > 16) this.nextPreviewAt = Infinity;
      if (this.scrubFrames.size >= 32) this.scrubFrames.delete(this.scrubFrames.keys().next().value);
      this.scrubFrames.set(slot, { time, canvas });
    } catch { this.nextPreviewAt = Infinity; }
  }

  clearScrubFrames() {
    this.scrubFrames.clear();
    this.nextPreviewAt = 0;
    const canvas = this.dom.seekThumbCanvas;
    if (canvas) {
      canvas.width = 160; // Release the last preview pixels when switching files.
      canvas.height = 90;
      canvas.hidden = true;
    }
  }

  findNearbyScrubFrame(target) {
    let near = null;
    for (const frame of this.scrubFrames.values()) {
      if (Math.abs(frame.time - target) < (near ? Math.abs(near.time - target) : 1.6)) near = frame;
    }
    return near;
  }

  showScrubPreview(target) {
    this.updateSeekPreview(target, this.media?.duration || 1);
  }

  resetSeekDrag({ syncUi = false } = {}) {
    this.seekDragging = false;
    this.seekPointer = null;
    this.resumeAfterDrag = false;
    this.dragTarget = null;
    this.cancelSeekPreview();
    if (syncUi) this.updateTimeUi();
  }

  /* ---------- Stage 5: Viewing Presets ---------- */

  loadGlobalDefaultPreset() {
    try {
      const saved = globalThis.localStorage?.getItem(DEFAULT_PRESET_STORAGE_KEY);
      return saved && Object.hasOwn(VIEWING_PRESETS, saved) ? saved : null;
    } catch {
      return null;
    }
  }

  saveGlobalDefaultPreset(presetId) {
    this.defaultPresetId = presetId && Object.hasOwn(VIEWING_PRESETS, presetId) ? presetId : null;
    try {
      if (this.defaultPresetId) globalThis.localStorage?.setItem(DEFAULT_PRESET_STORAGE_KEY, this.defaultPresetId);
      else globalThis.localStorage?.removeItem(DEFAULT_PRESET_STORAGE_KEY);
    } catch {
      // Private browsing / storage disabled: keep in-memory only.
    }
    this.syncPresetUi();
  }

  detectMatchingPresetId(state = this.state) {
    for (const [id, preset] of Object.entries(VIEWING_PRESETS)) {
      const p = preset.patch;
      if (state.viewMode !== p.viewMode) continue;
      if (p.aspectMode && state.aspectMode !== p.aspectMode) continue;
      if (p.hfov != null && Math.abs(state.hfov - p.hfov) > 1) continue;
      if (p.paniniD != null && Math.abs((state.paniniD ?? 1) - p.paniniD) > 0.05) continue;
      if (p.paniniSqueeze != null && Math.abs((state.paniniSqueeze ?? 0) - p.paniniSqueeze) > 0.05) continue;
      return id;
    }
    return null;
  }

  syncPresetUi() {
    const matched = this.detectMatchingPresetId(this.state);
    this.activePresetId = matched;
    for (const btn of this.dom.presetButtons || []) {
      btn.setAttribute('aria-pressed', String(btn.dataset.preset === matched));
    }
    if (this.dom.undoPresetBtn) {
      this.dom.undoPresetBtn.disabled = !this.beforePreset;
    }
    if (this.dom.defaultPresetStatus) {
      const def = this.defaultPresetId ? VIEWING_PRESETS[this.defaultPresetId]?.label : null;
      this.dom.defaultPresetStatus.textContent = def ? `新片默认：${def}` : '新片默认：标准';
    }
    if (this.dom.setDefaultPresetBtn) {
      const isCurrentDefault = Boolean(matched && matched === this.defaultPresetId);
      this.dom.setDefaultPresetBtn.textContent = isCurrentDefault ? '取消全局默认' : '设为全局默认';
    }
  }

  applyViewingPreset(presetId) {
    const preset = VIEWING_PRESETS[presetId];
    if (!preset) return;
    if (!this.beforePreset) {
      this.beforePreset = {
        viewMode: this.state.viewMode,
        paniniD: this.state.paniniD,
        paniniSqueeze: this.state.paniniSqueeze,
        hfov: this.state.hfov,
        aspectMode: this.state.aspectMode,
        framingMode: this.state.framingMode,
      };
    }
    this.beforeRawView = null;
    this.applyConfigPatch(preset.patch);
    this.syncPresetUi();
    this.showToast(`已切换预设：${preset.label}（${preset.summary}）`);
  }

  undoViewingPreset() {
    if (!this.beforePreset) return;
    const restore = this.beforePreset;
    this.beforePreset = null;
    this.applyConfigPatch(restore);
    this.syncPresetUi();
    this.showToast('已撤销预设');
  }

  toggleGlobalDefaultPreset() {
    const target = this.activePresetId || this.detectMatchingPresetId(this.state);
    if (!target) {
      this.showToast('请先选择一个预设，再设为全局默认');
      return;
    }
    if (this.defaultPresetId === target) {
      this.saveGlobalDefaultPreset(null);
      this.showToast('已恢复默认开片策略');
    } else {
      this.saveGlobalDefaultPreset(target);
      this.showToast(`已将“${VIEWING_PRESETS[target].label}”设为新片全局默认`);
    }
  }

  /* ---------- Stage 6: Seekbar Preview, On-Demand Thumbnail & Recovery ---------- */

  canUseSeekThumbnail() {
    if (this.previewDegraded || this.errorActive || !this.media?.objectUrl) return false;
    if (!(this.sourceWidth > 0 && this.sourceHeight > 0)) return false;
    // Never open a second hardware decoder for 6K/8K sources or low-memory devices.
    if (this.sourceWidth * this.sourceHeight > THUMBNAIL_MAX_PIXELS) return false;
    if (Number(navigator.deviceMemory) > 0 && Number(navigator.deviceMemory) <= 4) return false;
    return true;
  }

  updateSeekPreview(targetSeconds, duration) {
    const d = this.dom;
    if (!d.seekPreview || !(duration > 0)) return;
    const pct = clamp((targetSeconds / duration) * 100, 10, 90);
    d.seekPreview.style.left = `${pct}%`;
    d.seekPreview.hidden = false;
    if (d.seekPreviewTime) d.seekPreviewTime.textContent = formatTime(targetSeconds);
    const canvas = d.seekThumbCanvas;
    const near = this.findNearbyScrubFrame(targetSeconds);
    if (near && canvas) {
      this.previewPendingTarget = null;
      if (this.previewTimer !== null) {
        clearTimeout(this.previewTimer);
        this.previewTimer = null;
      }
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(near.canvas, 0, 0, canvas.width, canvas.height);
        canvas.hidden = false;
      }
      if (d.seekPreviewNote) d.seekPreviewNote.hidden = true;
      return;
    }
    // Never leave a stale thumbnail visible when scrubbing into an uncached timestamp.
    if (canvas) canvas.hidden = true;
    if (this.canUseSeekThumbnail()) {
      if (d.seekPreviewNote) d.seekPreviewNote.hidden = true;
      this.queuePreviewThumbnail(targetSeconds);
    } else if (d.seekPreviewNote) {
      d.seekPreviewNote.textContent = this.sourceWidth * this.sourceHeight > THUMBNAIL_MAX_PIXELS
        ? '高分辨率仅时间预览' : '仅时间预览';
      d.seekPreviewNote.hidden = false;
    }
  }

  ensurePreviewVideo() {
    if (this.previewVideo && this.previewVideo.dataset.gen === String(this.currentGeneration)) {
      return this.previewVideo;
    }
    this.releasePreviewVideo();
    if (!this.media?.objectUrl) return null;
    const pv = document.createElement('video');
    pv.muted = true;
    pv.playsInline = true;
    pv.preload = 'metadata';
    pv.dataset.gen = String(this.currentGeneration);
    pv.src = this.media.objectUrl;
    pv.addEventListener('seeked', () => this.onPreviewVideoSeeked(pv));
    pv.addEventListener('error', () => this.onPreviewVideoFailure());
    this.previewVideo = pv;
    return pv;
  }

  queuePreviewThumbnail(targetSeconds) {
    this.previewPendingTarget = targetSeconds;
    if (this.previewBusy) return;
    const now = performance.now();
    const wait = Math.max(0, PREVIEW_INTERVAL_MS - (now - this.previewLastAt));
    if (this.previewTimer !== null) return;
    this.previewTimer = setTimeout(() => {
      this.previewTimer = null;
      this.pumpPreviewThumbnail();
    }, wait);
  }

  pumpPreviewThumbnail() {
    if (!this.seekDragging || !this.canUseSeekThumbnail()) {
      this.previewPendingTarget = null;
      return;
    }
    if (this.previewBusy || this.previewPendingTarget === null) return;
    const target = this.previewPendingTarget;
    this.previewPendingTarget = null;
    const pv = this.ensurePreviewVideo();
    if (!pv) return;
    this.previewBusy = true;
    this.previewLastAt = performance.now();
    if (this.previewTimeoutTimer !== null) clearTimeout(this.previewTimeoutTimer);
    this.previewTimeoutTimer = setTimeout(() => {
      this.previewTimeoutTimer = null;
      this.onPreviewVideoFailure();
    }, PREVIEW_TIMEOUT_MS);
    try {
      pv.currentTime = target;
    } catch {
      this.onPreviewVideoFailure();
    }
  }

  onPreviewVideoSeeked(pv) {
    if (pv !== this.previewVideo) return;
    if (this.previewTimeoutTimer !== null) {
      clearTimeout(this.previewTimeoutTimer);
      this.previewTimeoutTimer = null;
    }
    this.previewBusy = false;
    if (!this.seekDragging) return;
    const canvas = this.dom.seekThumbCanvas;
    if (canvas && pv.readyState >= 2 && pv.videoWidth > 0 && pv.videoHeight > 0) {
      const ctx = canvas.getContext('2d');
      if (ctx) {
        const rect = getEyeRect(this.state.layout, this.state.eye);
        const sx = rect.x * pv.videoWidth;
        const sy = rect.y * pv.videoHeight;
        const sw = rect.w * pv.videoWidth;
        const sh = rect.h * pv.videoHeight;
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(pv, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
        canvas.hidden = false;
      }
    }
    if (this.previewPendingTarget !== null) {
      this.queuePreviewThumbnail(this.previewPendingTarget);
    }
  }

  onPreviewVideoFailure() {
    if (this.previewTimeoutTimer !== null) {
      clearTimeout(this.previewTimeoutTimer);
      this.previewTimeoutTimer = null;
    }
    this.previewBusy = false;
    this.previewPendingTarget = null;
    this.previewFailures += 1;
    if (this.previewFailures >= 2) {
      this.previewDegraded = true;
      this.releasePreviewVideo();
      if (this.dom.seekThumbCanvas) this.dom.seekThumbCanvas.hidden = true;
      if (this.dom.seekPreviewNote && this.seekDragging) {
        this.dom.seekPreviewNote.textContent = '解码负载较高，已降级时间预览';
        this.dom.seekPreviewNote.hidden = false;
      }
    }
  }

  cancelSeekPreview() {
    this.previewPendingTarget = null;
    this.previewBusy = false;
    if (this.previewTimer !== null) {
      clearTimeout(this.previewTimer);
      this.previewTimer = null;
    }
    if (this.previewTimeoutTimer !== null) {
      clearTimeout(this.previewTimeoutTimer);
      this.previewTimeoutTimer = null;
    }
    if (this.dom.seekPreview) this.dom.seekPreview.hidden = true;
  }

  releasePreviewVideo() {
    this.cancelSeekPreview();
    if (this.previewVideo) {
      try {
        this.previewVideo.pause();
        this.previewVideo.removeAttribute('src');
        this.previewVideo.load();
      } catch { /* ignore */ }
      this.previewVideo = null;
    }
  }

  beginSeekSettle(targetSeconds, resumeAfter) {
    this.clearSeekSettle();
    const generation = this.currentGeneration;
    this.seekSettleTarget = targetSeconds;
    this.seekSettleBadgeTimer = setTimeout(() => {
      this.seekSettleBadgeTimer = null;
      if (generation !== this.currentGeneration || !this.playerActive || !this.dom.video.seeking) return;
      this.seekSettling = true;
      this.updateBusyUi();
    }, SEEK_SETTLE_BADGE_DELAY_MS);
    this.seekRecoveryTimer = setTimeout(() => {
      this.seekRecoveryTimer = null;
      if (generation !== this.currentGeneration || !this.playerActive || this.errorActive) return;
      if (!this.dom.video.seeking) {
        this.clearSeekSettle();
        return;
      }
      // Decode/seek timeout recovery: re-issue seek cleanly and restore play/pause state.
      const retryTarget = this.seekSettleTarget ?? targetSeconds;
      this.clearSeekSettle();
      this.media.pause();
      this.media.seek(retryTarget);
      this.scheduler?.requestCapture?.();
      if (resumeAfter && !document.hidden) this.media.play();
      this.showToast(`定位到 ${formatTime(retryTarget)} 超时，已自动重试`);
    }, SEEK_RECOVERY_TIMEOUT_MS);
  }

  clearSeekSettle() {
    const wasSettling = this.seekSettling;
    this.seekSettling = false;
    this.seekSettleTarget = null;
    if (this.seekSettleBadgeTimer !== null) {
      clearTimeout(this.seekSettleBadgeTimer);
      this.seekSettleBadgeTimer = null;
    }
    if (this.seekRecoveryTimer !== null) {
      clearTimeout(this.seekRecoveryTimer);
      this.seekRecoveryTimer = null;
    }
    if (wasSettling) this.updateBusyUi();
  }

  hasActiveAbLoop() {
    return Boolean(this.state.abEnabled && this.state.abA !== null
      && this.state.abB !== null && this.state.abB > this.state.abA);
  }

  effectiveNativeLoop() {
    return Boolean(this.state.loop && !this.hasActiveAbLoop());
  }

  setView(patch, { immediate = false } = {}) {
    const next = normalizeView({ ...this.state, ...patch }, this.currentAspect());
    if (Object.hasOwn(patch, 'hfov') && Math.abs(next.hfov - this.state.hfov) > 1e-6) {
      this.clearCinemaPreset();
    }
    this.state.hfov = next.hfov;
    this.state.yaw = next.yaw;
    this.state.pitch = next.pitch;
    this.state.roll = next.roll;
    if (immediate) {
      this.snapSmoothToState();
    } else {
      this.scheduleSmoothing();
    }
    this.syncRenderParams();
    this.syncViewControls();
    if (this.pipelineReady && this.scheduler?.running) this.scheduler.requestRender();
    if (this.debugVisible()) this.updateDebugPanel();
    this.scheduleSave('view');
  }

  extractEyeCalib(source = this.state) {
    const out = {};
    for (const key of EYE_CALIB_KEYS) out[key] = source[key];
    return out;
  }

  runAutoLensCalibration() {
    if (!this.playerActive || this.loading || this.errorActive) return;
    const rect = getEyeRect(this.state.layout, this.state.eye);
    const estimate = estimateLensCalibrationFromVideo(this.dom.video, rect);
    const resEl = this.dom.autoCalibResult;
    const actionsEl = this.dom.autoCalibActions;
    if (!estimate.ok) {
      this.pendingAutoCalib = null;
      if (resEl) {
        resEl.textContent = estimate.reason || '分析失败';
        resEl.hidden = false;
      }
      if (actionsEl) actionsEl.hidden = true;
      return;
    }
    this.pendingAutoCalib = estimate;
    if (resEl) {
      resEl.textContent = `估计圆心 (${estimate.lensCenterX.toFixed(2)}, ${estimate.lensCenterY.toFixed(2)}) · 半径 ${estimate.lensRadius.toFixed(2)} · 置信度 ${Math.round(estimate.confidence * 100)}%。${estimate.note}`;
      resEl.hidden = false;
    }
    if (actionsEl) actionsEl.hidden = false;
  }

  applyPendingAutoCalib() {
    const est = this.pendingAutoCalib;
    if (!est) return;
    this.beforeAutoCalib = this.extractEyeCalib(this.state);
    this.applyConfigPatch({
      lensCenterX: est.lensCenterX,
      lensCenterY: est.lensCenterY,
      lensRadius: est.lensRadius,
    });
    this.showToast('已应用镜头圆域校准，可手动微调或撤销');
  }

  undoAutoCalib() {
    if (!this.beforeAutoCalib) return;
    const restore = this.beforeAutoCalib;
    this.beforeAutoCalib = null;
    this.applyConfigPatch(restore);
    this.showToast('已撤销自动校准');
  }

  copyCurrentEyeCalibToOther() {
    const cur = this.state.eye;
    const other = cur === 'right' ? 'left' : 'right';
    const currentCalib = this.extractEyeCalib(this.state);
    const nextEyeCalib = { ...(this.state.eyeCalib || {}), [cur]: currentCalib, [other]: { ...currentCalib } };
    this.applyConfigPatch({ eyeCalib: nextEyeCalib });
    this.showToast(`已将${cur === 'left' ? '左眼' : '右眼'}校准复制到${other === 'left' ? '左眼' : '右眼'}`);
  }

  applyConfigPatch(patch, { fromCinemaPreset = false } = {}) {
    const prevEye = this.state.eye;
    const nextEye = patch.eye === 'left' || patch.eye === 'right' ? patch.eye : prevEye;
    const effectivePatch = { ...patch };
    const touchedCalib = EYE_CALIB_KEYS.some((k) => Object.hasOwn(patch, k));
    if (nextEye !== prevEye && !Object.hasOwn(patch, 'eyeCalib')) {
      const existingMap = this.state.eyeCalib ? { ...this.state.eyeCalib } : null;
      if (existingMap) {
        existingMap[prevEye] = this.extractEyeCalib(this.state);
        if (existingMap[nextEye]) {
          for (const key of EYE_CALIB_KEYS) {
            if (!Object.hasOwn(effectivePatch, key)) effectivePatch[key] = existingMap[nextEye][key];
          }
        }
        effectivePatch.eyeCalib = existingMap;
      }
    } else if (touchedCalib && !Object.hasOwn(patch, 'eyeCalib')) {
      const existingMap = this.state.eyeCalib ? { ...this.state.eyeCalib } : {};
      const updatedEye = { ...this.extractEyeCalib(this.state) };
      for (const key of EYE_CALIB_KEYS) {
        if (Object.hasOwn(effectivePatch, key)) updatedEye[key] = effectivePatch[key];
      }
      existingMap[nextEye] = updatedEye;
      effectivePatch.eyeCalib = existingMap;
    }
    const next = sanitizeConfig({ ...this.state, ...effectivePatch });
    const view = normalizeView(next, this.currentAspect());
    next.hfov = view.hfov;
    next.yaw = view.yaw;
    next.pitch = view.pitch;
    next.roll = view.roll;
    const aspectChanged = next.aspectMode !== this.state.aspectMode;
    const qualityChanged = next.quality !== this.state.quality;
    if (!fromCinemaPreset && (
      next.viewMode !== this.state.viewMode
      || Math.abs(next.hfov - this.state.hfov) > 1e-6
      || aspectChanged
    )) {
      this.clearCinemaPreset();
    }
    this.state = next;
    this.snapSmoothToState();
    this.syncRenderParams();
    this.syncControls();
    this.updateDetectionUi();
    this.media?.setLoop(this.effectiveNativeLoop());
    this.media?.setMuted(this.loading || this.formalStartPending ? true : this.state.muted);
    this.media?.setPlaybackRate(this.state.playbackRate);
    if (aspectChanged) this.layoutCanvas();
    else if (this.pipelineReady && this.scheduler?.running) this.scheduler.requestRender();
    if (qualityChanged) this.layoutCanvas();
    if (this.debugVisible()) this.updateDebugPanel();
    this.scheduleSave('config');
  }

  setQualityMode(quality) {
    if (!Object.hasOwn(QUALITY_LABELS, quality)) return;
    this.autoStep = 2;
    this.governor = new AutoQualityGovernor(2);
    this.applyConfigPatch({ quality });
  }

  handleViewDrag(dx, dy) {
    if (this.state.viewLocked) return;
    const degPerPixel = this.state.hfov / Math.max(this.viewportWidth, 1) * this.state.sensitivity;
    this.setView({
      yaw: this.state.yaw - dx * degPerPixel,
      pitch: this.state.pitch + dy * degPerPixel,
    });
  }

  handleViewWheel(deltaY) {
    if (this.state.viewLocked) return;
    const factor = Math.exp(clamp(deltaY, -600, 600) * 0.0012);
    this.setView({ hfov: this.state.hfov * factor });
  }

  resetView() {
    this.setView({ yaw: 0, pitch: 0, roll: 0, hfov: 90 }, { immediate: true });
    this.showToast('视角已复位');
  }

  applyFramingMode(mode) {
    const isPortrait = this.dom.stage.clientHeight > this.dom.stage.clientWidth;
    let patch;
    if (mode === 'full-scene') {
      // Maximize preserved scene content; allow clean letterbox/pillarbox.
      patch = {
        framingMode: 'full-scene',
        viewMode: 'cylindrical',
        hfov: 155,
        aspectMode: '1:1',
      };
    } else if (mode === 'immersive') {
      // Fill phone screen with wide low-stretch Panini framing.
      patch = {
        framingMode: 'immersive',
        viewMode: 'panini',
        paniniD: 1,
        paniniSqueeze: 0.15,
        hfov: 125,
        aspectMode: 'fill',
      };
    } else {
      // Smart balance of subject size, visibility and screen utilization.
      patch = {
        framingMode: 'smart',
        viewMode: 'panini',
        paniniD: 1,
        paniniSqueeze: 0,
        hfov: isPortrait ? 115 : 125,
        aspectMode: isPortrait ? '4:3' : '16:9',
      };
    }
    this.beforeRawView = null;
    this.applyConfigPatch(patch);
    this.showToast(`取景模式：${mode === 'full-scene' ? '完整场景' : mode === 'immersive' ? '沉浸全屏' : '智能适配'}`);
  }

  toggleRawSingleEye() {
    if (this.state.viewMode === 'raw' && this.beforeRawView) {
      const restore = this.beforeRawView;
      this.beforeRawView = null;
      this.applyConfigPatch(restore);
      this.showToast('已恢复投影画面');
    } else if (this.state.viewMode !== 'raw') {
      this.beforeRawView = {
        viewMode: this.state.viewMode,
        aspectMode: this.state.aspectMode,
        hfov: this.state.hfov,
      };
      this.applyConfigPatch({ viewMode: 'raw', aspectMode: 'adaptive' });
      this.showToast('正在查看完整单眼原图');
    } else {
      this.applyConfigPatch({ viewMode: 'panini', hfov: 120 });
    }
  }

  cycleQuickAspect() {
    const order = ['adaptive', '16:9', '4:3', '1:1', 'fill'];
    const idx = order.indexOf(this.state.aspectMode);
    const next = order[(idx + 1) % order.length];
    this.applyConfigPatch({ aspectMode: next });
    this.showToast(`显示比例：${ASPECT_LABELS[next] || next}`);
  }

  setMinimapVisible(visible) {
    this.minimapVisible = Boolean(visible);
    if (this.dom.fovMinimapWrap) this.dom.fovMinimapWrap.hidden = !this.minimapVisible;
    if (this.dom.minimapToggle) this.dom.minimapToggle.checked = this.minimapVisible;
    if (this.minimapVisible) this.updateFovMinimap();
  }

  updateFovHud() {
    const d = this.dom;
    const s = this.state;
    const aspect = this.currentAspect();
    const vfov = verticalFovDegrees(s.hfov, aspect, s.viewMode, { paniniD: s.paniniD });
    if (d.fovReadout) {
      d.fovReadout.textContent = s.viewMode === 'raw'
        ? '原始单眼'
        : `H ${Math.round(s.hfov)}° · V ${Math.round(vfov)}°`;
    }
    if (d.rawToggleBtn) {
      const isRaw = s.viewMode === 'raw';
      d.rawToggleBtn.textContent = isRaw ? '退出完整单眼' : '查看完整单眼';
      d.rawToggleBtn.setAttribute('aria-pressed', String(isRaw));
    }
    if (d.quickAspectBtn) {
      d.quickAspectBtn.textContent = `切换比例 · ${ASPECT_LABELS[s.aspectMode] || s.aspectMode}`;
    }
    if (d.framingMetrics) {
      const rect = getEyeRect(s.layout, s.eye);
      const ew = this.sourceWidth ? Math.round(this.sourceWidth * rect.w) : 0;
      const eh = this.sourceHeight ? Math.round(this.sourceHeight * rect.h) : 0;
      const srcStr = this.sourceWidth ? `${this.sourceWidth}×${this.sourceHeight}` : '--';
      const eyeStr = ew ? `${ew}×${eh}` : '--';
      const safeW = this.dom.safeBox?.clientWidth || this.dom.stage?.clientWidth || 0;
      const safeH = this.dom.safeBox?.clientHeight || this.dom.stage?.clientHeight || 0;
      d.framingMetrics.textContent = `源 ${srcStr} · 单眼 ${eyeStr} · 输出 ${aspect.toFixed(2)}:1 · H ${s.hfov.toFixed(0)}° / V ${vfov.toFixed(0)}° · 可用 ${safeW}×${safeH}`;
    }
    if (this.minimapVisible) this.updateFovMinimap();
  }

  updateFovMinimap() {
    const canvas = this.dom.fovMinimap;
    if (!canvas || !this.playerActive || !this.minimapVisible) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#0a1220';
    ctx.fillRect(0, 0, w, h);
    // Subtle 4x4 grid for the single-eye source space.
    ctx.strokeStyle = 'rgba(255,255,255,0.12)';
    ctx.lineWidth = 1;
    for (let i = 1; i < 4; i += 1) {
      ctx.beginPath();
      ctx.moveTo((w * i) / 4, 0);
      ctx.lineTo((w * i) / 4, h);
      ctx.moveTo(0, (h * i) / 4);
      ctx.lineTo(w, (h * i) / 4);
      ctx.stroke();
    }
    const cov = computeViewportCoverage({
      ...this.state,
      yaw: this.smooth.yaw,
      pitch: this.smooth.pitch,
      roll: this.smooth.roll,
      hfov: this.smooth.hfov,
      aspect: this.currentAspect(),
      sourceWidth: this.sourceWidth || 1024,
      sourceHeight: this.sourceHeight || 512,
    }, 10);
    // Draw mapped viewport contour inside the eye frame.
    ctx.strokeStyle = '#5bb0ff';
    ctx.fillStyle = 'rgba(76, 159, 255, 0.22)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    let started = false;
    let prevX = 0;
    for (const pt of cov.perimeter) {
      if (!pt) {
        started = false;
        continue;
      }
      const x = pt[0] * w;
      const y = pt[1] * h;
      if (!started || Math.abs(x - prevX) > w * 0.5) {
        ctx.moveTo(x, y);
        started = true;
      } else {
        ctx.lineTo(x, y);
      }
      prevX = x;
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    if (cov.center) {
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(cov.center[0] * w, cov.center[1] * h, 2.5, 0, Math.PI * 2);
      ctx.fill();
    }
    if (this.dom.fovMinimapLabel) {
      this.dom.fovMinimapLabel.textContent = `覆盖 ${Math.round(cov.sourceCoverage * 100)}%`;
    }
  }

  syncViewControls() {
    const d = this.dom;
    d.hfovRange.max = String(maxHfovForViewMode(this.state.viewMode));
    d.hfovRange.value = String(this.state.hfov);
    d.hfovValue.textContent = `${Math.round(this.state.hfov)}°`;
    d.yawRange.value = String(this.state.yaw);
    d.yawValue.textContent = `${Math.round(this.state.yaw)}°`;
    d.pitchRange.value = String(this.state.pitch);
    d.pitchValue.textContent = `${Math.round(this.state.pitch)}°`;
    d.rollRange.value = String(this.state.roll);
    d.rollValue.textContent = `${Math.round(this.state.roll)}°`;
    this.updateFovHud();
  }

  syncControls() {
    const d = this.dom;
    const s = this.state;
    d.projectionSelect.value = s.projection;
    d.layoutSelect.value = s.layout;
    d.viewModeSelect.value = s.viewMode;
    d.aspectSelect.value = s.aspectMode;
    d.qualitySelect.value = s.quality;
    d.seekMode.value = s.seekMode;
    for (const input of d.eyeInputs) input.checked = input.value === s.eye;
    for (const input of d.framingInputs || []) input.checked = input.value === s.framingMode;
    d.loopToggle.checked = s.loop;
    d.viewLockedToggle.checked = s.viewLocked;
    d.vr180LimitToggle.checked = s.vr180Limit;
    d.lensGroup.hidden = s.projection !== 'fisheye';
    if (d.paniniGroup) d.paniniGroup.hidden = s.viewMode !== 'panini';
    if (d.paniniDRange) d.paniniDRange.value = String(s.paniniD ?? 1);
    if (d.paniniDValue) d.paniniDValue.textContent = (s.paniniD ?? 1).toFixed(2);
    if (d.paniniSqueezeRange) d.paniniSqueezeRange.value = String(s.paniniSqueeze ?? 0);
    if (d.paniniSqueezeValue) d.paniniSqueezeValue.textContent = (s.paniniSqueeze ?? 0).toFixed(2);
    d.speedSelect.value = String(s.playbackRate);
    d.debugToggle.checked = this.debugVisible();

    if (d.eyeCalibNote) {
      d.eyeCalibNote.textContent = `当前校准眼别：${s.eye === 'right' ? '右眼' : '左眼'}（左右眼可分别微调并逐片保存）`;
    }
    if (d.lensModelSelect) d.lensModelSelect.value = s.lensModel || 'equidistant';
    d.lensFovRange.value = String(s.lensFov);
    d.lensFovValue.textContent = `${Math.round(s.lensFov)}°`;
    d.lensCenterXRange.value = String(s.lensCenterX);
    d.lensCenterXValue.textContent = s.lensCenterX.toFixed(2);
    d.lensCenterYRange.value = String(s.lensCenterY);
    d.lensCenterYValue.textContent = s.lensCenterY.toFixed(2);
    d.lensRadiusRange.value = String(s.lensRadius);
    d.lensRadiusValue.textContent = s.lensRadius.toFixed(2);
    if (d.lensCropRange) d.lensCropRange.value = String(s.lensCrop ?? 1);
    if (d.lensCropValue) d.lensCropValue.textContent = (s.lensCrop ?? 1).toFixed(2);
    d.offsetXRange.value = String(s.offsetX);
    d.offsetXValue.textContent = s.offsetX.toFixed(2);
    d.offsetYRange.value = String(s.offsetY);
    d.offsetYValue.textContent = s.offsetY.toFixed(2);
    d.imageRotationRange.value = String(s.imageRotation);
    d.imageRotationValue.textContent = `${Math.round(s.imageRotation)}°`;
    d.sensitivityRange.value = String(s.sensitivity);
    d.sensitivityValue.textContent = `${s.sensitivity.toFixed(2)}×`;
    this.syncViewControls();
    this.syncPresetUi();
    this.updateAbUi();
    this.updatePlaybackUi();
  }

  updateAbUi() {
    const d = this.dom;
    const s = this.state;
    const hasA = Number.isFinite(s.abA) && s.abA !== null;
    const hasB = Number.isFinite(s.abB) && s.abB !== null;
    const valid = hasA && hasB && s.abB > s.abA;
    d.abLoopToggle.disabled = !valid;
    d.abLoopToggle.checked = Boolean(valid && s.abEnabled);
    d.abStatus.textContent = `A ${hasA ? formatTime(s.abA) : '--:--'} · B ${hasB ? formatTime(s.abB) : '--:--'}${valid && s.abEnabled ? ' · 循环中' : ''}`;
    const duration = this.media?.duration || 0;
    const marker = (element, value, exists) => {
      if (!exists || !(duration > 0)) {
        element.hidden = true;
        return;
      }
      element.hidden = false;
      element.style.left = `${clamp(value / duration * 100, 0, 100)}%`;
    };
    marker(d.abMarkerA, s.abA, hasA);
    marker(d.abMarkerB, s.abB, hasB);
  }

  /* ---------- Detection and debug ---------- */

  updateDetectionUi() {
    const d = this.dom;
    const s = this.state;
    const detection = this.detection;
    if (!detection) {
      d.formatBadge.textContent = '识别中…';
      d.formatBadge.dataset.confidence = 'manual';
      return;
    }
    const matches = s.projection === detection.projection
      && s.layout === detection.layout
      && s.eye === (detection.eye || 'left');
    let badge = `${projectionLabel(s.projection)} · ${layoutLabel(s.layout)}`;
    if (!matches) badge += this.formatManual ? ' · 手动' : ' · 有新建议';
    else if (detection.confidence === 'uncertain') badge += ' · 不确定';
    d.formatBadge.textContent = badge;
    d.formatBadge.dataset.confidence = matches
      ? detection.confidence
      : (this.formatManual ? 'manual' : 'uncertain');
    d.formatBadge.title = detection.reasons.join('；') || '当前格式';
    d.detectionConfidence.textContent = matches
      ? confidenceLabel(detection.confidence)
      : (this.formatManual ? '手动覆盖' : '有新建议');
    d.detectionConfidence.dataset.confidence = matches
      ? detection.confidence
      : (this.formatManual ? 'manual' : 'uncertain');
    d.detectionSummary.textContent = `自动建议：${projectionLabel(detection.projection)} · ${layoutLabel(detection.layout)}`;
    d.detectionReasons.textContent = detection.reasons.join('；') || '没有额外线索';
    d.applySuggestionBtn.hidden = matches;
  }

  applyDetectionSuggestion() {
    if (!this.detection) return;
    this.formatManual = false;
    this.applyConfigPatch({
      projection: this.detection.projection,
      layout: this.detection.layout,
      eye: this.detection.eye || 'left',
    });
    this.showToast('已采用自动建议');
  }

  debugVisible() {
    return Boolean(this.dom.debugPanel && !this.dom.debugPanel.hidden);
  }

  setDebugVisible(visible) {
    this.dom.debugPanel.hidden = !visible;
    this.dom.debugToggle.checked = Boolean(visible);
    if (visible) this.updateDebugPanel();
  }

  updateDebugPanel() {
    const dl = this.dom.debugMetrics;
    if (!dl) return;
    if (!this.debugVisible()) return;
    const d = this.dom;
    const s = this.state;
    const r = this.renderer;
    const m = r?.metrics;
    const out = this.outputInfo;
    const source = this.sourceWidth && this.sourceHeight
      ? `${this.sourceWidth}×${this.sourceHeight}` : '不可用';
    const maxTexture = r ? r.maxTextureSize : 0;
    const canvasSize = out
      ? `${d.glCanvas.width}×${d.glCanvas.height}（CSS ${out.cssWidth}×${out.cssHeight}，DPR ${out.targetDpr.toFixed(2)}）`
      : `${d.glCanvas.width}×${d.glCanvas.height}`;
    const qualityText = out
      ? (s.quality === 'auto'
        ? `自动 · ${QUALITY_LABELS[AUTO_QUALITY_STEPS[this.autoStep]]}`
        : QUALITY_LABELS[s.quality])
      : QUALITY_LABELS[s.quality];
    const containerFps = this.probe?.fps;
    const codec = this.probe?.codec
      ? `${this.probe.codec}${this.probe.codecTag ? ` (${this.probe.codecTag})` : ''}`
      : (this.probe?.reason || '不可用（MP4 元数据探测中）');
    const spatialMeta = this.probe?.spatial
      ? `${this.probe.spatial.source}${this.probe.spatial.projection ? ` · ${projectionLabel(this.probe.spatial.projection)}` : ''}${this.probe.spatial.layout ? ` · ${layoutLabel(this.probe.spatial.layout)}` : ''}`
      : '无内嵌空间元数据';
    const sourceFpsText = this.sourceFps
      ? `${this.sourceFps.toFixed(2)} fps（rVFC 帧间隔实测）` : '不可用';
    const droppedText = this.stats.droppedFrames === null
      ? '不可用' : `${this.stats.droppedFrames}（本窗口 +${this.stats.droppedDelta ?? '—'}）`;
    const rows = [
      ['源尺寸', source],
      ['编码（容器探测）', codec],
      ['空间元数据', spatialMeta],
      ['源帧率（容器）', containerFps ? `${containerFps.toFixed(3)} fps` : '不可用'],
      ['源帧率（实测）', sourceFpsText],
      ['渲染 FPS', `${this.stats.fps.toFixed(1)} fps`],
      ['视频新帧', `${this.stats.videoFps.toFixed(1)} fps（${this.stats.videoFpsEstimated
        ? 'rAF 估算，帧计数不可用' : 'rVFC/rAF 帧计数'}）`],
      ['视角重绘', `${this.stats.redrawFps.toFixed(1)} fps（相机/UI 重绘）`],
      ['解码丢帧', droppedText],
      ['Canvas 尺寸', canvasSize],
      ['WebGL 版本', r ? r.glVersion : '不可用'],
      ['纹理上限', maxTexture ? `${maxTexture} px` : '不可用'],
      ['GPU 渲染器', r ? r.rendererName : '不可用'],
      ['投影', `${projectionLabel(s.projection)} · ${layoutLabel(s.layout)} · ${s.eye === 'left' ? '左眼' : '右眼'}`],
      ['观看投影', VIEW_MODE_LABELS[s.viewMode] || s.viewMode],
      ['FOV / 姿态', `H ${s.hfov.toFixed(0)}° / V ${verticalFovDegrees(s.hfov, this.currentAspect(), s.viewMode, { paniniD: s.paniniD }).toFixed(1)}° · yaw ${this.smooth.yaw.toFixed(1)}° pitch ${this.smooth.pitch.toFixed(1)}° roll ${this.smooth.roll.toFixed(1)}°`],
      ['画质', `${qualityText} · 输出 ${out ? `${out.width}×${out.height}` : '不可用'}`],
      ['上传（CPU 提交）', m ? `texImage2D ${m.texImage2DCalls} 次 / texSubImage2D ${m.texSubImage2DCalls} 次 · ${m.frameUploads} 帧 · ${(m.uploadBytes / 1000000).toFixed(1)} MB · EMA ${m.uploadMsEma.toFixed(2)} ms` : '不可用'],
      ['着色器（CPU 提交）', m ? `EMA ${m.renderMsEma.toFixed(2)} ms · ${m.framesRendered} 次绘制` : '不可用'],
      ['GPU 耗时', '不可用（本项目未接入 GPU 计时）'],
      ['纹理资源', m ? `存活 ${m.liveTextures} · 创建 ${m.texturesCreated} · 删除 ${m.texturesDeleted}` : '不可用'],
      ['帧回调', this.scheduler?.hasRVFC ? 'requestVideoFrameCallback' : '不可用，已降级 requestAnimationFrame'],
      ['音频', `${s.muted ? '静音' : '有声'} · ${s.playbackRate}×`],
      ['瓶颈提示（推断）', this.stats.bottleneck],
    ];
    const fragment = document.createDocumentFragment();
    for (const [label, value] of rows) {
      const dt = document.createElement('dt');
      dt.textContent = label;
      const dd = document.createElement('dd');
      dd.textContent = value;
      fragment.append(dt, dd);
    }
    dl.replaceChildren(fragment);
  }

  /* ---------- Canvas sizing and context ---------- */

  queueLayout() {
    if (!this.playerActive || this.layoutRaf !== null) return;
    this.layoutRaf = requestAnimationFrame(() => {
      this.layoutRaf = null;
      this.layoutCanvas();
    });
  }

  layoutCanvas() {
    if (!this.playerActive) return;
    const d = this.dom;
    const stage = d.stage;
    const safe = d.safeBox;
    const stageWidth = stage.clientWidth;
    const stageHeight = stage.clientHeight;
    if (stageWidth < 2 || stageHeight < 2) return;
    const safeWidth = Math.max(1, safe.clientWidth || stageWidth);
    const safeHeight = Math.max(1, safe.clientHeight || stageHeight);
    let cssWidth;
    let cssHeight;
    if (this.state.aspectMode === 'fill') {
      cssWidth = stageWidth;
      cssHeight = stageHeight;
    } else {
      const ratio = ASPECT_RATIOS[this.state.aspectMode];
      if (ratio) {
        const fitted = fitAspect(safeWidth, safeHeight, ratio);
        cssWidth = fitted.width;
        cssHeight = fitted.height;
      } else {
        cssWidth = safeWidth;
        cssHeight = safeHeight;
      }
    }
    cssWidth = Math.max(2, Math.round(cssWidth));
    cssHeight = Math.max(2, Math.round(cssHeight));
    d.viewport.style.width = `${cssWidth}px`;
    d.viewport.style.height = `${cssHeight}px`;
    // Center inside the measured safe box, not the raw stage: notched iPhones
    // have asymmetric top/bottom safe insets, so CSS left/top 50% would drift.
    const centerInSafe = this.state.aspectMode !== 'fill';
    const centerX = centerInSafe ? safe.offsetLeft + safeWidth / 2 : stageWidth / 2;
    const centerY = centerInSafe ? safe.offsetTop + safeHeight / 2 : stageHeight / 2;
    d.viewport.style.left = `${centerX}px`;
    d.viewport.style.top = `${centerY}px`;
    this.viewportWidth = cssWidth;
    this.viewportHeight = cssHeight;
    const out = computeOutputSize(
      cssWidth, cssHeight, window.devicePixelRatio || 1, this.state.quality, this.autoStep,
    );
    this.outputInfo = {
      ...out,
      cssWidth,
      cssHeight,
      aspect: out.width / out.height,
    };
    this.outputAspect = out.width / out.height;
    if (d.glCanvas.width !== out.width || d.glCanvas.height !== out.height) {
      d.glCanvas.width = out.width;
      d.glCanvas.height = out.height;
    }
    const limited = normalizeView(this.state, this.outputAspect);
    let viewChanged = false;
    for (const key of ['hfov', 'yaw', 'pitch', 'roll']) {
      if (limited[key] !== this.state[key]) {
        this.state[key] = limited[key];
        viewChanged = true;
      }
    }
    if (viewChanged) {
      this.snapSmoothToState();
      this.syncViewControls();
    }
    this.syncRenderParams();
    this.updateFovHud();
    if (this.pipelineReady && this.scheduler?.running) this.scheduler.requestRender();
    if (this.debugVisible()) this.updateDebugPanel();
  }

  handleContextLost() {
    if (!this.playerActive) return;
    this.contextLostUi = true;
    this.scheduler.stop();
    this.pipelineActive = false;
    this.stopStatsLoop();
    this.clearAutoHideTimer();
    this.updateBusyUi();
  }

  handleContextRestored() {
    if (!this.playerActive) return;
    this.contextLostUi = false;
    if (!this.sourceWidth || !this.sourceHeight) {
      this.updateBusyUi();
      return;
    }
    if (!this.renderer.sourceFits(this.sourceWidth, this.sourceHeight)) {
      this.textureLimitError = true;
      this.pipelineReady = false;
      this.showTextureLimitError(this.sourceWidth, this.sourceHeight);
      return;
    }
    this.renderer.setSourceSize(this.sourceWidth, this.sourceHeight);
    if (this.pipelineReady && !this.textureLimitError && !this.errorActive) {
      this.startPipeline();
      this.scheduler.requestCapture();
    }
    this.updateBusyUi();
  }

  handleRendererFatal(error) {
    if (!this.playerActive) return;
    this.failPlayback(
      '无法启动画面渲染',
      '此浏览器或设备没有可用的 WebGL2 画面渲染。请更新 Safari / Chrome，或在支持 WebGL2 的设备上打开。',
      `渲染错误：${readableError(error)}`,
      'renderer',
    );
  }

  retryRendering() {
    if (!this.playerActive || !this.currentFile) return;
    if (this.errorKind !== 'renderer-oom' && this.errorKind !== 'renderer-upload') return;
    this.openSelectedFile(this.currentFile, { fromResume: true });
  }

  /**
   * One error path for the first capture and every later rVFC/rAF frame.
   * "no-frame" is a recoverable wait and is intentionally not handled here;
   * texture allocation/upload errors stop the pipeline instead of retrying
   * forever while the video keeps decoding and playing.
   */
  handleUploadFailure(result) {
    if (!result || result.uploaded) return false;
    if (result.reason === 'texture-limit') {
      this.showTextureLimitError(this.dom.video.videoWidth, this.dom.video.videoHeight);
      return true;
    }
    if (result.reason !== 'upload-error') return false;
    if (this.renderer?.contextLost) return true;
    const error = result.error;
    if (result.outOfMemory) {
      this.failPlayback(
        '显存不足，无法继续渲染',
        'WebGL 分配或上传视频纹理时报告显存不足。已暂停播放并释放纹理。请换用较低分辨率的片源，或点击“重试渲染”；降低 Canvas 输出画质不能缩小源视频纹理。',
        `WebGL 错误：${readableError(error)}`,
        'renderer-oom',
      );
    } else {
      this.failPlayback(
        '视频画面渲染失败',
        'WebGL 无法继续上传视频帧。已暂停播放并释放纹理。请点击“重试渲染”；如果仍然失败，请换一个视频。',
        `WebGL 错误：${readableError(error)}`,
        'renderer-upload',
      );
    }
    this.renderer?.releaseSource();
    if (this.debugVisible()) this.updateDebugPanel();
    return true;
  }

  /* ---------- File flow ---------- */

  requestFilePicker(resume = false) {
    this.pendingResume = Boolean(resume);
    this.dom.fileInput.value = '';
    this.dom.fileInput.click();
  }

  handleFileInput() {
    const file = this.dom.fileInput.files?.[0];
    this.dom.fileInput.value = '';
    if (!file) return;
    const resume = this.pendingResume;
    this.pendingResume = false;
    this.openSelectedFile(file, { fromResume: resume });
  }

  showToast(message, { scope = 'auto', duration = 2600 } = {}) {
    const actual = scope === 'auto' ? (this.playerActive ? 'player' : 'home') : scope;
    const element = actual === 'player' ? this.dom.playerToast : this.dom.homeToast;
    if (!element) return;
    if (this.toastTimers[actual]) clearTimeout(this.toastTimers[actual]);
    element.textContent = message;
    element.classList.add('is-visible');
    this.toastTimers[actual] = setTimeout(() => {
      element.classList.remove('is-visible');
      this.toastTimers[actual] = null;
    }, duration);
  }

  showErrorCard(title, message, detail) {
    this.dom.errorTitle.textContent = title;
    this.dom.errorMessage.textContent = message;
    if (detail) {
      this.dom.errorDetail.textContent = detail;
      this.dom.errorDetail.hidden = false;
    } else {
      this.dom.errorDetail.textContent = '';
      this.dom.errorDetail.hidden = true;
    }
    // Only renderer resource failures can be retried without picking a file.
    const retryable = this.errorKind === 'renderer-oom' || this.errorKind === 'renderer-upload';
    this.dom.errorRetryBtn.hidden = !retryable;
    this.dom.errorOverlay.hidden = false;
  }

  failPlayback(title, message, detail, kind) {
    this.errorActive = true;
    this.errorKind = kind || 'media';
    this.loading = false;
    this.buffering = false;
    this.needsPlayGesture = false;
    this.formalStartPending = false;
    this.firstFrameStalled = false;
    this.userPausedBeforeStart = false;
    this.clearFirstFrameStallTimer();
    this.closeRecordIssue();
    this.clearPreplayTimer();
    this.resetSeekDrag();
    this.clearSeekSettle();
    this.releasePreviewVideo();
    this.clearScrubFrames();
    this.gestures?.reset();
    try { this.media?.pause(); } catch { /* not ready */ }
    // The pause event is filtered once errorActive is set, so a fatal render
    // error must release the screen wake lock directly.
    this.releaseWakeLock();
    this.scheduler?.stop();
    this.pipelineActive = false;
    this.stopStatsLoop();
    this.clearAutoHideTimer();
    this.closeSettings({ restoreFocus: false });
    this.setTouchLocked(false, { silent: true });
    this.syncSeekBarDisabled();
    this.updateBusyUi();
    this.showErrorCard(title, message, detail);
    this.updatePlaybackUi();
  }

  handleMediaError(mediaError) {
    const code = mediaError?.code;
    let message;
    if (code === 4) {
      message = '当前浏览器不支持这个容器或视频编码。iPhone 请优先使用 H.264 / HEVC 的 MP4；桌面 Chrome 通常不支持 HEVC。';
    } else if (code === 3) {
      message = '浏览器无法解码这个视频。请尝试 H.264 / HEVC 编码的 MP4，或换一个视频。';
    } else if (code === 2) {
      message = '读取视频文件时出现错误。请确认文件仍可访问，或换一个视频重试。';
    } else if (code === 1) {
      message = '视频加载被中止，请重试或换一个视频。';
    } else {
      message = '无法打开这个视频。请换一个视频，或确认浏览器支持其编码。';
    }
    const detail = code || mediaError?.message
      ? `媒体错误代码：${code ?? '未知'}${mediaError?.message ? ` · ${mediaError.message}` : ''}` : '';
    this.failPlayback('无法播放此视频', message, detail, 'media');
  }

  handlePlaybackError(error, fallbackMessage) {
    this.failPlayback(
      '无法开始播放',
      fallbackMessage || '浏览器未能开始播放此视频。请轻触播放，或换一个视频。',
      `播放错误：${readableError(error)}`,
      'playback',
    );
  }

  handlePlayPrompt() {
    if (!this.playerActive || this.errorActive || this.recordIssue) return;
    if (this.firstFrameStalled && this.formalStartPending) {
      this.retryFirstFrame();
      return;
    }
    if (this.dom.video.ended && !(this.state.abEnabled && this.state.abB)) {
      this.media.seek(0);
    }
    // Retry directly from the click. The browser grants a fresh gesture to
    // this play() call even when the first automatic attempt was rejected.
    this.userPausedBeforeStart = false;
    this.media.play();
  }

  async openSelectedFile(file, { fromResume = false } = {}) {
    if (!isLikelyVideoFile(file)) {
      this.showToast('请选择视频文件（MP4、MOV、WebM、MKV 等）');
      return;
    }
    if (this.playerActive) this.saveRecordNow('switch');
    this.clearSaveTimer();
    this.clearPreplayTimer();
    this.clearFirstFrameStallTimer();
    this.closeRecordIssue();
    // A new opening starts a fresh eligibility epoch. Any late continuation
    // from an older generation can no longer make this file's temporary
    // (muted, initial-view) state eligible for saving.
    this.saveReady = false;
    this.saveReadyGeneration = 0;
    this.autoplayBlocked = false;
    this.formalStartPending = false;
    this.firstFrameStalled = false;
    this.userPausedBeforeStart = false;
    this.autosaveSuppressed = false;
    this.stopPipeline();
    if (this.smoothingRaf !== null) {
      cancelAnimationFrame(this.smoothingRaf);
      this.smoothingRaf = null;
    }
    this.closeSettings({ restoreFocus: false });
    this.setTouchLocked(false, { silent: true });
    if (this.fullscreenMode) this.exitFullscreen();
    this.releaseWakeLock();
    this.errorActive = false;
    this.errorKind = null;
    this.textureLimitError = false;
    this.dom.errorOverlay.hidden = true;
    this.dom.playPrompt.hidden = true;
    this.needsPlayGesture = false;
    this.pipelineReady = false;
    this.pipelineActive = false;
    this.loading = true;
    this.buffering = false;
    this.contextLostUi = false;
    this.sourceWidth = 0;
    this.sourceHeight = 0;
    this.sourceFps = null;
    this.lastMediaTime = null;
    this.probe = null;
    this.probeGeneration = 0;
    this.formatManual = false;
    this.detection = null;
    this.currentRecord = null;
    this.currentIdentity = null;
    this.currentFile = null;
    this.abSeeking = false;
    this.resetSeekDrag();
    this.clearSeekSettle();
    this.releasePreviewVideo();
    this.previewDegraded = false;
    this.previewFailures = 0;
    this.gestures?.reset();
    this.clearScrubFrames();
    this.clearCinemaPreset();
    this.beforePreset = null;
    this.beforeRawView = null;
    this.pendingAutoCalib = null;
    this.beforeAutoCalib = null;
    if (this.dom.autoCalibResult) this.dom.autoCalibResult.hidden = true;
    if (this.dom.autoCalibActions) this.dom.autoCalibActions.hidden = true;
    this.lastAutoSaveAt = 0;
    this.autoStep = 2;
    this.governor = new AutoQualityGovernor(2);
    this.state = { ...DEFAULT_STATE };
    this.snapSmoothToState();
    this.renderer?.releaseSource();
    this.resetStats();

    this.playerActive = true;
    this.showView('player');
    this.layoutCanvas();
    this.dom.fileName.textContent = file.name;
    this.dom.speedSelect.value = String(this.state.playbackRate);
    this.dom.seekBar.disabled = true;
    this.dom.seekBar.value = '0';
    this.updateTimeUi(0);
    this.updateAbUi();
    this.syncControls();
    this.updateDetectionUi();
    this.updateBusyUi();
    this.updatePlaybackUi();
    this.revealControls({ resetTimer: false });

    const generation = this.media.open(file);
    this.currentGeneration = generation;
    this.currentFile = file;
    // Never let a new source briefly inherit the previous file's audio/rate
    // state before its own record has been read. Load muted first: the saved
    // mute choice (and saved progress) is only known after the async record
    // lookup, so playing with sound before that leaks the opening audio.
    this.media.setMuted(true);
    this.media.setPlaybackRate(DEFAULT_STATE.playbackRate);
    this.media.setLoop(DEFAULT_STATE.loop);
    this.media.play();
    this.schedulePreplayPause(generation);

    try {
      const identityPromise = makeFileIdentity(file);
      const metadataPromise = this.media.waitForMetadata(generation);
      // Exactly one MP4 metadata probe task per file open. Never spawn a second
      // probe later in finishResumeStart(); if it resolves after the 400ms gate,
      // refresh detection/UI without disrupting active playback.
      this.probeGeneration = generation;
      const probePromise = probeMp4(file).catch(() => ({
        container: null, codec: null, fps: null, spatial: null, reason: '不可用（探测失败）',
      }));
      let probeTimedOut = false;
      const boundedProbe = Promise.race([
        probePromise,
        new Promise((resolve) => setTimeout(() => {
          probeTimedOut = true;
          resolve(null);
        }, 400)),
      ]);
      const [identity, , earlyProbe] = await Promise.all([identityPromise, metadataPromise, boundedProbe]);
      if (generation !== this.currentGeneration || !this.playerActive) return;
      this.currentIdentity = identity;
      if (earlyProbe) {
        this.probe = earlyProbe;
      } else {
        probePromise.then((result) => {
          if (generation !== this.currentGeneration || !this.playerActive) return;
          this.probe = result;
          this.handleLateProbeResult(generation, file, result);
        });
      }

      const width = this.dom.video.videoWidth;
      const height = this.dom.video.videoHeight;
      this.sourceWidth = Math.max(0, width);
      this.sourceHeight = Math.max(0, height);
      if (!(width > 0 && height > 0)) {
        this.failPlayback(
          '没有可显示的视频画面',
          '这个文件没有可显示的视频轨（可能只有音频或元数据不完整）。请换一个包含 H.264 / HEVC 等视频轨的视频。',
          `视频尺寸：${width}×${height}`,
          'novideo',
        );
        return;
      }
      this.detection = detectFormat({
        name: file.name,
        width,
        height,
        spatial: this.probe?.spatial || null,
      });
      // `null` is a successful "no record" lookup; a thrown read error is a
      // separate state that must preserve the old record and the unknown mute
      // preference. Completely unavailable IndexedDB keeps its previous
      // no-storage playback path instead of blocking playback.
      let record = null;
      let recordReadError = null;
      if (this.storeAvailable && this.store.available) {
        try { record = await this.store.getRecord(identity.id); }
        catch (error) { recordReadError = error; }
        if (generation !== this.currentGeneration || !this.playerActive) return;
      }
      this.applyLoadedRecord(record);
      if (recordReadError) {
        this.showRecordIssue({ kind: 'read', generation, fromResume, error: recordReadError });
        return;
      }
      await this.startWithLoadedRecord(generation, record, { fromResume });
    } catch (error) {
      if (generation !== this.currentGeneration || !this.playerActive) return;
      if (error?.name === 'AbortError') return;
      if (this.errorActive) return;
      if (error?.name === 'NotSupportedError' || error?.code) {
        this.handleMediaError(error);
      } else {
        this.failPlayback(
          '无法读取视频',
          '无法读取这个本地文件。请重新选择文件，并确认浏览器有读取权限。',
          `文件错误：${readableError(error)}`,
          'file',
        );
      }
    }
  }

  handleLateProbeResult(generation, file, result) {
    if (generation !== this.currentGeneration || !this.playerActive) return;
    if (!(this.sourceWidth > 0 && this.sourceHeight > 0)) return;
    const prev = this.detection;
    this.detection = detectFormat({
      name: file.name,
      width: this.sourceWidth,
      height: this.sourceHeight,
      spatial: result?.spatial || null,
    });
    this.updateDetectionUi();
    if (this.debugVisible()) this.updateDebugPanel();
    const differsFromActive = this.state.projection !== this.detection.projection
      || this.state.layout !== this.detection.layout;
    const improved = !prev || prev.projection !== this.detection.projection
      || prev.layout !== this.detection.layout || prev.confidence !== this.detection.confidence;
    if (differsFromActive && improved && !this.formatManual
      && (this.detection.confidence === 'strong' || this.detection.confidence === 'likely')) {
      this.showToast(`已识别内嵌格式：${projectionLabel(this.detection.projection)} · ${layoutLabel(this.detection.layout)}，可在设置一键应用`);
    }
  }

  applyLoadedRecord(record) {
    this.beforeCinema = null;
    this.syncCinemaPresetUi();
    this.currentRecord = record || null;
    if (record) {
      this.state = sanitizeConfig(record.config);
      const isManual = record.formatSource === 'manual' || Boolean(record.manual);
      this.formatManual = isManual;
      // An older auto-guessed record must not permanently lock out a newer
      // reliable detection (e.g. embedded MP4 spatial metadata). Keep all user
      // preferences (progress, mute, view angles, rate) and only upgrade the
      // auto-detected format when the old record was automatic.
      const reliableSuggestion = this.detection
        && !this.detection.conflict
        && (this.detection.confidence === 'strong' || this.detection.confidence === 'likely');
      if (!isManual && reliableSuggestion) {
        this.state.projection = this.detection.projection;
        this.state.layout = this.detection.layout;
        this.state.eye = this.detection.eye || 'left';
      }
    } else {
      this.formatManual = false;
      const defaultPreset = this.defaultPresetId ? VIEWING_PRESETS[this.defaultPresetId]?.patch : null;
      this.state = sanitizeConfig({
        ...DEFAULT_STATE,
        ...(defaultPreset || {}),
        projection: this.detection.projection,
        layout: this.detection.layout,
        eye: this.detection.eye || 'left',
      });
    }
    this.snapSmoothToState();
    this.dom.speedSelect.value = String(this.state.playbackRate);
    this.syncControls();
    this.updateDetectionUi();
    this.updateDurationUi();
  }

  startAtForRecord(record) {
    let startAt = 0;
    if (record) {
      const saved = Number(record.position);
      if (Number.isFinite(saved) && saved > 0.25) {
        const duration = this.media.duration;
        startAt = duration > 0 ? Math.min(saved, Math.max(0, duration - 0.5)) : saved;
      }
    }
    return Math.max(0, startAt);
  }

  async startWithLoadedRecord(generation, record, {
    fromResume = false, startAt = null, explicitRestart = false,
  } = {}) {
    if (generation !== this.currentGeneration || !this.playerActive) return false;
    const target = startAt === null ? this.startAtForRecord(record) : Math.max(0, Number(startAt) || 0);
    const outcome = await this.positionAtStart(generation, target);
    if (generation !== this.currentGeneration || !this.playerActive) return false;
    if (outcome !== 'ok') {
      this.showRecordIssue({
        kind: 'seek', generation, startAt: target, fromResume, explicitRestart, outcome,
      });
      return false;
    }
    this.closeRecordIssue();
    await this.finishResumeStart(generation, { record, startAt: target, fromResume, explicitRestart });
    return true;
  }

  async finishResumeStart(generation, {
    record = null, startAt = 0, fromResume = false, explicitRestart = false,
  } = {}) {
    if (generation !== this.currentGeneration || !this.playerActive) return;
    // Restoring options is safe now. Sound stays muted until the first frame at
    // this confirmed position has actually been uploaded and rendered.
    this.media.setPlaybackRate(this.state.playbackRate);
    this.media.setLoop(this.effectiveNativeLoop());
    this.saveReady = true;
    this.saveReadyGeneration = generation;
    this.formalStartPending = true;
    this.firstFrameStalled = false;
    this.userPausedBeforeStart = false;
    this.clearFirstFrameStallTimer();
    if (!this.autoplayBlocked && this.needsPlayGesture) {
      // "ended" may have fired during the bounded muted pre-roll, not from
      // a user-visible finish. The explicit restart above resets that state.
      this.needsPlayGesture = false;
    }

    const rendererReady = await this.ensureRendererReady();
    if (generation !== this.currentGeneration || !this.playerActive) return;
    if (!rendererReady || !this.renderer) {
      this.failPlayback(
        '无法启动画面渲染',
        '此浏览器或设备没有可用的 WebGL2 画面渲染。请更新 Safari / Chrome，或在支持 WebGL2 的设备上打开。',
        `渲染错误：${readableError(this.rendererFatalError)}`,
        'renderer',
      );
      return;
    }
    const width = this.sourceWidth;
    const height = this.sourceHeight;
    if (this.renderer.contextLost) {
      // A context loss can happen between files. Do not call sourceFits (its
      // max texture size is temporarily 0) and do not report a bogus limit:
      // wait for handleContextRestored to set the texture size and restart.
      this.renderer.setSourceSize(width, height);
      this.pipelineReady = true;
      this.loading = false;
      this.contextLostUi = true;
      this.syncSeekBarDisabled();
      this.updateBusyUi();
      this.updatePlaybackUi();
      return;
    }
    this.renderer.releaseSource();
    const fits = this.renderer.setSourceSize(width, height);
    this.layoutCanvas();
    this.renderer.setSourceSize(width, height);
    if (!fits) {
      this.textureLimitError = true;
      this.pipelineReady = false;
      this.showTextureLimitError(width, height);
      return;
    }
    this.renderer.setSourceSize(width, height);
    this.pipelineReady = true;
    this.updateDurationUi();
    this.updateDetectionUi();
    this.scheduleFirstFrameStallCheck(generation);

    if (this.dom.video.readyState >= 2) {
      this.startPipeline();
    } else if (!this.autoplayBlocked && !this.needsPlayGesture) {
      // Metadata is enough to ask the browser for the first frame. Playback
      // starts muted; maybeFinishFormalStart() applies the saved mute choice
      // only after that correct frame has been uploaded and rendered.
      this.userPausedBeforeStart = false;
      this.media.play();
    }
    this.updatePlaybackUi();
    if (explicitRestart) {
      this.showToast('已从头开始播放');
    } else if (record) {
      this.showToast(fromResume
        ? `已恢复上次播放 · ${formatTime(startAt)}`
        : '已恢复上次进度与画面设置');
    } else if (fromResume) {
      this.showToast('所选文件与上次记录不匹配，已按新文件打开');
    }
  }

  showRecordIssue(issue) {
    this.recordIssue = { ...issue, busy: false };
    this.formalStartPending = false;
    this.firstFrameStalled = false;
    this.userPausedBeforeStart = false;
    this.clearFirstFrameStallTimer();
    this.resetSeekDrag();
    this.media.pause();
    this.media.setMuted(true);
    if (issue.kind === 'read') {
      // The saved mute choice is unknown. Continue safe by default and let
      // the user explicitly opt into a silent restart from zero.
      this.state.muted = true;
      this.syncControls();
    }
    this.loading = true;
    this.syncSeekBarDisabled();
    this.updateBusyUi();
    this.updatePlaybackUi();
    this.updateRecordIssueDialog();
  }

  updateRecordIssueDialog() {
    const issue = this.recordIssue;
    const d = this.dom;
    if (!issue) {
      if (d.recordIssueDialog?.open) d.recordIssueDialog.close();
      return;
    }
    const read = issue.kind === 'read';
    d.recordIssueTitle.textContent = read ? '无法读取本地播放记录' : '无法定位到上次播放位置';
    if (read) {
      d.recordIssueMessage.textContent = '浏览器暂时无法读取上次的播放进度和设置。'
        + '为避免覆盖原记录，当前保持静音并暂不保存。你可以重试读取，或选择静音从头播放。';
    } else {
      const where = formatTime(issue.startAt);
      d.recordIssueMessage.textContent = (issue.outcome === 'timeout'
        ? `等待定位到 ${where} 超时，原记录已保留。`
        : `浏览器未能定位到上次停下的 ${where}，原记录已保留。`)
        + '当前保持静音并暂不保存；可以重试定位，或明确选择从头播放。';
    }
    d.recordIssueRetryBtn.textContent = read ? '重试读取' : '重试定位';
    d.recordIssueContinueBtn.textContent = read ? '静音从头播放' : '从头播放';
    this.setRecordIssueBusy(Boolean(issue.busy));
    if (!d.recordIssueDialog.open) d.recordIssueDialog.showModal();
  }

  closeRecordIssue() {
    this.recordIssue = null;
    this.setRecordIssueBusy(false);
    if (this.dom.recordIssueDialog?.open) this.dom.recordIssueDialog.close();
    this.syncSeekBarDisabled();
  }

  setRecordIssueBusy(busy) {
    if (this.recordIssue) this.recordIssue.busy = Boolean(busy);
    for (const button of [this.dom.recordIssueRetryBtn, this.dom.recordIssueContinueBtn]) {
      if (button) button.disabled = Boolean(busy);
    }
  }

  async retryRecordIssue() {
    const issue = this.recordIssue;
    if (!issue || issue.busy) return;
    const generation = issue.generation;
    if (generation !== this.currentGeneration || !this.playerActive) {
      this.closeRecordIssue();
      return;
    }
    this.setRecordIssueBusy(true);
    try {
      if (issue.kind === 'read') {
        if (!this.storeAvailable || !this.store.available) {
          if (generation !== this.currentGeneration || !this.playerActive) return;
          issue.error = new Error('本地记录不可用');
          this.setRecordIssueBusy(false);
          this.dom.recordIssueMessage.textContent = '当前浏览器无法使用本地记录存储。原记录保持不变；'
            + '可以再次重试，或选择静音从头播放。';
          return;
        }
        let record;
        try {
          record = await this.store.getRecord(this.currentIdentity.id);
        } catch (error) {
          if (generation !== this.currentGeneration || !this.playerActive) return;
          issue.error = error;
          if (this.recordIssue === issue) {
            this.setRecordIssueBusy(false);
            this.dom.recordIssueMessage.textContent = `仍然无法读取上次的播放记录（${readableError(error)}）。`
              + '原记录已保留，当前保持静音并暂不保存。可以再次重试，或选择静音从头播放。';
          }
          return;
        }
        if (generation !== this.currentGeneration || !this.playerActive) return;
        this.applyLoadedRecord(record);
        await this.startWithLoadedRecord(generation, record, { fromResume: issue.fromResume });
      } else {
        await this.startWithLoadedRecord(generation, this.currentRecord, {
          fromResume: issue.fromResume, startAt: issue.startAt, explicitRestart: issue.explicitRestart,
        });
      }
    } finally {
      if (generation === this.currentGeneration && this.playerActive
        && this.recordIssue === issue) {
        this.setRecordIssueBusy(false);
      }
    }
  }

  async continueRecordIssue() {
    const issue = this.recordIssue;
    if (!issue || issue.busy) return;
    const generation = issue.generation;
    if (generation !== this.currentGeneration || !this.playerActive) {
      this.closeRecordIssue();
      return;
    }
    this.closeRecordIssue();
    if (issue.kind === 'read') {
      // Unknown saved mute: continue silently. Starting from zero is only done
      // because the user explicitly chose this option.
      this.state.muted = true;
      this.syncControls();
      await this.startWithLoadedRecord(generation, null, {
        fromResume: false, startAt: 0, explicitRestart: true,
      });
    } else {
      await this.startWithLoadedRecord(generation, this.currentRecord, {
        fromResume: false, startAt: 0, explicitRestart: true,
      });
    }
  }

  schedulePreplayPause(generation) {
    this.clearPreplayTimer();
    this.preplayTimer = setTimeout(() => {
      this.preplayTimer = null;
      if (generation !== this.currentGeneration || !this.playerActive || !this.loading) return;
      if (this.media.playing) this.media.pause();
    }, PREPLAY_LIMIT_MS);
  }

  clearPreplayTimer() {
    if (this.preplayTimer !== null) {
      clearTimeout(this.preplayTimer);
      this.preplayTimer = null;
    }
  }

  async positionAtStart(generation, startAt) {
    const video = this.dom.video;
    const target = Math.max(0, Number(startAt) || 0);
    this.clearPreplayTimer();
    this.media.pause();
    if (generation !== this.currentGeneration || !this.playerActive) return 'superseded';
    const current = Number(video.currentTime) || 0;
    if (!video.seeking && !video.ended && Math.abs(current - target) < 0.01) return 'ok';
    // A rejected resume seek must not silently turn into "start from zero and
    // overwrite the old record". The caller offers retry/from-start explicitly.
    if (!this.media.seek(target)) return 'seek-rejected';
    let timedOut = false;
    await new Promise((resolve) => {
      let timer = null;
      const finish = () => {
        if (timer !== null) clearTimeout(timer);
        timer = null;
        this.media.removeEventListener('seeked', onSeeked);
        this.media.removeEventListener('close', onAborted);
        this.media.removeEventListener('sourcechange', onAborted);
        resolve();
      };
      const onSeeked = (event) => {
        if (event.detail?.generation === generation) finish();
      };
      const onAborted = (event) => {
        if (event.detail?.generation !== generation) finish();
      };
      this.media.addEventListener('seeked', onSeeked);
      this.media.addEventListener('close', onAborted);
      this.media.addEventListener('sourcechange', onAborted);
      timer = setTimeout(() => {
        timedOut = true;
        finish();
      }, SEEK_SETTLE_TIMEOUT_MS);
    });
    if (generation !== this.currentGeneration || !this.playerActive) return 'superseded';
    if (timedOut) return 'timeout';
    if (video.seeking) return 'timeout';
    const actual = Number(video.currentTime) || 0;
    if (!Number.isFinite(actual) || Math.abs(actual - target) > SEEK_POSITION_TOLERANCE) return 'mismatch';
    return 'ok';
  }

  scheduleFirstFrameStallCheck(generation) {
    this.clearFirstFrameStallTimer();
    if (!this.formalStartPending) return;
    this.firstFrameStallTimer = setTimeout(
      () => this.markFirstFrameStalled(generation), FIRST_FRAME_STALL_MS,
    );
  }

  clearFirstFrameStallTimer() {
    if (this.firstFrameStallTimer !== null) {
      clearTimeout(this.firstFrameStallTimer);
      this.firstFrameStallTimer = null;
    }
  }

  markFirstFrameStalled(generation) {
    this.firstFrameStallTimer = null;
    if (generation !== this.currentGeneration || !this.playerActive || this.errorActive) return;
    if (!this.formalStartPending || document.hidden) return;
    if (this.needsPlayGesture || this.autoplayBlocked || this.contextLostUi) return;
    if (this.dom.video.ended) return;
    this.firstFrameStalled = true;
    this.updatePlaybackUi();
    this.updateBusyUi();
  }

  retryFirstFrame() {
    if (!this.playerActive || this.errorActive || !this.formalStartPending) return;
    this.firstFrameStalled = false;
    this.userPausedBeforeStart = false;
    this.updatePlaybackUi();
    const generation = this.currentGeneration;
    // A play() request may be stuck before any decoded picture. Restart it
    // while still muted; the saved mute state is only restored after a frame.
    if (this.media.playing) this.media.pause();
    this.scheduler?.requestCapture?.();
    this.media.play();
    this.scheduleFirstFrameStallCheck(generation);
    this.updateBusyUi();
  }

  maybeFinishFormalStart() {
    if (!this.formalStartPending) return false;
    if (!this.playerActive || this.errorActive || this.autoplayBlocked) return false;
    if (!this.pipelineActive || !this.pipelineReady || this.loading) return false;
    if (this.needsPlayGesture) return false;
    this.formalStartPending = false;
    this.firstFrameStalled = false;
    this.clearFirstFrameStallTimer();
    // The first correct frame has been uploaded and rendered: only now may the
    // saved mute choice unmute the opening audio.
    this.media.setMuted(this.state.muted);
    this.updatePlaybackUi();
    const shouldPlay = !this.media.playing && !this.userPausedBeforeStart;
    this.userPausedBeforeStart = false;
    if (shouldPlay) this.media.play();
    return true;
  }

  showTextureLimitError(width, height) {
    this.pipelineReady = false;
    this.pipelineActive = false;
    this.loading = false;
    this.needsPlayGesture = false;
    const max = this.renderer?.maxTextureSize || 0;
    if (!(max > 0)) {
      this.failPlayback(
        'WebGL 画面暂不可用',
        '图形上下文暂不可用，无法读取源纹理上限。请稍后重试或重新打开视频；如果持续发生，请换用支持 WebGL2 的设备。',
        'MAX_TEXTURE_SIZE 当前未能读取。',
        'renderer',
      );
      return;
    }
    this.failPlayback(
      '源视频超过纹理上限',
      `源视频 ${width}×${height} 超过当前设备的 WebGL2 纹理上限 ${max}。浏览器无法把完整帧上传到 GPU；降低 Canvas 输出画质不会解决源视频上传问题。请换用较低分辨率版本，或在支持更大纹理的设备/浏览器中打开。`,
      '这是源视频纹理尺寸限制，不是输出 Canvas 像素预算。',
      'texture-limit',
    );
    this.pipelineReady = false;
  }

  async goHome({ save = true } = {}) {
    if (!this.playerActive) return;
    if (save && !this.errorActive && !this.autosaveSuppressed) {
      await this.saveRecordNow('home');
    } else {
      this.clearSaveTimer();
    }
    this.clearPreplayTimer();
    this.clearFirstFrameStallTimer();
    this.closeRecordIssue();
    this.saveReady = false;
    this.saveReadyGeneration = 0;
    this.formalStartPending = false;
    this.autoplayBlocked = false;
    this.firstFrameStalled = false;
    this.userPausedBeforeStart = false;
    this.stopPipeline();
    if (this.smoothingRaf !== null) {
      cancelAnimationFrame(this.smoothingRaf);
      this.smoothingRaf = null;
    }
    this.clearAutoHideTimer();
    this.closeSettings({ restoreFocus: false });
    this.setTouchLocked(false, { silent: true });
    if (this.fullscreenMode) this.exitFullscreen();
    this.releaseWakeLock();
    this.media.close();
    this.resetSeekDrag();
    this.clearSeekSettle();
    this.releasePreviewVideo();
    this.clearScrubFrames();
    this.gestures?.reset();
    this.clearCinemaPreset();
    this.beforePreset = null;
    this.beforeRawView = null;
    this.setMinimapVisible(false);
    this.playerActive = false;
    this.loading = false;
    this.buffering = false;
    this.contextLostUi = false;
    this.errorActive = false;
    this.pipelineReady = false;
    this.pipelineActive = false;
    this.currentFile = null;
    this.currentIdentity = null;
    this.currentRecord = null;
    this.detection = null;
    this.probe = null;
    this.renderer?.releaseSource();
    this.dom.errorOverlay.hidden = true;
    this.dom.playPrompt.hidden = true;
    this.dom.bufferingOverlay.hidden = true;
    this.dom.fileName.textContent = '';
    this.showView('home');
    this.updateStorageUi();
    await this.refreshHomeRecord();
    this.dom.openVideoHome.focus({ preventScroll: true });
  }

  /* ---------- Pipeline and frames ---------- */

  resetStats() {
    this.stats = {
      fps: 0,
      videoFps: 0,
      videoFpsEstimated: false,
      redrawFps: 0,
      uploadsPerSecond: 0,
      uploadMsEma: 0,
      renderMsEma: 0,
      droppedFrames: null,
      droppedDelta: null,
      bottleneck: '等待播放数据',
      updatedAt: 0,
    };
    this.statsPrev = null;
    this.videoFrameDeliveries = 0;
  }

  resetMetricsSample() {
    const m = this.renderer?.metrics || {};
    const quality = this.readVideoQuality();
    this.statsPrev = {
      time: performance.now(),
      frames: m.framesRendered || 0,
      uploads: m.frameUploads || 0,
      deliveries: this.videoFrameDeliveries,
      dropped: quality ? quality.droppedVideoFrames : null,
      total: quality ? quality.totalVideoFrames : null,
    };
    this.stats.fps = 0;
    this.stats.videoFps = 0;
    this.stats.redrawFps = 0;
    this.stats.uploadsPerSecond = 0;
  }

  readVideoQuality() {
    try {
      if (typeof this.dom.video.getVideoPlaybackQuality === 'function') {
        const q = this.dom.video.getVideoPlaybackQuality();
        if (q && Number.isFinite(q.droppedVideoFrames) && Number.isFinite(q.totalVideoFrames)) return q;
      }
    } catch {
      // Unavailable on some browsers.
    }
    return null;
  }

  startStatsLoop() {
    if (this.statsInterval !== null) return;
    this.resetMetricsSample();
    this.statsInterval = setInterval(() => this.sampleStats(), 1000);
  }

  stopStatsLoop() {
    if (this.statsInterval !== null) {
      clearInterval(this.statsInterval);
      this.statsInterval = null;
    }
  }

  sampleStats() {
    if (!this.playerActive || !this.renderer || !this.statsPrev) return;
    const m = this.renderer.metrics;
    const now = performance.now();
    const prev = this.statsPrev;
    const dt = Math.max(0.05, (now - prev.time) / 1000);
    const fps = Math.max(0, (m.framesRendered - prev.frames) / dt);
    const uploadsPerSecond = Math.max(0, (m.frameUploads - prev.uploads) / dt);
    // Successful presented-frame deliveries counted by handleVideoFrame()
    // (FRAME_INFO, not pause captures or camera-only draws). Older synthetic
    // samples without the field fall back to their upload delta.
    const deliveryBase = Number.isFinite(prev.deliveries) ? prev.deliveries : prev.uploads;
    const deliveryFps = Math.max(0, (this.videoFrameDeliveries - (Number.isFinite(deliveryBase) ? deliveryBase : 0)) / dt);
    const quality = this.readVideoQuality();
    const droppedFrames = quality ? quality.droppedVideoFrames : null;
    const droppedDelta = quality && prev.dropped !== null
      ? Math.max(0, quality.droppedVideoFrames - prev.dropped) : null;
    // New decoded video frames are counted separately from camera/UI redraws.
    // `fps` stays the raw rendered-frame count; the auto-quality governor only
    // consumes the actual new-frame delivery rate.
    const totalDelta = quality && prev.total !== null
      ? quality.totalVideoFrames - prev.total : null;
    const counterReset = Boolean(quality && prev.total !== null && (
      quality.totalVideoFrames < prev.total
      || (prev.dropped !== null && quality.droppedVideoFrames < prev.dropped)));
    const counterStalled = Boolean(this.scheduler?.frameRateEstimated)
      || (totalDelta === 0 && deliveryFps > 1);
    let videoFps;
    let videoFpsEstimated;
    if (this.scheduler?.hasRVFC) {
      // Native rVFC callbacks are the authoritative presented-frame signal.
      // A stale auxiliary getVideoPlaybackQuality counter must never cap it.
      videoFps = deliveryFps;
      videoFpsEstimated = false;
    } else if (!counterStalled && !counterReset && totalDelta !== null) {
      // The reliable rAF fallback must subtract decoder drops from the new-
      // frame ceiling. Keep uploadsPerSecond independent as the raw upload rate.
      // The +1 fps allowance covers a timing-window boundary sample.
      const newFrameDelta = Math.max(0, totalDelta - (droppedDelta ?? 0));
      videoFps = Math.min(deliveryFps, newFrameDelta / dt + 1);
      videoFpsEstimated = false;
    } else {
      // Missing API, no advancing counter, or a counter reset: keep an
      // estimate for reporting but never drive automatic quality from it.
      videoFps = deliveryFps;
      videoFpsEstimated = true;
    }
    const redrawFps = Math.max(0, fps - videoFps);
    const expectedFps = expectedRenderFps(
      this.probe?.fps || this.sourceFps, this.state.playbackRate, 60,
    );
    let bottleneck = '未发现明显瓶颈（GPU 未计时）';
    if (this.renderer.sourceWidth && !this.renderer.sourceWithinLimit) {
      bottleneck = '源纹理超过 GPU 上限';
    } else if (droppedDelta !== null && droppedDelta > 1) {
      bottleneck = '解码 / 合成丢帧（可测）';
    } else if (m.uploadMsEma > 8) {
      bottleneck = '上传提交较慢（CPU，非 GPU 耗时）';
    } else if (m.renderMsEma > 8) {
      bottleneck = '着色器提交较慢（CPU，非 GPU 耗时）';
    } else if (expectedFps && videoFps > 0 && videoFps < expectedFps * 0.8
      && this.dom.glCanvas.width * this.dom.glCanvas.height > 1500000) {
      bottleneck = '视频新帧低于期望，可能是填充 / GPU（推断）';
    } else if (expectedFps && videoFps > 0 && videoFps < expectedFps * 0.8) {
      bottleneck = '视频新帧低于期望（原因需结合设备）';
    }
    this.stats = {
      fps,
      videoFps,
      videoFpsEstimated,
      redrawFps,
      uploadsPerSecond,
      uploadMsEma: m.uploadMsEma,
      renderMsEma: m.renderMsEma,
      droppedFrames,
      droppedDelta,
      bottleneck,
      updatedAt: now,
    };
    this.statsPrev = {
      time: now,
      frames: m.framesRendered,
      uploads: m.frameUploads,
      deliveries: this.videoFrameDeliveries,
      dropped: droppedFrames,
      total: quality ? quality.totalVideoFrames : null,
    };
    if (!videoFpsEstimated && this.state.quality === 'auto' && this.pipelineActive
      && this.media.playing && expectedFps
      && quality && droppedDelta !== null) {
      const result = this.governor.observe({
        fps: videoFps,
        expectedFps,
        cpuMs: m.renderMsEma,
        droppedDelta,
        uploadMs: m.uploadMsEma,
      });
      if (result.changed) {
        this.autoStep = result.step;
        this.layoutCanvas();
        this.showToast(result.direction === 'down'
          ? `性能偏低，已自动降低输出画质：${QUALITY_LABELS[this.outputInfo.effectiveQuality]}`
          : `帧率稳定，已自动提高输出画质：${QUALITY_LABELS[this.outputInfo.effectiveQuality]}`);
      }
    }
    if (this.debugVisible()) this.updateDebugPanel();
  }

  startPipeline() {
    if (!this.playerActive || !this.pipelineReady || this.textureLimitError
      || this.errorActive || !this.currentFile || document.hidden) return;
    if (this.dom.video.readyState < 2) return;
    this.loading = false;
    this.syncSeekBarDisabled();
    if (!this.pipelineActive) {
      if (this.renderer?.contextLost) return;
      this.pipelineActive = true;
      this.scheduler.start(this.media.playing);
      this.resetMetricsSample();
      this.startStatsLoop();
      if (!this.captureCurrentFrameNow()) this.scheduler.requestCapture();
    } else {
      this.scheduler.setPlaying(this.media.playing);
    }
    this.updateBusyUi();
    this.updatePlaybackUi();
    if (this.formalStartPending) {
      this.scheduleFirstFrameStallCheck(this.currentGeneration);
      // Requesting the first decoded picture must not depend on already having
      // rendered one. Stay muted: maybeFinishFormalStart() applies the saved
      // mute preference only after that frame is uploaded and rendered.
      if (!this.media.playing && !this.autoplayBlocked && !this.needsPlayGesture
        && !this.userPausedBeforeStart) {
        this.media.play();
      }
    }
  }

  stopPipeline() {
    this.scheduler?.stop();
    this.pipelineActive = false;
    this.stopStatsLoop();
  }

  captureCurrentFrameNow() {
    if (!this.playerActive || !this.pipelineReady || !this.pipelineActive || this.textureLimitError
      || this.errorActive || this.renderer?.contextLost) return false;
    if (this.dom.video.readyState < 2) return false;
    if (this.maybeEnforceAB()) return false;
    const result = this.renderer.uploadVideo(this.dom.video, performance.now());
    if (!result.uploaded) {
      this.handleUploadFailure(result);
      return false;
    }
    this.renderNow(performance.now());
    this.maybeFinishFormalStart();
    return true;
  }

  handleVideoFrame(now, metadata, info) {
    if (!this.playerActive || !this.pipelineActive || !this.pipelineReady || this.textureLimitError
      || this.errorActive) return;
    if (this.dom.video.readyState < 2) return;
    if (this.maybeEnforceAB()) return;
    if (metadata) this.observeFrameMetadata(metadata);
    const result = this.renderer.uploadVideo(this.dom.video, now);
    if (!result.uploaded) {
      this.handleUploadFailure(result);
      return;
    }
    this.renderNow(now);
    this.rememberScrubFrame(now, metadata?.mediaTime ?? this.dom.video.currentTime);
    if (!info?.captured) this.videoFrameDeliveries += 1;
    this.maybeFinishFormalStart();
  }

  observeFrameMetadata(metadata) {
    const mediaTime = Number(metadata.mediaTime);
    if (!Number.isFinite(mediaTime)) return;
    if (this.lastMediaTime !== null) {
      const delta = mediaTime - this.lastMediaTime;
      if (delta > 0.005 && delta < 0.25) {
        const instant = clamp(1 / delta, 1, 120);
        this.sourceFps = this.sourceFps === null
          ? instant : this.sourceFps * 0.88 + instant * 0.12;
      }
    }
    this.lastMediaTime = mediaTime;
  }

  renderNow(now = performance.now()) {
    if (!this.renderer || !this.renderer.ready || this.renderer.contextLost || !this.playerActive) return;
    this.syncRenderParams();
    this.renderer.render(this.renderParams, now);
  }

  /* ---------- Playback ---------- */

  updateBusyUi() {
    let text = '';
    if (this.playerActive && !this.errorActive) {
      if (this.loading) text = this.firstFrameStalled ? '还没有显示视频画面' : '正在打开视频…';
      else if (this.contextLostUi) text = '图形上下文恢复中…';
      else if (this.dom.video.seeking && !this.seekDragging) {
        text = this.seekSettling && this.seekSettleTarget !== null
          ? `正在定位到 ${formatTime(this.seekSettleTarget)}…`
          : '正在定位画面…';
      }
      else if (this.buffering && this.media?.playing) text = '缓冲中…';
    }
    if (text) {
      this.dom.bufferingText.textContent = text;
      this.dom.bufferingOverlay.hidden = false;
    } else {
      this.dom.bufferingOverlay.hidden = true;
    }
  }

  updatePlaybackUi() {
    const d = this.dom;
    const playing = Boolean(this.media?.playing);
    setElementHidden(d.playIcon, playing);
    setElementHidden(d.pauseIcon, !playing);
    d.playBtn.setAttribute('aria-label', playing ? '暂停' : '播放');
    d.playBtn.title = playing ? '暂停' : '播放';
    // Until the confirmed first frame is rendered, startup is always silent.
    // Show the actual (forced-muted) state instead of an unmuted preference
    // that has not been applied yet.
    const mutedShown = Boolean(this.loading || this.formalStartPending || this.state.muted);
    setElementHidden(d.muteIcon, !mutedShown);
    setElementHidden(d.volumeIcon, mutedShown);
    d.muteBtn.setAttribute('aria-label', mutedShown ? '取消静音' : '静音');
    d.muteBtn.setAttribute('aria-pressed', String(mutedShown));
    d.speedSelect.value = String(this.state.playbackRate);
    d.lockBtn.setAttribute('aria-pressed', String(this.touchLocked));
    d.lockBadge.hidden = !this.touchLocked;
    d.stage.classList.toggle('is-touch-locked', this.touchLocked);
    // Waiting for a user gesture and waiting for the first decoded frame are
    // independent. The prompt must stay reachable while loading is still
    // true, otherwise a rejected autoplay with only metadata available has
    // no playable control at all.
    const stalledRetry = Boolean(this.firstFrameStalled && this.formalStartPending
      && !this.needsPlayGesture);
    const promptVisible = Boolean(this.needsPlayGesture || stalledRetry)
      && !this.errorActive && !this.touchLocked && this.playerActive && !this.contextLostUi;
    d.playPrompt.hidden = !promptVisible;
    if (promptVisible) {
      if (stalledRetry) {
        if (d.playPromptLabel) d.playPromptLabel.textContent = '重试取帧';
        d.playPrompt.setAttribute('aria-label', '重新尝试获取视频画面');
      } else {
        const replay = this.dom.video.ended;
        if (d.playPromptLabel) d.playPromptLabel.textContent = replay ? '重新播放' : '轻触播放';
        d.playPrompt.setAttribute('aria-label', replay ? '重新播放' : '开始播放');
      }
    }
    this.updateFullscreenUi();
  }

  async togglePlayback() {
    if (!this.playerActive || this.errorActive || this.textureLimitError || this.recordIssue) return;
    // After an autoplay rejection the gesture prompt is the only way to get a
    // fresh user activation, so allow this retry even while the first frame
    // is still being awaited.
    if (this.loading && !this.needsPlayGesture && !this.formalStartPending
      && !this.firstFrameStalled) return;
    this.revealControls();
    if (this.media.playing) {
      if (this.formalStartPending) this.userPausedBeforeStart = true;
      this.media.pause();
    } else {
      this.userPausedBeforeStart = false;
      if (this.dom.video.ended && !(this.state.abEnabled && this.state.abB !== null)) {
        this.media.seek(0);
      }
      if (this.state.abEnabled) this.maybeEnforceAB(true);
      this.media.play();
    }
  }

  seekBy(seconds) {
    if (!this.playerActive || this.loading || this.errorActive) return;
    const duration = this.media.duration;
    if (!(duration > 0)) {
      this.showToast('视频尚未就绪');
      return;
    }
    this.media.seekBy(seconds);
    this.revealControls();
  }

  syncSeekBarDisabled() {
    const duration = this.media?.duration || 0;
    this.dom.seekBar.disabled = !(duration > 0) || this.loading || this.errorActive || Boolean(this.recordIssue);
  }

  updateDurationUi() {
    const duration = this.media?.duration || 0;
    this.syncSeekBarDisabled();
    this.dom.seekBar.max = String(Math.max(duration, 0.001));
    this.dom.duration.textContent = duration > 0 ? formatTime(duration) : '00:00';
    this.updateTimeUi();
    this.updateAbUi();
  }

  updateTimeUi(overrideTime) {
    if (this.seekDragging && this.dragTarget != null) overrideTime = this.dragTarget;
    const d = this.dom;
    const duration = this.media?.duration || 0;
    const current = Number.isFinite(Number(overrideTime))
      ? Number(overrideTime)
      : (Number(this.dom.video.currentTime) || 0);
    const safeCurrent = clamp(current, 0, duration > 0 ? duration : Math.max(0, current));
    const percent = duration > 0 ? clamp(safeCurrent / duration * 100, 0, 100) : 0;
    d.timelineFill.style.width = `${percent}%`;
    // Focus alone must not freeze the thumb: only an active pointer drag owns
    // the slider value. Keyboard input still works via the change handler.
    if (!this.seekDragging) {
      d.seekBar.value = String(safeCurrent);
    }
    d.currentTime.textContent = formatTime(safeCurrent);
    d.seekBar.setAttribute('aria-valuetext', `${formatTime(safeCurrent)} / ${formatTime(duration)}`);
  }

  setPlaybackRate(rate) {
    const value = PLAYBACK_RATES.includes(Number(rate)) ? Number(rate) : 1;
    this.state.playbackRate = value;
    this.media.setPlaybackRate(value);
    if (this.pipelineActive) this.resetMetricsSample();
    this.dom.speedSelect.value = String(value);
    this.scheduleSave('rate');
    this.showToast(`播放速度 ${value}×`);
  }

  toggleMute() {
    this.state.muted = !this.state.muted;
    // Keep the forced mute during startup; maybeFinishFormalStart() applies
    // the user's choice after the first confirmed frame exists.
    const forcedMuted = this.loading || this.formalStartPending;
    this.media.setMuted(forcedMuted ? true : this.state.muted);
    this.updatePlaybackUi();
    this.scheduleSave('mute');
    this.showToast(this.state.muted ? '已静音' : '已取消静音');
  }

  setPointA() {
    if (!this.playerActive || this.loading) return;
    const t = Number(this.dom.video.currentTime) || 0;
    const patch = { abA: t };
    if (this.state.abB !== null && this.state.abB <= t) {
      patch.abB = null;
      patch.abEnabled = false;
      this.showToast(`A 点设为 ${formatTime(t)}；已清除早于 A 的 B 点`);
    } else {
      this.showToast(`A 点设为 ${formatTime(t)}`);
    }
    this.applyConfigPatch(patch);
  }

  setPointB() {
    if (!this.playerActive || this.loading) return;
    const duration = this.media.duration;
    if (!(duration > 0)) {
      this.showToast('视频尚未就绪');
      return;
    }
    if (this.state.abA === null) {
      this.showToast('请先设置 A 点');
      return;
    }
    const t = Math.min(Number(this.dom.video.currentTime) || 0, Math.max(0, duration - 0.05));
    if (!(t > this.state.abA + 0.15)) {
      this.showToast('B 点需要晚于 A 点');
      return;
    }
    this.applyConfigPatch({ abB: t, abEnabled: true });
    this.showToast(`AB 循环已开启 · ${formatTime(this.state.abA)} → ${formatTime(t)}`);
  }

  clearAB() {
    this.applyConfigPatch({ abA: null, abB: null, abEnabled: false });
    this.showToast('已清除 A / B 点');
  }

  setAbEnabled(enabled) {
    if (!enabled) {
      this.applyConfigPatch({ abEnabled: false });
      return;
    }
    if (this.state.abA === null || this.state.abB === null || this.state.abB <= this.state.abA) {
      this.applyConfigPatch({ abEnabled: false });
      this.showToast('请先设置有效的 A、B 点');
      return;
    }
    this.applyConfigPatch({ abEnabled: true });
    this.showToast('AB 区间循环已开启');
  }

  maybeEnforceAB(force = false) {
    if (!this.state.abEnabled || this.state.abA === null || this.state.abB === null) return false;
    if (!(this.state.abB > this.state.abA)) return false;
    if (!force && !this.media.playing) return false;
    if (this.abSeeking) return true;
    const t = Number(this.dom.video.currentTime) || 0;
    if (t >= this.state.abB - 0.035) {
      this.abSeeking = true;
      if (!this.media.seek(this.state.abA)) this.abSeeking = false;
      return true;
    }
    return false;
  }

  /* ---------- Media events ---------- */

  isCurrentEvent(event) {
    return this.playerActive && event?.detail?.generation === this.currentGeneration;
  }

  onMediaEvent(type, event) {
    if (!this.isCurrentEvent(event)) return;
    if (this.errorActive && type !== 'error') return;
    const video = this.dom.video;
    switch (type) {
      case 'loadedmetadata':
      case 'durationchange':
        this.updateDurationUi();
        break;
      case 'loadeddata':
      case 'canplay':
        this.buffering = false;
        if (this.pipelineReady && !this.textureLimitError && !this.errorActive) {
          this.startPipeline();
        }
        this.updatePlaybackUi();
        this.updateBusyUi();
        break;
      case 'play':
        this.needsPlayGesture = false;
        this.autoplayBlocked = false;
        if (this.formalStartPending) this.scheduleFirstFrameStallCheck(this.currentGeneration);
        if (this.state.abEnabled && this.maybeEnforceAB(true)) {
          // Seeking to A before the first frame of this play attempt.
        }
        if (this.pipelineReady && !this.textureLimitError && !this.errorActive) {
          this.startPipeline();
          this.scheduler.setPlaying(true);
          this.resetMetricsSample();
        }
        this.updatePlaybackUi();
        this.revealControls();
        this.scheduleHide();
        this.acquireWakeLock();
        break;
      case 'playing':
        this.buffering = false;
        this.needsPlayGesture = false;
        this.updatePlaybackUi();
        this.updateBusyUi();
        break;
      case 'pause':
        if (this.pipelineActive) this.scheduler.setPlaying(false);
        this.clearAutoHideTimer();
        this.revealControls({ resetTimer: false });
        this.releaseWakeLock();
        this.updatePlaybackUi();
        this.saveRecordNow('pause');
        break;
      case 'waiting':
        if (this.media.playing && !this.loading) {
          this.buffering = true;
          this.updateBusyUi();
        }
        break;
      case 'timeupdate':
        if (!this.maybeEnforceAB()) this.updateTimeUi();
        if (performance.now() - this.lastAutoSaveAt > 2500) {
          this.lastAutoSaveAt = performance.now();
          this.scheduleSave('time');
        }
        break;
      case 'seeking':
        this.updateBusyUi();
        this.lastMediaTime = null;
        if (this.needsPlayGesture && !this.autoplayBlocked && !video.ended) {
          this.needsPlayGesture = false;
          this.updatePlaybackUi();
        }
        break;
      case 'seeked':
        this.abSeeking = false;
        this.buffering = false;
        this.lastMediaTime = null;
        this.clearSeekSettle();
        if (this.needsPlayGesture && !this.autoplayBlocked && !video.ended) {
          this.needsPlayGesture = false;
        }
        this.updateTimeUi();
        this.updateBusyUi();
        this.updatePlaybackUi();
        if (this.pipelineActive && !this.media.playing) {
          if (!this.captureCurrentFrameNow()) this.scheduler.requestCapture();
        }
        this.scheduleSave('seek');
        break;
      case 'ended':
        if (this.state.abEnabled && this.state.abA !== null && this.state.abB !== null
          && this.state.abB > this.state.abA) {
          this.abSeeking = false;
          this.media.seek(this.state.abA);
          this.media.play();
        } else if (this.state.loop) {
          this.needsPlayGesture = false;
          this.media.seek(0);
          this.media.play();
        } else {
          this.needsPlayGesture = true;
          this.revealControls({ resetTimer: false });
          this.clearAutoHideTimer();
          this.updatePlaybackUi();
          this.saveRecordNow('ended');
        }
        break;
      case 'error':
        if (video.error) this.handleMediaError(video.error);
        break;
      case 'ratechange':
        if (PLAYBACK_RATES.includes(video.playbackRate)
          && this.state.playbackRate !== video.playbackRate) {
          this.state.playbackRate = video.playbackRate;
          this.dom.speedSelect.value = String(video.playbackRate);
        }
        break;
      case 'volumechange':
        if (!this.loading && !this.formalStartPending && this.state.muted !== video.muted) {
          this.state.muted = video.muted;
          this.updatePlaybackUi();
        }
        break;
      case 'stalled':
        if (this.media.playing && !this.loading) {
          this.buffering = true;
          this.updateBusyUi();
        }
        break;
      default:
        break;
    }
  }

  async acquireWakeLock() {
    if (!('wakeLock' in navigator) || document.hidden || this.wakeLock
      || this.errorActive || !this.playerActive || !this.media.playing) return;
    const generation = this.currentGeneration;
    if (this.wakeLockPending.has(generation)) return;
    this.wakeLockPending.add(generation);
    this.wakeLockRequestPending = true;
    let requestSucceeded = false;
    try {
      const lock = await navigator.wakeLock.request('screen');
      requestSucceeded = true;
      // The request is asynchronous: the file may have changed, playback may
      // have paused or a fatal error may have arrived while it was pending.
      // Never keep a late lock in those cases.
      const stillWanted = this.playerActive && generation === this.currentGeneration
        && !document.hidden && this.media.playing && !this.errorActive && !this.wakeLock;
      if (!stillWanted) {
        try { await lock.release(); } catch { /* already released */ }
        return;
      }
      this.wakeLock = lock;
      lock.addEventListener('release', () => {
        if (this.wakeLock === lock) this.wakeLock = null;
      });
    } catch {
      // Wake Lock is an optional enhancement.
    } finally {
      this.wakeLockPending.delete(generation);
      this.wakeLockRequestPending = this.wakeLockPending.size > 0;
      // A successful request for an older clip was released above. Re-check
      // the current clip after the request settles so a pending old request
      // cannot starve the new clip's wake lock. Permission rejection is never
      // retried here, so denial cannot become an infinite loop.
      if (requestSucceeded && this.playerActive && !document.hidden && this.media.playing
        && !this.errorActive && !this.wakeLock) {
        this.acquireWakeLock();
      }
    }
  }

  releaseWakeLock() {
    if (this.wakeLock) {
      try { this.wakeLock.release(); } catch { /* already released */ }
      this.wakeLock = null;
    }
  }

  handleVisibilityChange() {
    if (!this.playerActive) return;
    if (document.hidden) {
      this.resetSeekDrag({ syncUi: true });
      this.gestures?.reset();
      this.sourceIsPlayingBeforeHidden = this.media.playing;
      this.saveRecordNow('hidden');
      this.scheduler.stop();
      this.pipelineActive = false;
      this.stopStatsLoop();
      this.clearAutoHideTimer();
      this.releaseWakeLock();
    } else {
      this.resumeFromForeground();
    }
  }

  resumeFromForeground() {
    if (!this.playerActive || document.hidden) return;
    this.contextLostUi = this.renderer?.contextLost ? true : false;
    this.updateBusyUi();
    if (this.pipelineReady && !this.textureLimitError && !this.errorActive
      && !this.renderer?.contextLost) {
      this.startPipeline();
      this.scheduler.requestCapture();
      if (this.formalStartPending && !this.firstFrameStalled && !this.userPausedBeforeStart) {
        this.scheduleFirstFrameStallCheck(this.currentGeneration);
      }
    }
    this.updatePlaybackUi();
    this.revealControls();
    if (this.media.playing) this.acquireWakeLock();
  }

  /* ---------- Controls, drawer, lock, keyboard ---------- */

  revealControls({ resetTimer = true } = {}) {
    if (!this.playerActive || this.touchLocked) return;
    this.dom.stage.classList.remove('controls-hidden');
    this.clearAutoHideTimer();
    if (!this.seekDragging && resetTimer && this.media?.playing && !this.drawerOpen && !this.errorActive) {
      this.hideTimer = setTimeout(() => {
        this.hideTimer = null;
        if (this.playerActive && this.media.playing && !this.drawerOpen
          && !this.touchLocked && !this.errorActive) {
          this.dom.stage.classList.add('controls-hidden');
        }
      }, 3000);
    }
  }

  scheduleHide() {
    if (this.seekDragging) return;
    this.clearAutoHideTimer();
    if (!this.playerActive || !this.media.playing || this.drawerOpen
      || this.touchLocked || this.errorActive) return;
    this.hideTimer = setTimeout(() => {
      this.hideTimer = null;
      if (this.playerActive && this.media.playing && !this.drawerOpen
        && !this.touchLocked && !this.errorActive) {
        this.dom.stage.classList.add('controls-hidden');
      }
    }, 3000);
  }

  clearAutoHideTimer() {
    if (this.hideTimer !== null) {
      clearTimeout(this.hideTimer);
      this.hideTimer = null;
    }
  }

  openSettings({ focus = 'close' } = {}) {
    if (!this.playerActive || this.loading || this.errorActive || this.touchLocked) return;
    if (this.drawerOpen) {
      if (focus === 'format') this.dom.settingsScroll.scrollTop = 0;
      return;
    }
    this.drawerOpen = true;
    this.gestures?.reset();
    this.lastFocusBeforeDrawer = document.activeElement instanceof HTMLElement
      ? document.activeElement : null;
    this.clearAutoHideTimer();
    this.dom.stage.classList.remove('controls-hidden');
    this.dom.stage.classList.add('drawer-open');
    this.dom.settingsDrawer.classList.add('is-open');
    this.dom.settingsDrawer.removeAttribute('inert');
    this.dom.settingsDrawer.setAttribute('aria-hidden', 'false');
    this.dom.drawerScrim.classList.add('is-open');
    this.dom.drawerScrim.setAttribute('aria-hidden', 'false');
    this.dom.settingsBtn.setAttribute('aria-expanded', 'true');
    if (focus === 'format') this.dom.settingsScroll.scrollTop = 0;
    const target = focus === 'format' ? this.dom.projectionSelect : this.dom.closeSettingsBtn;
    requestAnimationFrame(() => {
      if (this.drawerOpen) target.focus({ preventScroll: true });
    });
  }

  closeSettings({ restoreFocus = true } = {}) {
    if (!this.drawerOpen) return;
    this.drawerOpen = false;
    this.dom.settingsDrawer.classList.remove('is-open');
    this.dom.settingsDrawer.setAttribute('inert', '');
    this.dom.settingsDrawer.setAttribute('aria-hidden', 'true');
    this.dom.drawerScrim.classList.remove('is-open');
    this.dom.drawerScrim.setAttribute('aria-hidden', 'true');
    this.dom.stage.classList.remove('drawer-open');
    this.dom.settingsBtn.setAttribute('aria-expanded', 'false');
    const previous = this.lastFocusBeforeDrawer;
    this.lastFocusBeforeDrawer = null;
    if (restoreFocus && this.playerActive) {
      if (previous && previous.isConnected && previous !== document.body) {
        previous.focus({ preventScroll: true });
      } else {
        this.dom.viewport.focus({ preventScroll: true });
      }
    }
    if (this.media?.playing) this.scheduleHide();
  }

  setTouchLocked(locked, { silent = false } = {}) {
    if (locked && (!this.playerActive || this.loading || this.errorActive)) return;
    this.touchLocked = Boolean(locked);
    this.dom.lockBadge.hidden = !this.touchLocked;
    this.dom.lockBtn.setAttribute('aria-pressed', String(this.touchLocked));
    this.dom.stage.classList.toggle('is-touch-locked', this.touchLocked);
    if (this.touchLocked) {
      this.gestures?.reset();
      this.closeSettings({ restoreFocus: false });
      this.clearAutoHideTimer();
      this.dom.stage.classList.add('controls-hidden');
      if (!silent) this.showToast('触控已锁定；点按顶部“解锁”恢复');
    } else if (!silent) {
      this.dom.stage.classList.remove('controls-hidden');
      this.revealControls();
    }
    this.updateFullscreenUi();
  }

  showLockedHint() {
    const now = performance.now();
    if (now - this.lastLockedHintAt < 1400) return;
    this.lastLockedHintAt = now;
    this.showToast('视角已锁定，请先在设置中关闭“视角锁定”');
  }

  handleKeydown(event) {
    if (!this.playerActive) return;
    if (event.key === 'Escape') {
      if (this.drawerOpen) {
        event.preventDefault();
        this.closeSettings();
        return;
      }
      if (this.touchLocked) {
        event.preventDefault();
        this.setTouchLocked(false);
        return;
      }
      if (this.pseudoFullscreen) {
        event.preventDefault();
        this.exitFullscreen();
      }
      return;
    }
    if (this.drawerOpen) {
      if (event.key === 'Tab') this.trapDrawerFocus(event);
      return;
    }
    if (this.recordIssue || this.errorActive || this.touchLocked
      || (this.loading && !this.needsPlayGesture && !this.formalStartPending && !this.firstFrameStalled)) return;
    const target = event.target;
    if (target instanceof Element
      && target.closest('input, select, textarea, [contenteditable="true"]')) return;
    const key = event.key;
    if (key === 'ArrowLeft' || key === 'ArrowRight' || key === 'ArrowUp' || key === 'ArrowDown') {
      event.preventDefault();
      if (this.state.viewLocked) {
        this.showLockedHint();
        return;
      }
      const step = event.shiftKey ? 10 : 3;
      const patch = {};
      if (key === 'ArrowLeft') patch.yaw = this.state.yaw - step;
      else if (key === 'ArrowRight') patch.yaw = this.state.yaw + step;
      else if (key === 'ArrowUp') patch.pitch = this.state.pitch + step;
      else patch.pitch = this.state.pitch - step;
      this.setView(patch);
      this.revealControls();
      return;
    }
    if (key === '+' || key === '=' || key === '-' || key === '_') {
      event.preventDefault();
      if (this.state.viewLocked) {
        this.showLockedHint();
        return;
      }
      this.setView({ hfov: this.state.hfov + (key === '+' || key === '=' ? -5 : 5) });
      this.revealControls();
      return;
    }
    if (event.code === 'Space') {
      if (target instanceof Element && target.closest('button, a')) return;
      event.preventDefault();
      this.togglePlayback();
    }
  }

  trapDrawerFocus(event) {
    const drawer = this.dom.settingsDrawer;
    const focusable = [...drawer.querySelectorAll(
      'button:not([disabled]), select:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])',
    )].filter((element) => element.getClientRects().length > 0 && !element.closest('[hidden]'));
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    const active = document.activeElement;
    if (event.shiftKey) {
      if (active === first || !drawer.contains(active)) {
        event.preventDefault();
        last.focus();
      }
    } else if (active === last || !drawer.contains(active)) {
      event.preventDefault();
      first.focus();
    }
  }

  /* ---------- Fullscreen ---------- */

  fullscreenRequestApi() {
    const stage = this.dom.stage;
    const request = stage.requestFullscreen || stage.webkitRequestFullscreen;
    const enabled = document.fullscreenEnabled ?? document.webkitFullscreenEnabled ?? true;
    return request && enabled ? request.bind(stage) : null;
  }

  isNativeContainerFullscreen() {
    return document.fullscreenElement === this.dom.stage
      || document.webkitFullscreenElement === this.dom.stage;
  }

  fullscreenActive() {
    return this.pseudoFullscreen || this.isNativeContainerFullscreen();
  }

  async toggleFullscreen() {
    if (!this.playerActive) return;
    if (this.pseudoFullscreen) {
      this.exitFullscreen();
      return;
    }
    if (this.isNativeContainerFullscreen()) {
      await this.exitFullscreen();
      return;
    }
    const request = this.fullscreenRequestApi();
    if (request) {
      try {
        await request();
        this.nativeFullscreen = this.isNativeContainerFullscreen();
        if (this.nativeFullscreen) {
          this.fullscreenMode = 'native';
          this.updateFullscreenUi();
          this.queueLayout();
          this.revealControls();
          return;
        }
      } catch {
        // Fall through to the CSS viewport fallback on unsupported iPhone Safari.
      }
    }
    this.enterPseudoFullscreen();
  }

  enterPseudoFullscreen() {
    this.pseudoFullscreen = true;
    this.fullscreenMode = 'pseudo';
    this.dom.stage.classList.add('pseudo-fullscreen');
    this.updateFullscreenUi();
    this.showToast('容器全屏不可用，已用页面铺满可用视口');
    this.queueLayout();
    this.revealControls();
  }

  async exitFullscreen() {
    if (this.pseudoFullscreen) {
      this.pseudoFullscreen = false;
      this.dom.stage.classList.remove('pseudo-fullscreen');
    } else if (this.isNativeContainerFullscreen()) {
      try {
        const exit = document.exitFullscreen || document.webkitExitFullscreen;
        if (exit) await exit.call(document);
      } catch { /* browser may already be exiting */ }
    }
    this.fullscreenMode = null;
    this.nativeFullscreen = false;
    this.updateFullscreenUi();
    this.queueLayout();
  }

  syncFullscreenState() {
    this.nativeFullscreen = this.isNativeContainerFullscreen();
    this.fullscreenMode = this.nativeFullscreen ? 'native' : (this.pseudoFullscreen ? 'pseudo' : null);
    this.updateFullscreenUi();
    this.queueLayout();
    if (this.playerActive) this.revealControls();
  }

  updateFullscreenUi() {
    const active = this.fullscreenActive();
    setElementHidden(this.dom.fullscreenIcon, active);
    setElementHidden(this.dom.exitFullscreenIcon, !active);
    this.dom.fullscreenBtn.setAttribute('aria-pressed', String(active));
    this.dom.fullscreenBtn.setAttribute('aria-label', active ? '退出全屏' : '进入全屏');
    this.dom.fullscreenBtn.title = active ? '退出全屏' : '全屏';
  }

  /* ---------- Records and storage ---------- */

  canSaveCurrent() {
    return Boolean(this.playerActive && this.currentIdentity && this.saveReady
      && this.saveReadyGeneration === this.currentGeneration && !this.autosaveSuppressed);
  }

  scheduleSave(reason = 'config') {
    if (!this.canSaveCurrent()) return;
    if (reason === 'time') this.lastAutoSaveAt = performance.now();
    this.clearSaveTimer();
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.saveRecordNow(reason);
    }, 360);
  }

  clearSaveTimer() {
    if (this.saveTimer !== null) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
  }

  async saveRecordNow(reason = 'manual') {
    this.clearSaveTimer();
    if (!this.canSaveCurrent()) return false;
    if (!this.storeAvailable || !this.store.available) {
      this.reportStorageFailure();
      return false;
    }
    const generation = this.currentGeneration;
    const duration = this.media.duration || 0;
    let position = Number(this.dom.video.currentTime) || 0;
    if (duration > 1 && position >= duration - 0.5) position = 0;
    if (position < 0) position = 0;
    const config = extractPersistedConfig(this.state);
    // Format provenance must reflect explicit user selection, never an
    // inference from "current value differs from suggestion".
    const manual = Boolean(this.formatManual);
    const record = makeRecord(this.currentIdentity, {
      position, duration, config, manual, formatSource: manual ? 'manual' : 'auto', now: Date.now(),
    });
    const ok = await this.store.saveRecord(record);
    if (!ok) {
      this.reportStorageFailure();
      return false;
    }
    this.storageFailed = false;
    // IndexedDB may resolve after a new file has started opening. The older
    // snapshot was valid when written, but it must not describe the new file.
    if (generation === this.currentGeneration && this.playerActive) {
      this.currentRecord = record;
      this.updateStorageUi();
    }
    return true;
  }

  reportStorageFailure() {
    this.storageFailed = true;
    this.updateStorageUi();
    if (!this.storageFailureReported) {
      this.storageFailureReported = true;
      this.showToast('本地记录暂时不可用；播放与投影不受影响');
    }
  }

  updateStorageUi() {
    const ok = Boolean(this.storeAvailable && this.store.available && !this.storageFailed);
    const homeNote = ok ? '播放记录只保存在此浏览器' : '本地记录暂不可用';
    if (this.dom.homeStorageNote) this.dom.homeStorageNote.textContent = homeNote;
    if (this.dom.storageState) {
      this.dom.storageState.textContent = ok
        ? '本地记录可用（仅 IndexedDB，不保存视频）'
        : '本地记录暂不可用；播放与投影仍可使用';
    }
  }

  async refreshHomeRecord() {
    let records = [];
    if (this.storeAvailable && this.store.available) records = await this.store.listRecords();
    records.sort((a, b) => b.updatedAt - a.updatedAt);
    this.latestRecord = records[0] || null;
    this.hasAnyRecords = records.length > 0;
    if (this.latestRecord) {
      this.dom.resumeCard.hidden = false;
      this.dom.resumeName.textContent = this.latestRecord.name;
      const last = this.latestRecord;
      const progress = last.duration > 0
        ? `${formatTime(last.position)} / ${formatTime(last.duration)}`
        : formatTime(last.position);
      this.dom.resumeMeta.textContent = `上次停在 ${progress} · ${projectionLabel(last.config.projection)} · ${layoutLabel(last.config.layout)}`;
    } else {
      this.dom.resumeCard.hidden = true;
    }
    this.dom.clearAllHome.hidden = !this.hasAnyRecords;
    this.updateStorageUi();
  }

  confirmClearAll() {
    if (this.dom.confirmDialog.open) return;
    this.dom.confirmDialog.returnValue = '';
    this.dom.confirmTitle.textContent = '清除全部本地记录？';
    this.dom.confirmMessage.textContent = '将删除此浏览器中保存的播放进度和画面设置，不会删除任何视频文件，也不影响离线应用缓存。';
    this.dom.confirmAcceptBtn.textContent = '清除记录';
    this.confirmResolver = null;
    this.dom.confirmDialog.showModal();
    this.dom.confirmCancelBtn.focus();
  }

  finishConfirm(accepted) {
    if (!this.dom.confirmDialog.open) return;
    const resolver = this.confirmResolver;
    this.confirmResolver = null;
    if (!accepted) {
      this.dom.confirmDialog.close('cancel');
      return;
    }
    this.dom.confirmDialog.close('accept');
    this.performClearAll().catch(() => {
      this.showToast('清除失败：浏览器存储不可用');
    });
  }

  async performClearAll() {
    this.autosaveSuppressed = true;
    this.clearSaveTimer();
    if (!this.storeAvailable || !this.store.available) {
      this.reportStorageFailure();
      return;
    }
    const ok = await this.store.clearAll();
    if (!ok) {
      this.storageFailed = true;
      this.updateStorageUi();
      this.showToast('清除失败：浏览器存储不可用');
      return;
    }
    this.storageFailed = false;
    this.currentRecord = null;
    this.hasAnyRecords = false;
    this.dom.clearAllHome.hidden = true;
    this.dom.resumeCard.hidden = true;
    this.showToast('本地记录已清除');
    await this.refreshHomeRecord();
  }

  /* ---------- Test-only diagnostics ---------- */

  installTestHooks() {
    const app = this;
    window.__vrflowTest = {
      getState() {
        const quality = app.readVideoQuality();
        return {
          ...app.state,
          smooth: { ...app.smooth },
          playerActive: app.playerActive,
          saveReady: app.saveReady,
          formalStartPending: app.formalStartPending,
          firstFrameStalled: app.firstFrameStalled,
          recordIssue: app.recordIssue ? app.recordIssue.kind : null,
          loading: app.loading,
          buffering: app.buffering,
          errorActive: app.errorActive,
          errorKind: app.errorKind,
          pipelineReady: app.pipelineReady,
          pipelineActive: app.pipelineActive,
          textureLimitError: app.textureLimitError,
          currentGeneration: app.currentGeneration,
          currentId: app.currentIdentity?.id || null,
          sourceWidth: app.sourceWidth,
          sourceHeight: app.sourceHeight,
          sourceFps: app.sourceFps,
          detection: app.detection ? { ...app.detection } : null,
          probe: app.probe ? { ...app.probe } : null,
          touchLocked: app.touchLocked,
          drawerOpen: app.drawerOpen,
          controlsHidden: app.dom.stage.classList.contains('controls-hidden'),
          fullscreen: app.fullscreenActive(),
          pseudoFullscreen: app.pseudoFullscreen,
          debugVisible: app.debugVisible(),
          autoStep: app.autoStep,
          output: app.outputInfo ? {
            width: app.outputInfo.width,
            height: app.outputInfo.height,
            cssWidth: app.outputInfo.cssWidth,
            cssHeight: app.outputInfo.cssHeight,
            targetDpr: app.outputInfo.targetDpr,
            effectiveQuality: app.outputInfo.effectiveQuality,
            aspect: app.outputInfo.aspect,
          } : null,
          canvas: { width: app.dom.glCanvas.width, height: app.dom.glCanvas.height },
          viewport: { width: app.viewportWidth, height: app.viewportHeight },
          video: {
            currentTime: app.dom.video.currentTime,
            duration: app.media?.duration || 0,
            paused: app.dom.video.paused,
            ended: app.dom.video.ended,
            readyState: app.dom.video.readyState,
            muted: app.dom.video.muted,
            playbackRate: app.dom.video.playbackRate,
            loop: app.dom.video.loop,
            videoWidth: app.dom.video.videoWidth,
            videoHeight: app.dom.video.videoHeight,
          },
          metrics: app.renderer ? app.renderer.snapshotMetrics() : null,
          stats: { ...app.stats },
          droppedFrames: quality ? quality.droppedVideoFrames : null,
          hasRVFC: Boolean(app.scheduler?.hasRVFC),
          storeAvailable: Boolean(app.storeAvailable && app.store.available && !app.storageFailed),
          hasAnyRecords: app.hasAnyRecords,
          swControlled: Boolean(navigator.serviceWorker?.controller),
        };
      },
      sample(points) {
        if (!app.playerActive || !app.renderer) return [];
        app.snapSmoothToState();
        app.syncRenderParams();
        app.renderNow(performance.now());
        return app.renderer.sampleNormalized(points);
      },
      sampleCenter() {
        return this.sample([[0.5, 0.5]])[0] || [0, 0, 0, 0];
      },
      captureNow() {
        return app.captureCurrentFrameNow();
      },
      getDebugText() {
        return app.dom.debugMetrics.textContent || '';
      },
      async getLatestRecord() {
        return app.store.latestRecord();
      },
      async listRecords() {
        return app.store.listRecords();
      },
      async redraw() {
        if (!app.playerActive) return false;
        app.layoutCanvas();
        app.renderNow(performance.now());
        return true;
      },
    };
  }
}

const app = new VrFlowApp();
if (new URLSearchParams(window.location.search).has('test')) app.installTestHooks();
window.__vrflowApp = app;
