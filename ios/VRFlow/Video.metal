#include "Projection.h"

struct ScreenPoint {
    float4 position [[position]];
    float2 xy;
};
struct Parameters {
    float4 camera;     // cos(yaw), sin(yaw), cos(pitch), sin(pitch)
    float4 projection; // half FOV, Panini d, lens angle (0 = ERP), source mode
    float4 geometry;   // display aspect, source aspect, eye offset, eye width
    float4 color;      // R/Cr, G/Cb, G/Cr, B/Cb
};

vertex ScreenPoint fullscreen(uint id [[vertex_id]]) {
    float2 p = float2(id == 1 ? 3.f : -1.f, id == 2 ? 3.f : -1.f);
    return {float4(p, 0, 1), p};
}

fragment float4 videoPixel(ScreenPoint in [[stage_in]],
                           constant Parameters &p [[buffer(0)]],
                           texture2d<float> luma [[texture(0)]],
                           texture2d<float> chroma [[texture(1)]]) {
    const float4 black = float4(0,0,0,1);
    float aspect = p.geometry.x;
    float2 uv;
    if (p.projection.w > 0) {
        float ratio = aspect / p.geometry.y;
        uv = 0.5f + in.xy * float2(max(1.f,ratio),-max(1.f,1.f/ratio))*0.5f;
    } else {
        float2 ndc = in.xy * min(float2(aspect, 1.f/aspect), float2(1.f));
        vr::Ray a = vr::unproject(ndc.x, ndc.y, p.projection.x, p.projection.y);
        a = vr::rotate(a, p.camera.x, p.camera.y, p.camera.z, p.camera.w);
        vr::UV v = vr::project(a,p.projection.z,p.geometry.y*p.geometry.w);
        uv = float2(v.u,v.v);
    }
    if (any(uv<0.f) || any(uv>1.f)) return black;
    // Clamp to the first/last chroma texel center to avoid bleeding across the SBS seam.
    float pad = 0.5f / float(chroma.get_width());
    uv.x = p.geometry.z + clamp(uv.x*p.geometry.w, pad, p.geometry.w-pad);
    constexpr sampler s(coord::normalized, address::clamp_to_edge, filter::linear);
    float y = (luma.sample(s,uv).r*255.f - 16.f)/219.f;
    float2 cbcr = (chroma.sample(s,uv).rg*255.f - 128.f)/224.f;
    float3 rgb = y + float3(p.color.x*cbcr.y, dot(p.color.yz, cbcr), p.color.w*cbcr.x);
    return float4(saturate(rgb),1.f);
}
