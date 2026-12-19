"""Dark-core evidence and native-space correspondence for aligned RGB images."""
import math

import cv2
import numpy as np
from scipy.spatial import cKDTree
from skimage.morphology import skeletonize

PAPER = (247, 245, 239)


def disk(d):
    return cv2.getStructuringElement(cv2.MORPH_ELLIPSE,(d,d))


def evidence(rgb,domain):
    # A uniform colour boundary can be very sharp. Require a darker core between two lighter banks.
    image=rgb.copy()
    image[~domain]=PAPER
    gray=cv2.cvtColor(image,cv2.COLOR_RGB2GRAY).astype("float32")
    sm=cv2.GaussianBlur(gray,(0,0),.75)
    response=np.zeros_like(sm)
    for radius in (3,5,8):
        for angle in np.arange(10)*np.pi/10:
            dx,dy=round(radius*math.cos(angle)),round(radius*math.sin(angle))
            a=np.roll(sm,(dy,dx),(0,1));b=np.roll(sm,(-dy,-dx),(0,1))
            np.maximum(response,np.minimum(a,b)-sm,out=response)
    weak=(response>=8)&(gray<218)&domain
    strong=(response>=18)&(gray<203)&domain
    n,labels=cv2.connectedComponents(weak.astype("uint8"),8)
    keep=np.zeros(n,bool)
    keep[np.unique(labels[strong])]=True
    keep[0]=False
    ridge=skeletonize(keep[labels])
    gx=cv2.Sobel(sm,-1,1,0,scale=.125)
    gy=cv2.Sobel(sm,-1,0,1,scale=.125)
    xx=cv2.GaussianBlur(gx*gx,(0,0),2)
    xy=cv2.GaussianBlur(gx*gy,(0,0),2)
    yy=cv2.GaussianBlur(gy*gy,(0,0),2)
    angle=.5*np.arctan2(2*xy,xx-yy)
    coherence=np.hypot(xx-yy,2*xy)/(xx+yy+1e-6)
    return ridge,angle,coherence


def correspondence(a,b):
    sy,sx=np.nonzero(a[0]);ty,tx=np.nonzero(b[0])
    if not len(tx):
        return sy,sx,np.zeros(len(sx),bool),np.zeros(len(sx),bool)
    if not len(sx):
        return sy,sx,np.zeros(0,bool),np.zeros(0,bool)
    dist,idx=cKDTree(np.column_stack((ty,tx))).query(np.column_stack((sy,sx)),k=min(12,len(tx)),distance_upper_bound=3.01,workers=-1)
    dist=dist.reshape(len(sx),-1);idx=idx.reshape(len(sx),-1)
    safe=np.minimum(idx,len(tx)-1)
    delta=np.abs(a[1][sy,sx,None]-b[1][ty,tx][safe])
    delta=np.minimum(delta,np.pi-delta)
    reliable=(a[2][sy,sx,None]>.35)&(b[2][ty,tx][safe]>.35)
    near=dist<=2.25
    ok=np.any(near&((delta<np.deg2rad(32))|~reliable),axis=1)
    twist=near.any(1)&~ok
    return sy,sx,ok,twist


def flags(shape,match):
    y,x,ok,twist=match
    found=np.zeros(shape,bool);wrong=np.zeros(shape,bool)
    found[y[ok],x[ok]]=True;wrong[y[twist],x[twist]]=True
    return found,wrong


def overlay_flags(image,missing,extra,angle):
    result=(image.astype("float32")*.55+112).clip(0,255).astype("uint8")
    for mask,color in [(missing,(202,35,67)),(extra,(0,123,159)),(angle,(209,133,12))]:
        result[cv2.dilate(mask.astype("uint8"),disk(3)).astype(bool)]=color
    return result


