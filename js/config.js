export const APP_VERSION = '1.1.0';
export const DB_NAME = 'vrflow';
export const DB_VERSION = 1;

export const DEG2RAD = Math.PI / 180;
export const RAD2DEG = 180 / Math.PI;

export const DEFAULT_STATE = Object.freeze({
  projection: 'vr180',
  layout: 'sbs-lr',
  eye: 'left',
  viewMode: 'rectilinear',
  paniniD: 1,
  paniniSqueeze: 0,
  hfov: 90,
  yaw: 0,
  pitch: 0,
  roll: 0,
  lensModel: 'equidistant',
  lensFov: 180,
  lensCenterX: 0.5,
  lensCenterY: 0.5,
  lensRadius: 1,
  lensCrop: 1,
  offsetX: 0,
  offsetY: 0,
  imageRotation: 0,
  eyeCalib: null,
  sensitivity: 1,
  aspectMode: 'adaptive',
  framingMode: 'smart',
  quality: 'auto',
  seekMode: 'auto',
  loop: false,
  abA: null,
  abB: null,
  abEnabled: false,
  vr180Limit: false,
  viewLocked: false,
  muted: false,
  playbackRate: 1,
});

export const PROJECTION_LABELS = Object.freeze({
  flat: '平面 Flat',
  vr180: 'VR180 半等距柱状',
  vr360: 'VR360 等距柱状',
  fisheye: '等距鱼眼',
});

export const LAYOUT_LABELS = Object.freeze({
  mono: '单目 Mono',
  'sbs-lr': '左右 SBS · 左左（LR）',
  'sbs-rl': '左右 SBS · 右左（RL）',
  tb: '上下 TB · 左上（TB / OU）',
  bt: '上下 BT · 下左（BT）',
});

export const VIEW_MODE_LABELS = Object.freeze({
  rectilinear: '直线透视（标准）',
  cylindrical: '低畸变（柱面）',
  panini: '通用 Panini（广角电影）',
  stereographic: '立体投影（人物自然）',
  raw: '原始对照',
});

export const ASPECT_LABELS = Object.freeze({
  adaptive: '自适应舞台',
  '16:9': '16:9',
  '21:9': '21:9',
  '4:3': '4:3',
  '1:1': '1:1',
  '9:16': '9:16',
  fill: '铺满舞台（横屏）',
});

export const ASPECT_RATIOS = Object.freeze({
  '16:9': 16 / 9,
  '21:9': 21 / 9,
  '4:3': 4 / 3,
  '1:1': 1,
  '9:16': 9 / 16,
});

export const FRAMING_LABELS = Object.freeze({
  'full-scene': '完整场景',
  smart: '智能适配',
  immersive: '沉浸全屏',
});

export const VIEWING_PRESETS = Object.freeze({
  'standard-cinema': Object.freeze({
    label: '标准电影',
    summary: 'Panini 120° · 16:9',
    patch: Object.freeze({
      viewMode: 'panini', paniniD: 1, paniniSqueeze: 0, hfov: 120, aspectMode: '16:9', framingMode: 'smart',
    }),
  }),
  'portrait-natural': Object.freeze({
    label: '人物自然',
    summary: '立体 110° · 4:3',
    patch: Object.freeze({
      viewMode: 'stereographic', hfov: 110, aspectMode: '4:3', framingMode: 'smart',
    }),
  }),
  'wide-cinema': Object.freeze({
    label: '广角观影',
    summary: 'Panini 145° · 16:9',
    patch: Object.freeze({
      viewMode: 'panini', paniniD: 1.15, paniniSqueeze: 0.15, hfov: 145, aspectMode: '16:9', framingMode: 'smart',
    }),
  }),
  'full-scene': Object.freeze({
    label: '完整场景',
    summary: '柱面 160° · 1:1',
    patch: Object.freeze({
      viewMode: 'cylindrical', hfov: 160, aspectMode: '1:1', framingMode: 'full-scene',
    }),
  }),
  'raw-eye': Object.freeze({
    label: '原始对照',
    summary: '完整单眼原图',
    patch: Object.freeze({
      viewMode: 'raw', aspectMode: 'adaptive',
    }),
  }),
});

export const QUALITY_LABELS = Object.freeze({
  auto: '自动（动态）',
  smooth: '流畅（≤720p）',
  standard: '标准（≤1080p）',
  hd: '高清（≤1440p）',
  ultra: '极致（≤2160p）',
});

export const PROJECTION_CODES = Object.freeze({ flat: 0, vr180: 1, vr360: 2, fisheye: 3 });
export const FISHEYE_MODEL_LABELS = Object.freeze({
  equidistant: '等距鱼眼（Equidistant）',
  equisolid: '等立体角鱼眼（Equisolid）',
  stereographic: '立体鱼眼（Stereographic）',
  orthographic: '正交鱼眼（Orthographic）',
});
export const FISHEYE_MODEL_CODES = Object.freeze({
  equidistant: 0,
  equisolid: 1,
  stereographic: 2,
  orthographic: 3,
});
export const EYE_CALIB_KEYS = Object.freeze([
  'lensModel', 'lensFov', 'lensCenterX', 'lensCenterY', 'lensRadius',
  'lensCrop', 'offsetX', 'offsetY', 'imageRotation',
]);
export const LAYOUT_CODES = Object.freeze({ mono: 0, 'sbs-lr': 1, 'sbs-rl': 2, tb: 3, bt: 4 });
export const VIEW_MODE_CODES = Object.freeze({
  rectilinear: 0,
  cylindrical: 1,
  raw: 2,
  panini: 3,
  stereographic: 4,
});
export const EYE_CODES = Object.freeze({ left: 0, right: 1 });

export const PLAYBACK_RATES = Object.freeze([0.5, 0.75, 1, 1.25, 1.5, 2]);
export const AUTO_QUALITY_STEPS = Object.freeze(['smooth', 'standard', 'hd', 'ultra']);

export const PERSISTED_CONFIG_KEYS = Object.freeze([
  'projection', 'layout', 'eye', 'viewMode', 'paniniD', 'paniniSqueeze',
  'hfov', 'yaw', 'pitch', 'roll',
  'lensModel', 'lensFov', 'lensCenterX', 'lensCenterY', 'lensRadius', 'lensCrop',
  'offsetX', 'offsetY', 'imageRotation', 'eyeCalib', 'sensitivity', 'aspectMode', 'framingMode',
  'quality', 'seekMode', 'loop', 'abA', 'abB',
  'abEnabled', 'vr180Limit', 'viewLocked', 'muted', 'playbackRate',
]);

export const VIDEO_EXTENSIONS = Object.freeze([
  '.mp4', '.m4v', '.mov', '.mkv', '.webm', '.avi', '.3gp',
]);

export const DEPTH_VERTEX_SHADER_PATH = './shaders/vertex.glsl';
export const FRAGMENT_SHADER_PATH = './shaders/fragment.glsl';
