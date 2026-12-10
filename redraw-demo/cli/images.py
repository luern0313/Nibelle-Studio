"""Crop in reference-image pixels, keeping inspection guides out of the clean image."""
import math
import os
import tempfile
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageOps


def read_image(path):
    with Image.open(path) as source:
        return ImageOps.exif_transpose(source).convert("RGBA")


def crop_box(size, region=None, context=0):
    width,height=size
    if region is None:
        return (0,0,width,height)
    x,y,w,h=region
    if min(x,y)<0 or min(w,h)<=0 or x+w>width or y+h>height:
        raise ValueError(f"区域 {region} 超出原图 {width} × {height}")
    return (max(0,x-context),max(0,y-context),min(width,x+w+context),min(height,y+h+context))


def xywh(box):
    x,y,r,b=box
    return [x,y,r-x,b-y]


def scaled_box(box, native, pixels):
    # Round the two edges independently, exactly as on the full scaled pixel grid.
    return tuple((2*v*pixels[i%2]+native[i%2])//(2*native[i%2]) for i,v in enumerate(box))


def background(image, color):
    if color=="transparent":
        return image
    canvas=Image.new("RGBA",image.size,color)
    canvas.alpha_composite(image)
    return canvas


def atomic_write(path, writer):
    path=Path(path)
    path.parent.mkdir(parents=True,exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=path.parent,delete=False) as f:
        tmp=Path(f.name)
    try:
        writer(tmp)
        os.replace(tmp,path)
    finally:
        tmp.unlink(missing_ok=True)


def save_png(image,path):
    atomic_write(path,lambda tmp:image.save(tmp,format="PNG"))


def guide_path(out):
    return out.with_name(out.stem+".guide.png")


def reference_view(image, box, region, grid, gray, edges):
    if edges:
        # Include the 3x3 kernel's neighbours at the edges of an interior crop.
        outer=crop_box(image.size,xywh(box),1)
        window=background(image.crop(outer),"white").convert("L").filter(ImageFilter.FIND_EDGES)
        guide=window.crop((box[0]-outer[0],box[1]-outer[1],box[2]-outer[0],box[3]-outer[1])).convert("RGBA")
    elif gray:
        guide=ImageOps.grayscale(background(image.crop(box),"white")).convert("RGBA")
    else:
        guide=image.crop(box)
    overlay=Image.new("RGBA",guide.size)
    draw=ImageDraw.Draw(overlay)
    left,top=box[:2]
    if grid:
        label_step=grid*max(1,math.ceil(40/grid))
        for x in range((-left)%grid,guide.width,grid):
            draw.line((x,0,x,guide.height),fill=(44,88,104,115))
            if (left+x)%label_step==0 and x+3+draw.textlength(str(left+x))<=guide.width:
                draw.text((x+2,1),str(left+x),fill="white",stroke_width=1,stroke_fill="#253136")
        for y in range((-top)%grid,guide.height,grid):
            draw.line((0,y,guide.width,y),fill=(44,88,104,115))
            if (top+y)%label_step==0 and y+12<=guide.height:
                draw.text((2,y+1),str(top+y),fill="white",stroke_width=1,stroke_fill="#253136")
    if region and xywh(box)!=list(region):
        x,y,w,h=region
        draw.rectangle((x-left,y-top,x+w-1-left,y+h-1-top),outline=(36,178,159,220))
    return Image.alpha_composite(guide,overlay)
