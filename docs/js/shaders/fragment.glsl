#version 300 es
precision highp float;
precision highp sampler2D;

in vec2 vNdc;
out vec4 outColor;

uniform sampler2D uTexture;
uniform vec2 uTextureSize;
uniform float uAspect;
uniform float uHfov;
uniform vec3 uAngles;       // yaw, pitch, roll (radians)
uniform int uProjection;    // 0 flat, 1 VR180, 2 VR360, 3 fisheye
uniform int uLayout;        // 0 mono, 1 SBS-LR, 2 SBS-RL, 3 TB, 4 BT
uniform int uEye;           // 0 left, 1 right
uniform int uViewMode;      // 0 rectilinear, 1 cylindrical, 2 raw, 3 panini, 4 stereographic
uniform vec2 uViewParams;   // x = paniniD [0..2], y = paniniSqueeze [0..1]
uniform vec4 uLens;         // cx, cy, radius, half-FOV in radians
uniform vec2 uLensExtra;    // x = fisheye model (0 equi, 1 equisolid, 2 stereo, 3 ortho), y = lensCrop [0.2..1]
uniform vec3 uCalibration;  // offset x, offset y, rotation in radians

const float PI = 3.141592653589793;
const float HALF_PI = 1.5707963267948966;
const float EPS = 1e-6;
const vec3 BACKGROUND = vec3(5.0 / 255.0, 8.0 / 255.0, 14.0 / 255.0);

vec4 eyeRect() {
  if (uLayout == 1) {
    return uEye == 0 ? vec4(0.0, 0.0, 0.5, 1.0) : vec4(0.5, 0.0, 0.5, 1.0);
  }
  if (uLayout == 2) {
    return uEye == 0 ? vec4(0.5, 0.0, 0.5, 1.0) : vec4(0.0, 0.0, 0.5, 1.0);
  }
  if (uLayout == 3) {
    return uEye == 0 ? vec4(0.0, 0.0, 1.0, 0.5) : vec4(0.0, 0.5, 1.0, 0.5);
  }
  if (uLayout == 4) {
    return uEye == 0 ? vec4(0.0, 0.5, 1.0, 0.5) : vec4(0.0, 0.0, 1.0, 0.5);
  }
  return vec4(0.0, 0.0, 1.0, 1.0);
}

// R = Ry(-yaw) * Rx(pitch) * Rz(roll), column vectors.
// Positive yaw looks right (+X), positive pitch looks up (+Y).
vec3 rotateView(vec3 ray) {
  float cy = cos(uAngles.x);
  float sy = sin(uAngles.x);
  float cp = cos(uAngles.y);
  float sp = sin(uAngles.y);
  float cr = cos(uAngles.z);
  float sr = sin(uAngles.z);

  vec3 p = vec3(cr * ray.x - sr * ray.y, sr * ray.x + cr * ray.y, ray.z);
  p = vec3(p.x, cp * p.y - sp * p.z, sp * p.y + cp * p.z);
  p = vec3(cy * p.x - sy * p.z, p.y, sy * p.x + cy * p.z);
  return p;
}

// Stage 1: Screen NDC -> Output Viewing Projection Inverse -> Camera-space unit ray.
bool inverseOutputProjection(vec2 ndc, out vec3 localRay) {
  float halfHfov = clamp(uHfov * 0.5, 0.001, PI * 0.499);
  if (uViewMode == 1) {
    // Low-distortion cylindrical view: linear angular scale on both axes.
    float angle = ndc.x * halfHfov;
    localRay = normalize(vec3(sin(angle), ndc.y * halfHfov / uAspect, -cos(angle)));
    return true;
  }
  if (uViewMode == 3) {
    // General Panini inverse projection (Sharpless / Postle).
    float d = clamp(uViewParams.x, 0.0, 2.0);
    float squeeze = clamp(uViewParams.y, 0.0, 1.0);
    float maxHalf = d > 1.0 ? acos(-1.0 / d) - 0.01 : PI - 0.02;
    float h = clamp(halfHfov, 0.001, min(PI - 0.02, maxHalf));
    float uEdge = (d + 1.0) * sin(h) / (d + cos(h));
    float u = ndc.x * uEdge;
    float v = ndc.y * uEdge / uAspect;
    float k = u / (d + 1.0);
    float k2 = k * k;
    float disc = 1.0 + k2 * (1.0 - d * d);
    if (disc < 0.0) return false;
    float sqrtDisc = sqrt(disc);
    float cosLon = (-k2 * d + sqrtDisc) / (k2 + 1.0);
    float sinLon = k * (d + cosLon);
    float denom = max(d + cosLon, 1e-6);
    float S = (d + 1.0) / denom;
    float vScale = S * (1.0 - squeeze) + squeeze;
    float tanLat = v / max(vScale, 1e-6);
    localRay = normalize(vec3(sinLon, tanLat, -cosLon));
    return true;
  }
  if (uViewMode == 4) {
    // Conformal spherical stereographic inverse projection.
    float h = clamp(halfHfov, 0.001, PI * 0.495);
    float tanQuarter = tan(h * 0.5);
    float p = ndc.x * tanQuarter;
    float q = ndc.y * tanQuarter / uAspect;
    float s2 = p * p + q * q;
    float inv = 1.0 / (1.0 + s2);
    localRay = normalize(vec3(2.0 * p * inv, 2.0 * q * inv, -(1.0 - s2) * inv));
    return true;
  }
  // Standard rectilinear perspective.
  float tanH = tan(halfHfov);
  float tanV = tanH / uAspect;
  localRay = normalize(vec3(ndc.x * tanH, ndc.y * tanV, -1.0));
  return true;
}

