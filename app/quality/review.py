"""Measure ink and colour along reference paths for CLI compare --routes."""
import cv2
import numpy as np
from scipy import ndimage
from scipy.interpolate import CubicSpline


def measure_routes(ref, candidate, routes, domain=None):
    def gray(image):
        return cv2.GaussianBlur(cv2.cvtColor(image,cv2.COLOR_RGB2GRAY).astype("float32"),(0,0),.65)
    original, drawn = gray(ref), gray(candidate)
    result = {}
    if not isinstance(routes,dict):
        raise ValueError("笔路 JSON 需要用名称对应一组 [x,y] 坐标")
    def within_domain(points):
        x,y=np.floor(points).astype(int).T
        h,w=domain.shape
        return (x>=0)&(x<w)&(y>=0)&(y<h)&domain[y.clip(0,h-1),x.clip(0,w-1)]
    for name, anchors in routes.items():
        anchors = np.asarray(anchors, dtype=float)
        if anchors.ndim!=2 or anchors.shape[1]!=2 or len(anchors)<2 or not np.isfinite(anchors).all():
            raise ValueError(f"笔路 {name} 至少需要两个有效的 [x,y] 坐标")
        if (anchors<0).any() or (anchors[:,0]>=ref.shape[1]).any() or (anchors[:,1]>=ref.shape[0]).any():
            raise ValueError(f"笔路 {name} 的坐标超出原图")
        arc = np.r_[0, np.cumsum(np.linalg.norm(np.diff(anchors, axis=0), axis=1))]
        if (np.diff(arc)<=0).any():
            raise ValueError(f"笔路 {name} 含有相邻重复点")
        curve = CubicSpline(arc, anchors, bc_type="natural")
        t = np.arange(0, arc[-1], 1.)
        p, tangent = curve(t), curve(t, 1)
        speed=np.linalg.norm(tangent, axis=1)
        norm = tangent[:, ::-1] * [-1, 1] / np.maximum(speed,1e-12)[:, None]
        offsets = np.arange(-8, 8.01, .25)
        points = p[:, None] + offsets[None, :, None]*norm[:, None]
        def locate(image, center):
            def sample(shift):
                xy = points + shift*norm[:,None]
                return ndimage.map_coordinates(image,[xy[:,:,1]-.5,xy[:,:,0]-.5],order=1,mode="nearest")
            contrast = np.minimum(sample(-3.5), sample(3.5)) - sample(0)
            distance = abs(offsets[None,:] - center[:,None])
            response = np.where(distance <= 4, contrast - 2.5*distance, -np.inf)
            idx = np.argmax(response, axis=1)
            return offsets[idx], contrast[np.arange(len(idx)),idx] >= 14
        a, valid = locate(original,np.zeros(len(t)))
        b, visible = locate(drawn,a)
        xy = p + a[:,None]*norm
        valid &= speed>1e-12
        if domain is not None:
            valid &= within_domain(xy)
        good = valid & visible
        residuals = []
        for piece in ndimage.find_objects(ndimage.label(good)[0]):
            delta = (b-a)[piece]
            if len(delta)>=12:
                residuals.extend(abs(delta-ndimage.gaussian_filter1d(delta,4,mode="nearest"))[2:-2])
        gaps = ndimage.find_objects(ndimage.label(valid & ~visible)[0])
        # Test colour at fixed reference coordinates, even when the candidate line has wandered.
        banks = xy[:,None] + norm[:,None]*np.array([-3.5,3.5])[None,:,None]
        def rgb_at(image, points):
            return cv2.remap(image.astype("float32"),(points[:,:,0]-.5).astype("float32"),
                             (points[:,:,1]-.5).astype("float32"),cv2.INTER_LINEAR,borderMode=cv2.BORDER_REPLICATE)
        original_banks, candidate_banks = rgb_at(ref,banks), rgb_at(candidate,banks)
        correct_error = abs(original_banks-candidate_banks).mean(2)
        opposite_error = abs(original_banks[:,::-1]-candidate_banks).mean(2)
        bank_valid=valid.copy()
        if domain is not None:
            bank_valid &= within_domain(banks[:,0]) & within_domain(banks[:,1])
        distinct = bank_valid & (abs(original_banks[:,0]-original_banks[:,1]).mean(1)>24)
        result[name] = {
            "reference_samples": int(valid.sum()),
            "coverage": round(float(good.sum()/valid.sum()),3) if valid.any() else None,
            "longest_gap_px": max((s[0].stop-s[0].start for s in gaps),default=0),
            "offset_p95_px": round(float(np.percentile(abs(b[good]-a[good]),95)),2) if good.any() else None,
            "local_wobble_p95_px": round(float(np.percentile(residuals,95)),2) if residuals else None,
            "bank_rgb_mae": round(float(correct_error[bank_valid].mean()),2) if bank_valid.any() else None,
            "distinct_bank_samples": int(distinct.sum()*2),
            "wrong_bank_samples": int((opposite_error[distinct]+5<correct_error[distinct]).sum())}
    return result
