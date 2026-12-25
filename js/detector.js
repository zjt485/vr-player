const PROJECTION_REASON = Object.freeze({
  vr180: '文件名包含 180° / VR180 线索',
  vr360: '文件名包含 360° / VR360 线索',
  fisheye: '文件名包含鱼眼 / MKX 镜头线索',
});

const LAYOUT_REASON = Object.freeze({
  mono: '文件名包含单目 / Mono 线索',
  'sbs-lr': '文件名包含左右 / SBS / LR 线索',
  'sbs-rl': '文件名包含 RL 左右互换线索',
  tb: '文件名包含上下 / TB / OU 线索',
  bt: '文件名包含 BT 上下互换线索',
});

function near(value, target, tolerance = 0.045) {
  if (!Number.isFinite(value) || !Number.isFinite(target)) return false;
  return Math.abs(value - target) <= Math.max(tolerance, target * 0.03);
}

export function aspectName(aspect) {
  if (near(aspect, 2)) return '2:1';
  if (near(aspect, 4)) return '4:1';
  if (near(aspect, 1)) return '1:1';
  if (near(aspect, 0.5)) return '1:2';
  if (near(aspect, 16 / 9)) return '16:9';
  if (near(aspect, 9 / 16)) return '9:16';
  if (near(aspect, 21 / 9)) return '21:9';
  if (near(aspect, 4 / 3)) return '4:3';
  return aspect ? `${aspect.toFixed(2)}:1` : '未知';
}

function parseName(name) {
  const base = String(name || '').replace(/\.[^.]+$/, '').toUpperCase();
  const normalized = base.replace(/[._\-\[\](){}【】（）]+/g, ' ').replace(/\s+/g, ' ').trim();
  const tokens = normalized ? normalized.split(' ') : [];
  const padded = ` ${normalized} `;
  const projections = new Set();
  const layouts = new Set();

  const explicitVr180 = /VR[\s._-]*180(?![0-9])/.test(normalized);
  const explicitVr360 = /VR[\s._-]*360(?![0-9])/.test(normalized);
  const hasFisheye = /FISH[\s._-]*EYE|鱼眼|MKX/.test(normalized);
  const standalone180 = /(^|[^0-9A-Z])180(?=$|[^0-9A-Z])/.test(padded);
  const standalone360 = /(^|[^0-9A-Z])360(?=$|[^0-9A-Z])/.test(padded);
  if (explicitVr180 || (standalone180 && !hasFisheye && !explicitVr360)) {
    projections.add('vr180');
  }
  if (explicitVr360 || (standalone360 && !hasFisheye && !explicitVr180)) {
    projections.add('vr360');
  }
  if (hasFisheye) {
    projections.add('fisheye');
  }

  const hasToken = (token) => tokens.includes(token);
  const hasSbsNeutral = /SIDE[\s._-]*BY[\s._-]*SIDE/.test(normalized)
    || hasToken('SBS') || hasToken('SIDE');
  const hasLr = hasToken('LR') || hasToken('SBSLR') || normalized.includes('左右');
  const hasRl = /SBS[\s._-]*RL/.test(normalized) || hasToken('RL') || hasToken('SBSRL')
    || normalized.includes('右左');
  if (hasRl) layouts.add('sbs-rl');
  if (hasLr) layouts.add('sbs-lr');
  if (!hasRl && !hasLr && hasSbsNeutral) {
    layouts.add('sbs-lr');
  }
  const hasTb = hasToken('TB') || hasToken('OU') || hasToken('OVERUNDER')
    || normalized.includes('上下');
  const hasBt = hasToken('BT') || normalized.includes('下上');
  if (hasTb) {
    layouts.add('tb');
  }
  if (hasBt) {
    layouts.add('bt');
  }
  if (hasToken('MONO') || hasToken('2D') || hasToken('LEFTEYEONLY') || hasToken('RIGHTEYEONLY')
    || hasToken('LEFTEYE') || hasToken('RIGHTEYE') || hasToken('SINGLEEYE')
    || normalized.includes('单目') || normalized.includes('单眼')) {
    layouts.add('mono');
  }

  return {
    projections,
    layouts,
    has8k: tokens.some((token) => token === '8K' || token === '7680'),
    tokens,
  };
}