bool worldRay(vec2 ndc, out vec3 dir) {
  vec3 localRay;
  if (!inverseOutputProjection(ndc, localRay)) return false;
  dir = rotateView(localRay);
  return true;
}

float eyeAspectRatio(vec4 rect) {
  return (uTextureSize.x * rect.z) / (uTextureSize.y * rect.w);
}

vec2 applyCalibration(vec2 uv, float eyeAspect) {
  float c = cos(uCalibration.z);
  float s = sin(uCalibration.z);
  vec2 p = (uv - 0.5) * vec2(eyeAspect, 1.0);
  p = vec2(c * p.x - s * p.y, s * p.x + c * p.y);
  uv = p / vec2(eyeAspect, 1.0) + 0.5;
  // Positive offset x shifts the image right; positive y shifts it up.
  uv -= vec2(uCalibration.x, -uCalibration.y);
  return uv;
}

bool projectToEye(vec3 d, float eyeAspect, out vec2 uv) {
  if (uProjection == 0) {
    // A fixed virtual plane at z = -1 sized by a 90-degree reference FOV and
    // fitted to the eye image aspect. Camera FOV zoom applies to the ray above,
    // so changing FOV visibly zooms instead of scaling both sides equally.
    if (d.z >= -1e-5) return false;
    float refTanH = 1.0;
    float refTanV = refTanH / uAspect;
    float planeHalfH = min(refTanV, refTanH / eyeAspect);
    float planeHalfW = planeHalfH * eyeAspect;
    float px = d.x / -d.z;
    float py = d.y / -d.z;
    uv = vec2(0.5 + px / (2.0 * planeHalfW), 0.5 - py / (2.0 * planeHalfH));
    return true;
  }

  if (uProjection == 1 || uProjection == 2) {
    float horizontal = length(d.xz);
    float lat = atan(d.y, horizontal);
    float lon = horizontal > 1e-6 ? atan(d.x, -d.z) : 0.0;
    if (uProjection == 1) {
      if (abs(lon) > HALF_PI + 1e-5 || abs(lat) > HALF_PI + 1e-5) return false;
      uv = vec2(0.5 + lon / PI, 0.5 - lat / PI);
    } else {
      uv = vec2(0.5 + lon / (2.0 * PI), 0.5 - lat / PI);
    }
    return true;
  }

  // Input fisheye lens models:
  //   0 = equidistant (r ~ theta)
  //   1 = equisolid   (r ~ sin(theta / 2))
  //   2 = stereographic (r ~ tan(theta / 2))
  //   3 = orthographic  (r ~ sin(theta), max half-FOV pi/2)
  int lensModel = int(uLensExtra.x + 0.5);
  float crop = clamp(uLensExtra.y, 0.2, 1.0);
  float halfFov = lensModel == 3 ? min(uLens.w, HALF_PI) : uLens.w;
  float theta = acos(clamp(-d.z, -1.0, 1.0));
  if (theta > halfFov + 1e-5) return false;
  if (theta < 1e-5) {
    uv = uLens.xy;
    return true;
  }
  float sinTheta = sqrt(max(0.0, 1.0 - d.z * d.z));
  float radial;
  if (lensModel == 1) {
    radial = sin(theta * 0.5) / max(sin(halfFov * 0.5), 1e-6);
  } else if (lensModel == 2) {
    float clampedHalf = min(halfFov, PI * 0.95);
    if (theta > clampedHalf + 1e-5) return false;
    radial = tan(theta * 0.5) / max(tan(clampedHalf * 0.5), 1e-6);
  } else if (lensModel == 3) {
    radial = sin(theta) / max(sin(halfFov), 1e-6);
  } else {
    radial = theta / max(halfFov, 1e-6);
  }
  if (radial > crop + 1e-5) return false;
  radial = clamp(radial, 0.0, 1.0);
  uv = vec2(
    uLens.x + 0.5 * uLens.z * radial * (d.x / sinTheta) / eyeAspect,
    uLens.y - 0.5 * uLens.z * radial * (d.y / sinTheta)
  );
  return true;
}

