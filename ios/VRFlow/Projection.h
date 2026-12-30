#pragma once
// Compiled by both the Metal compiler and the host regression tests.
// Camera +Z points forward, +Y up. Image origin is the top left.
#ifdef __METAL_VERSION__
#include <metal_stdlib>
using namespace metal;
#else
#include <cmath>
using std::atan2;
using std::cos;
using std::sin;
using std::sinh;
using std::sqrt;
using std::tan;
#endif

namespace vr {
#ifdef __METAL_VERSION__
constant float pi = 3.14159265358979323846f;
#else
constexpr float pi = 3.14159265358979323846f;
#endif
struct UV { float u, v; };
struct Ray { float x, y, z; };

// Keep the original Panini settings through 85%. At 100% use Mercator:
// longitude is linear, vertical slope is sinh(latitude's Mercator coordinate).
// Equal angular scales locally, with magnification independent of longitude.
// Use the long edge for FOV, so rotating to portrait doesn't stretch people.
inline Ray unproject(float x, float y, float halfAngle, float d) {
    if (d >= 1.f) {
        float lon = x * halfAngle;
        return {sin(lon), sinh(y * halfAngle), cos(lon)};
    }
    float edge = sin(halfAngle) / (d + cos(halfAngle));
    float k = x * edge;
    float c = (sqrt(1 + k*k*(1 - d*d)) - k*k*d) / (1 + k*k);
    Ray a = {k*(d+c), y*edge*(d+c), c};
    if (d <= 0.85f) return a;
    // Blend unit horizontal directions, then normalize to preserve slope.
    float t = (d - 0.85f) / (1.f - 0.85f);
    float lon = x * halfAngle;
    float sx = a.x + t * (sin(lon) - a.x);
    float sz = a.z + t * (cos(lon) - a.z);
    float norm = sqrt(sx*sx + sz*sz);
    return {sx/norm, a.y + t * (sinh(y * halfAngle) - a.y), sz/norm};
}

inline Ray rotate(Ray a, float cy, float sy, float cp, float sp) {
    float z = a.z*cp - a.y*sp;
    return {a.x*cy + z*sy, a.y*cp + a.z*sp, z*cy - a.x*sy};
}

// lens is the full angle in radians. A zero lens selects half equirectangular.
// The radial model assumes a circle inscribed in one eye, including rectangular eyes.
inline UV project(Ray a, float lens, float eyeAspect) {
    if (lens <= 0) {
        return {0.5f + atan2(a.x, a.z)/pi,
                0.5f - atan2(a.y, sqrt(a.x*a.x + a.z*a.z))/pi};
    }
    float r = sqrt(a.x*a.x + a.y*a.y);
    float theta = atan2(r, a.z);
    if (theta > 0.5f*lens) return {-1, -1};
    if (r < 1e-7f) return {0.5f, 0.5f};
    float scale = theta / (lens*r);
    return {0.5f + a.x*scale / (eyeAspect > 1 ? eyeAspect : 1),
            0.5f - a.y*scale * (eyeAspect < 1 ? eyeAspect : 1)};
}
}