function isConsistent(projection, layout, aspect) {
  if (!Number.isFinite(aspect)) return true;
  const expected = {
    vr180: { mono: 1, 'sbs-lr': 2, 'sbs-rl': 2, tb: 0.5, bt: 0.5 },
    vr360: { mono: 2, 'sbs-lr': 4, 'sbs-rl': 4, tb: 1, bt: 1 },
    fisheye: { mono: 1, 'sbs-lr': 2, 'sbs-rl': 2, tb: 0.5, bt: 0.5 },
    flat: { mono: null, 'sbs-lr': null, 'sbs-rl': null, tb: null, bt: null },
  };
  const target = expected[projection]?.[layout];
  if (target === undefined) return false;
  if (target === null) return projection === 'flat';
  return near(aspect, target);
}

function inferLayout(projection, aspect) {
  if (!Number.isFinite(aspect)) {
    return { layout: projection === 'vr360' || projection === 'fisheye' ? 'mono' : 'sbs-lr', certain: false };
  }
  if (projection === 'flat') return { layout: 'mono', certain: true };
  if (projection === 'vr180') {
    if (near(aspect, 2)) return { layout: 'sbs-lr', certain: true };
    if (near(aspect, 1)) return { layout: 'mono', certain: true };
    if (near(aspect, 0.5)) return { layout: 'tb', certain: true };
    if (near(aspect, 4)) return { layout: 'sbs-lr', certain: false };
    return { layout: 'sbs-lr', certain: false };
  }
  if (projection === 'vr360') {
    if (near(aspect, 4)) return { layout: 'sbs-lr', certain: true };
    if (near(aspect, 2)) return { layout: 'mono', certain: true };
    if (near(aspect, 1)) return { layout: 'tb', certain: true };
    return { layout: 'mono', certain: false };
  }
  if (projection === 'fisheye') {
    if (near(aspect, 2)) return { layout: 'sbs-lr', certain: true };
    if (near(aspect, 1)) return { layout: 'mono', certain: true };
    if (near(aspect, 0.5)) return { layout: 'tb', certain: true };
    return { layout: 'mono', certain: false };
  }
  return { layout: 'mono', certain: false };
}

function inferProjection(layout, aspect) {
  if (!Number.isFinite(aspect)) {
    return { projection: 'vr180', certain: false, note: '缺少尺寸信息，投影仍不确定' };
  }
  if (layout === 'mono') {
    if (near(aspect, 2)) return { projection: 'vr360', certain: true, note: '2:1 单目更接近 VR360 等距柱状' };
    if (near(aspect, 1)) return { projection: 'vr180', certain: false, note: '1:1 单目可能是 VR180，也可能是平面画面' };
    return { projection: 'flat', certain: true, note: '未见 VR 线索且宽高比接近平面视频' };
  }
  if (layout === 'sbs-lr' || layout === 'sbs-rl') {
    if (near(aspect, 4)) return { projection: 'vr360', certain: true, note: '4:1 左右双目更接近 VR360 SBS' };
    if (near(aspect, 2)) return { projection: 'vr180', certain: true, note: '2:1 左右双目更接近 VR180 SBS' };
    return { projection: 'flat', certain: false, note: '左右双目但非典型 VR 宽高比，先按平面 3D 处理' };
  }
  if (layout === 'tb' || layout === 'bt') {
    if (near(aspect, 1)) return { projection: 'vr360', certain: true, note: '1:1 上下双目更接近 VR360 TB' };
    if (near(aspect, 0.5)) return { projection: 'vr180', certain: true, note: '1:2 上下双目更接近 VR180 TB' };
    return { projection: 'flat', certain: false, note: '上下双目但非典型 VR 宽高比，先按平面 3D 处理' };
  }
  return { projection: 'vr180', certain: false, note: '' };
}

/**
 * Filename / container spatial metadata / shape based recommendation. Clues
 * are advisory: they never lock the UI, and a per-file user configuration
 * always takes priority.
 */