vec2 eyeToSource(vec2 eyeUv, vec4 rect) {
  // Clamp the bilinear footprint to the selected eye rectangle.
  vec2 minUv = rect.xy + 0.5 / uTextureSize;
  vec2 maxUv = rect.xy + rect.zw - 0.5 / uTextureSize;
  vec2 mapped = rect.xy + clamp(eyeUv, 0.0, 1.0) * rect.zw;
  return clamp(mapped, minUv, maxUv);
}

vec3 sampleEyeTexture(vec2 eyeUv, vec4 rect) {
  if (uProjection == 2 && uViewMode != 2) {
    // VR360 U is periodic inside the selected eye. Sample the first/last
    // columns as neighbours across the seam instead of clamping each edge
    // independently, while V remains clamped to the eye and its half-texel
    // inset. Only apply when the eye split lands on whole texels.
    float eyeWidth = rect.z * uTextureSize.x;
    if (eyeWidth >= 2.0 && abs(eyeWidth - floor(eyeWidth)) < 1e-3) {
      float wrapped = fract(eyeUv.x) * eyeWidth;
      float x = wrapped - 0.5;
      float x0 = floor(x);
      float fx = x - x0;
      float i0 = mod(x0, eyeWidth);
      float i1 = mod(i0 + 1.0, eyeWidth);
      float basePx = rect.x * uTextureSize.x;
      float u0 = (basePx + i0 + 0.5) / uTextureSize.x;
      float u1 = (basePx + i1 + 0.5) / uTextureSize.x;
      float minV = rect.y + 0.5 / uTextureSize.y;
      float maxV = rect.y + rect.w - 0.5 / uTextureSize.y;
      float v = clamp(rect.y + clamp(eyeUv.y, 0.0, 1.0) * rect.w, minV, maxV);
      vec3 c0 = texture(uTexture, vec2(u0, v)).rgb;
      vec3 c1 = texture(uTexture, vec2(u1, v)).rgb;
      return mix(c0, c1, fx);
    }
  }
  vec2 textureUv = eyeToSource(eyeUv, rect);
  return texture(uTexture, textureUv).rgb;
}

void main() {
  vec4 rect = eyeRect();
  float eyeAspect = eyeAspectRatio(rect);
  vec2 eyeUv = vec2(0.5);
  bool valid = true;

  if (uViewMode == 2) {
    // Raw comparison stays inside the selected layout eye and preserves its
    // pixel aspect with contain-style bars.
    float fitX = min(1.0, eyeAspect / uAspect);
    float fitY = min(1.0, uAspect / eyeAspect);
    eyeUv = vec2(0.5 + vNdc.x / (2.0 * fitX), 0.5 - vNdc.y / (2.0 * fitY));
    if (eyeUv.x < 0.0 || eyeUv.x > 1.0 || eyeUv.y < 0.0 || eyeUv.y > 1.0) valid = false;
  } else {
    vec3 direction;
    valid = worldRay(vNdc, direction);
    if (valid) valid = projectToEye(direction, eyeAspect, eyeUv);
    if (valid) {
      eyeUv = applyCalibration(eyeUv, eyeAspect);
      if (uProjection == 2) {
        eyeUv.x = fract(eyeUv.x);
        // Match floating-point values arbitrarily close to latitude +/-90.
        valid = eyeUv.y >= -1e-5 && eyeUv.y <= 1.0 + 1e-5;
      } else {
        valid = eyeUv.x >= 0.0 && eyeUv.x <= 1.0 && eyeUv.y >= 0.0 && eyeUv.y <= 1.0;
      }
    }
  }

  if (!valid) {
    outColor = vec4(BACKGROUND, 1.0);
    return;
  }
  outColor = vec4(sampleEyeTexture(eyeUv, rect), 1.0);
}
