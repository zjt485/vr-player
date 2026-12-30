"""Compare local shape across the original XCUITest PNG attachments.

Run after unzipping people-screens:
  python -m pip install numpy scipy Pillow
  python tests/analysis/portrait_metrics.py path/to/screens > metrics.csv

The camera model initializes registration. Fit a full affine transform to actual
luminance samples, with no penalty for diverging from the initial geometry.
These are changes within the displayed frame, not absolute anatomical ratios.
"""
import csv
import json
import sys
from math import cos, sin, radians, hypot, degrees, acos, atan2, asinh
from pathlib import Path

import numpy as np
from PIL import Image
from scipy import ndimage
from scipy.optimize import least_squares


def presets(name):
    # Mirror Camera.swift. Use the subject near the center of preset 1.
    x, y, sign = {"stage": (-20, 6, 1), "street": (9, -21, -1),
                  "desk": (0, -17, 1), "group": (0, 3, -1), "hall": (-10, -9, 1)}[name]
    return [(118, .85, 0, 0), (118, .85, x, y),
            (118, .85, x+sign*49, y), (118, 0, x+sign*49, y),
            (118, 1, x+sign*49, y), (118, 1, x, y),
            (118, .85, x+sign*49, y+13), (118, 1, x+sign*49, y+13)]


def point(camera, longitude, latitude):
    # Forward counterpart of Projection.h with the landscape simulator viewport.
    fov, d, yaw, pitch = camera
    a = radians(fov/2)
    half = sin(a)/(d+cos(a))
    lon, lat, tilt = map(radians, [longitude-yaw, latitude, pitch])
    x = cos(lat)*sin(lon)
    y = sin(lat)*cos(tilt) - cos(lat)*cos(lon)*sin(tilt)
    z = sin(lat)*sin(tilt) + cos(lat)*cos(lon)*cos(tilt)
    if d == 1:
        return np.array([1278 + 1278*atan2(x,z)/a, 589 - 1278*asinh(y/hypot(x,z))/a])
    scale = 1278/(half*(d*hypot(x, z)+z))
    return np.array([1278 + x*scale, 589 - y*scale])


def jacobian(p, a, b):
    h = 1e-4
    return np.array([(point(p,a+h,b)-point(p,a-h,b))/(2*h),
                     (point(p,a,b+h)-point(p,a,b-h))/(2*h)]).T


def read(path):
    with Image.open(path) as im:
        data = np.asarray(im.convert("L"), dtype=float)
        turns = {8: 1, 6: -1, 3: 2}.get(im.getexif().get(274, 1), 0)
    data = np.rot90(data, turns)
    if data.shape != (1178, 2556):
        raise ValueError(f"Unexpected orientation or size: {data.shape}")
    return data


def fit(reference, target, origin, center, initial, radius):
    # A circular patch avoids including the body or the screen edge.
    yy, xx = np.mgrid[-radius:radius:2, -radius:radius:2]
    keep = xx**2 + yy**2 < radius**2
    points = np.array([xx[keep], yy[keep]])
    # Only blur the two small windows involved in the fit, with room for the kernel.
    def window(frame, at):
        offset = np.maximum(0, np.floor(at).astype(int) - 3*radius)
        x0,y0 = offset
        return frame[y0:y0+6*radius,x0:x0+6*radius], at-offset
    reference, origin = window(reference, origin)
    target, center = window(target, center)
    params = np.r_[initial.flatten(), 0., 0.]
    for sigma in (2.8, 1.):
        a = ndimage.map_coordinates(ndimage.gaussian_filter(reference, sigma),
                                    (points+origin[:, None])[::-1], order=1)
        b = ndimage.gaussian_filter(target, sigma)

        def residual(p):
            pos = p[:4].reshape(2,2) @ points + (center+p[4:])[:,None]
            return ndimage.map_coordinates(b, pos[::-1], order=1) - a

        params = least_squares(residual, params, x_scale="jac", loss="soft_l1",
                               f_scale=8, max_nfev=20).x
    corr = np.corrcoef(a, residual(params)+a)[0,1]
    if not np.isfinite(corr) or corr < .92:
        raise ValueError(f"Patch mismatch, inspect frames before comparing ({corr:.3f})")
    return params[:4].reshape(2,2), corr


def run(folder):
    files = {item['suggestedHumanReadableName'].split('_')[0]: folder/item['exportedFileName']
             for case in json.loads((folder/'manifest.json').read_text())
             for item in case['attachments']}
    table = csv.writer(sys.stdout)
    table.writerow(['scene','preset','x','y','radius','horizontal','vertical',
                    'ratio','axis_ratio','shear_deg','correlation'])
    for scene, radius in [('stage',56), ('street',46), ('desk',52), ('group',48), ('hall',52)]:
        views = presets(scene)
        lon, lat = views[1][2:]
        refs = {i:read(files[f'{scene}-{i}']) for i in (1,5)}
        for i, p in enumerate(views):
            # Compare each mode to its own center to separate zoom from edge distortion.
            base = 5 if p[1] == 1 else 1
            ref = refs[base]
            origin = point(views[base],lon,lat)
            center = point(p,lon,lat)
            init = jacobian(p,lon,lat) @ np.linalg.inv(jacobian(views[base],lon,lat))
            frame = read(files[f'{scene}-{i}'])
            for r in (radius, radius-10, radius+10):
                matrix, corr = fit(ref, frame, origin, center, init, r)
                x, y = np.linalg.norm(matrix, axis=0)
                stretch = np.linalg.svd(matrix, compute_uv=False)
                shear = degrees(acos(np.clip(matrix[:,0] @ matrix[:,1]/x/y, -1, 1))) - 90
                table.writerow([scene,i,*np.rint(center).astype(int),r,
                                *np.round([x,y,x/y,stretch[0]/stretch[1],shear,corr],5)])


if __name__ == '__main__':
    run(Path(sys.argv[1]))