export function detectFormat({ name, width = 0, height = 0, spatial = null }) {
  const parsed = parseName(name);
  const aspect = width > 0 && height > 0 ? width / height : NaN;
  const reasons = [];
  const alternatives = [];

  if (parsed.has8k) reasons.push('8K / 7680 仅作分辨率线索，不单独决定投影');

  if (parsed.projections.size > 1) {
    reasons.push(`文件名投影线索冲突：${[...parsed.projections].join(' / ')}`);
    return {
      projection: 'vr180',
      layout: 'sbs-lr',
      eye: 'left',
      confidence: 'uncertain',
      reasons,
      alternatives,
      conflict: true,
    };
  }
  if (parsed.layouts.size > 1) {
    reasons.push(`文件名布局线索冲突：${[...parsed.layouts].join(' / ')}`);
    return {
      projection: 'vr180',
      layout: 'sbs-lr',
      eye: 'left',
      confidence: 'uncertain',
      reasons,
      alternatives,
      conflict: true,
    };
  }

  let projection = parsed.projections.size === 1 ? [...parsed.projections][0] : null;
  let layout = parsed.layouts.size === 1 ? [...parsed.layouts][0] : null;
  const filenameProjection = projection;
  const filenameLayout = layout;
  const spatialSource = spatial?.source || 'MP4';
  let layoutFromSpatial = false;
  let projectionFromSpatial = false;
  let metadataConflict = false;
  let unsupportedMesh = false;
  let customStereo = false;

  if (spatial && typeof spatial === 'object') {
    const spatialProj = (spatial.projection === 'vr180' || spatial.projection === 'vr360')
      ? spatial.projection : null;
    const spatialLayout = (spatial.layout === 'mono' || spatial.layout === 'sbs-lr' || spatial.layout === 'tb')
      ? spatial.layout : null;
    customStereo = Boolean(spatial.customStereo);
    const isMeshProj = spatial.projType === 'mshp' || spatial.projType === 'ytmp' || spatial.projType === 'cbmp';

    if (spatialProj && filenameProjection && spatialProj !== filenameProjection) {
      metadataConflict = true;
      reasons.push(`文件名投影（${filenameProjection.toUpperCase()}）与 MP4 内嵌元数据（${spatialProj.toUpperCase()} · ${spatialSource}）冲突，请手动确认`);
      alternatives.push(
        spatialProj === 'vr360' ? 'VR360 · 单目 Mono' : 'VR180 · SBS LR',
        filenameProjection === 'vr360' ? 'VR360 · 单目 Mono' : 'VR180 · SBS LR',
      );
    } else if (!projection && spatialProj) {
      projection = spatialProj;
      projectionFromSpatial = true;
      reasons.push(`MP4 内嵌空间元数据（${spatialSource}）标明 ${projection === 'vr180' ? 'VR180' : 'VR360'}`);
    } else if (spatial.spherical && isMeshProj) {
      unsupportedMesh = true;
      reasons.push(`检测到 MP4 网格投影标记（${spatial.projType} · ${spatialSource}），当前按标准球面近似，如画面变形请切鱼眼或原始对照`);
      alternatives.push('等距鱼眼', '原始对照');
      if (!projection) {
        projection = spatialLayout === 'sbs-lr' ? 'vr180' : 'vr360';
      }
    }

    if (customStereo) {
      reasons.push(`检测到 MP4 自定义立体布局（st3d mode 3），无法直接判定左右切眼，请手动确认`);
      alternatives.push('原始对照', '单目 Mono');
    } else if (spatialLayout && filenameLayout && spatialLayout !== filenameLayout) {
      metadataConflict = true;
      reasons.push(`文件名布局（${filenameLayout}）与 MP4 内嵌布局（${spatialLayout} · ${spatialSource}）冲突，请手动确认`);
      alternatives.push(spatialLayout, filenameLayout);
    } else if (!layout && spatialLayout) {
      layout = spatialLayout;
      layoutFromSpatial = true;
      reasons.push(`MP4 内嵌双目布局元数据（${spatialSource}）`);
    }
  }

  const hadProjectionClue = Boolean(projection);
  let confidence = 'likely';

  if (projection && !projectionFromSpatial && filenameProjection) reasons.push(PROJECTION_REASON[projection]);
  if (layout && !layoutFromSpatial && filenameLayout) reasons.push(LAYOUT_REASON[layout]);

  if (projection && !layout) {
    const inferred = inferLayout(projection, aspect);
    layout = inferred.layout;
    confidence = inferred.certain && hadProjectionClue ? 'likely' : 'uncertain';
    if (!inferred.certain && Number.isFinite(aspect)) {
      reasons.push(`宽高比 ${aspectName(aspect)} 与文件名投影不一致，布局仅为暂定`);
    }
  } else if (!projection && layout) {
    const inferred = inferProjection(layout, aspect);
    projection = inferred.projection;
    confidence = inferred.certain ? 'likely' : 'uncertain';
    if (inferred.note) reasons.push(inferred.note);
  } else if (!projection && !layout) {
    if (near(aspect, 2)) {
      projection = 'vr180';
      layout = 'sbs-lr';
      confidence = 'uncertain';
      reasons.push('宽高比 2:1 可能是 VR180 SBS，也可能是 VR360 单目');
      reasons.push('未找到格式关键字，先按 VR180 · SBS LR 打开，请手动确认');
      alternatives.push('VR360 · 单目 Mono');
    } else if (Number.isFinite(aspect) && (near(aspect, 16 / 9) || near(aspect, 4 / 3) || near(aspect, 21 / 9))) {
      projection = 'flat';
      layout = 'mono';
      confidence = 'likely';
      reasons.push(`宽高比 ${aspectName(aspect)} 接近平面视频，未见 VR 格式线索`);
    } else if (near(aspect, 4)) {
      projection = 'vr360';
      layout = 'sbs-lr';
      confidence = 'uncertain';
      reasons.push('宽高比 4:1 可能是 VR360 SBS，请手动确认');
      alternatives.push('VR180 · SBS LR');
    } else if (near(aspect, 1)) {
      projection = 'vr180';
      layout = 'mono';
      confidence = 'uncertain';
      reasons.push('宽高比 1:1 不足以确定投影或布局');
      alternatives.push('VR180 · 上下 TB', '等距鱼眼 · 单目');
    } else if (near(aspect, 0.5)) {
      projection = 'vr180';
      layout = 'tb';
      confidence = 'uncertain';
      reasons.push('宽高比 1:2 可能是 VR180 上下双目，请手动确认');
      alternatives.push('平面 · 上下 TB');
    } else {
      projection = 'vr180';
      layout = 'sbs-lr';
      confidence = 'uncertain';
      reasons.push('缺少可靠的投影与布局线索，先按 VR180 · SBS LR 打开');
    }
  } else {
    // Both projection and layout clues exist.
    confidence = 'strong';
    const bothSpatial = projectionFromSpatial && layoutFromSpatial;
    if (!bothSpatial && Number.isFinite(aspect) && projection && layout && !isConsistent(projection, layout, aspect)) {
      confidence = 'uncertain';
      reasons.push(`宽高比 ${aspectName(aspect)} 与当前格式不一致，请确认元数据是否可信`);
    }
  }

  const bothSpatial = projectionFromSpatial && layoutFromSpatial;
  if (!bothSpatial && projection && layout && Number.isFinite(aspect)) {
    if (!isConsistent(projection, layout, aspect)) {
      if (!reasons.some((item) => item.includes('不一致'))) {
        reasons.push(`宽高比 ${aspectName(aspect)} 与当前格式不一致，请确认`);
      }
      confidence = 'uncertain';
    }
  }

  if (metadataConflict || unsupportedMesh || customStereo) {
    confidence = 'uncertain';
  }

  return {
    projection,
    layout,
    eye: 'left',
    confidence,
    reasons,
    alternatives: [...new Set(alternatives)],
    conflict: metadataConflict,
    unsupportedMesh,
    customStereo,
  };
}

export function confidenceLabel(confidence) {
  return {
    strong: '线索明确',
    likely: '较可信',
    uncertain: '不确定 · 可手动覆盖',
  }[confidence] || '不确定 · 可手动覆盖';
}
