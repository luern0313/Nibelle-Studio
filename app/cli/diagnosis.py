"""Measure narrow dark ink along author-selected centre lines, in native pixels."""
import numpy as np
from PIL import ImageDraw
from scipy import ndimage
from scipy.signal import find_peaks

from .images import background


def ink_field(image):
    gray = np.asarray(background(image, "white").convert("L"), dtype=np.float32)
    return ndimage.gaussian_filter(gray, .55)


def sample(field, xy):
    return ndimage.map_coordinates(field, [xy[..., 1]-.5, xy[..., 0]-.5], order=1, mode="nearest")


def diagnose(reference, rendered, box, routes, radius, overlay=False):
    ref = reference.crop(box)
    original, current = ink_field(ref), ink_field(rendered)
    gy, gx = np.gradient(original) if min(original.shape)>1 else (np.zeros_like(original),np.zeros_like(original))
    xx, xy, yy = (ndimage.gaussian_filter(v, 2) for v in (gx*gx, gx*gy, gy*gy))
    plate = background(ref, "white") if overlay else None
    draw = ImageDraw.Draw(plate) if plate else None
    result = []
    step = .5
    flank = 4
    offsets = np.arange(-radius-flank, radius+flank+step, step)
    side = int(flank/step)
    for route in routes:
        data = np.asarray(route["points"])
        fraction, centers, normals = data[:,0], data[:,1:3]-box[:2], data[:,3:5]
        positions = centers[:,None,:]+normals[:,None,:]*offsets[None,:,None]
        def contrast(values):
            return np.minimum(values[:,:-2*side], values[:,2*side:])-values[:,side:-side]
        profiles = sample(original,positions)
        ridges = contrast(profiles)
        visible = contrast(sample(current,positions))[:,radius*2-2:radius*2+3].max(axis=1)>=9
        picks = []
        for i, profile in enumerate(ridges):
            candidates, _ = find_peaks(profile, height=10, prominence=5)
            if not data[i,5] or not visible[i] or not len(candidates):
                continue
            order = candidates[np.argsort(profile[candidates])[::-1]]
            peak = order[0]
            if len(order)>1 and profile[order[1]] >= profile[peak]*.60:
                continue
            delta = (peak-radius*2)*step
            pos = centers[i]+normals[i]*delta
            ends = pos+np.array([[-flank],[flank]])*normals[i]
            if ends.min()<.5 or np.any(ends.max(axis=0)>np.array(ref.size)-.5):
                continue
            nx,ny = normals[i]
            a,b,c = (float(sample(v,pos[None,:])[0]) for v in (xx,xy,yy))
            # Reject crossings and ridges with a different local tangent.
            if (a*nx*nx+2*b*nx*ny+c*ny*ny)<.78*(a+c+1):
                continue
            # Full width at half of the weaker bank's contrast.
            k = peak+side
            raw = profiles[i]
            level = raw[k]+profile[peak]/2
            lower = np.flatnonzero(raw[:k]>=level)
            upper = np.flatnonzero(raw[k+1:]>=level)
            if not len(lower) or not len(upper):
                continue
            lo,hi = lower[-1],k+1+upper[0]
            l = lo+(raw[lo]-level)/max(1e-6,raw[lo]-raw[lo+1])
            r = hi-(raw[hi]-level)/max(1e-6,raw[hi]-raw[hi-1])
            picks.append((i,delta,(r-l)*step))
        spans = []
        for start,end in [(0,1/3),(1/3,2/3),(2/3,1.000001)]:
            section = [p for p in picks if start<=fraction[p[0]]<end]
            total = int(np.sum((fraction>=start)&(fraction<end)))
            if not total:
                continue
            good = len(section)>=3 and len(section)>=.4*total
            spans.append({"part":["起段","中段","末段"][round(start*3)],"reliable":len(section),"samples":total,
                          "offset_px":round(float(np.median([p[1] for p in section])),2) if good else None,
                          "width_px":round(float(np.median([p[2] for p in section])),2) if good else None})
        # A short, coherent excursion can disappear in a median over one third.
        # Split runs at rejected samples, crop re-entry, and a change of direction.
        drift_runs=[]
        for i,delta,width in picks:
            if abs(delta)<1.5:
                continue
            if (not drift_runs or i!=drift_runs[-1][-1][0]+1 or
                    delta*drift_runs[-1][-1][1]<0 or
                    np.linalg.norm(centers[i]-centers[i-1])>4):
                drift_runs.append([])
            drift_runs[-1].append((i,delta))
        runs=[run for run in drift_runs if len(run)>=3]
        strongest=None
        if runs:
            run=max(runs,key=lambda run:sum(abs(delta) for _,delta in run))
            correction=np.median([normals[i]*delta for i,delta in run],axis=0)
            strongest={"from":round(float(fraction[run[0][0]]),3),"to":round(float(fraction[run[-1][0]]),3),
                       "dx_px":round(float(correction[0]),2),"dy_px":round(float(correction[1]),2)}
        if draw:
            for center in centers:
                draw.point(tuple(center),fill="#009aca")
            for i,delta,_ in picks:
                point=centers[i]+delta*normals[i]
                draw.point(tuple(point),fill="#e6256a")
            draw.text(tuple(centers[len(centers)//2]+[3,2]),route["id"],fill="white",stroke_fill="#333",stroke_width=1)
        result.append({"id":route["id"],"sections":spans,"drift":strongest})
    return result, plate
