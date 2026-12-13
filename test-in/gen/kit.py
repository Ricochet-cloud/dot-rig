from PIL import Image, ImageDraw
import numpy as np
W=64
def setW(n):
    global W; W=n
def blank(): return np.zeros((W,W),bool)
DIG={'0':['111','101','101','101','111'],'1':['010','110','010','010','111'],'2':['111','001','111','100','111'],'4':['101','101','111','001','001'],'6':['111','100','111','101','111'],'8':['111','101','111','101','111']}
def digits(c,txt,x,y,col,sc=1):
    for ch in txt:
        for r,row in enumerate(DIG[ch]):
            for q,v in enumerate(row):
                if v=='1':
                    c.a[y+r*sc:y+(r+1)*sc, x+q*sc:x+(q+1)*sc]=hexc(col)
        x+=4*sc
def ell(b): m=Image.new('1',(W,W));ImageDraw.Draw(m).ellipse(b,fill=1);return np.array(m,bool)
def poly(p): m=Image.new('1',(W,W));ImageDraw.Draw(m).polygon(p,fill=1);return np.array(m,bool)
def rect(b): m=Image.new('1',(W,W));ImageDraw.Draw(m).rectangle(b,fill=1);return np.array(m,bool)
def shift(m,dx,dy):
    o=np.zeros_like(m)
    ys=slice(max(dy,0),W+min(dy,0)); yd=slice(max(-dy,0),W+min(-dy,0))
    xs=slice(max(dx,0),W+min(dx,0)); xd=slice(max(-dx,0),W+min(-dx,0))
    o[ys,xs]=m[yd,xd]; return o
def hexc(h): h=h.lstrip('#'); return tuple(int(h[i:i+2],16) for i in (0,2,4))+(255,)
class Can:
    def __init__(s): s.a=np.zeros((W,W,4),np.uint8)
    def fill(s,m,c): s.a[m]=hexc(c)
    def shaded(s,m,base,light,dark,k=2,outline=None):
        s.a[m]=hexc(base)
        lt=m & ~shift(m,k,k); dk=m & ~shift(m,-k,-k)
        s.a[dk]=hexc(dark); s.a[lt & ~dk]=hexc(light)
    def px(s,pts,c):
        for x,y in pts: s.a[y,x]=hexc(c)
    def save(s,p):
        im=Image.fromarray(s.a,'RGBA'); im.save(p); return im
def dil(m): return m|shift(m,1,0)|shift(m,-1,0)|shift(m,0,1)|shift(m,0,-1)
def part(c,m,base,light,dark,k=2,ol='#2a1c33'):
    if ol: c.a[dil(m)&~m]=hexc(ol)
    c.shaded(m,base,light,dark,k)
def eye(c,x,y,h=4,w=3,col='#1b1226',shine='#ffffff'):
    for yy in range(y,y+h):
        for xx in range(x,x+w): c.a[yy,xx]=hexc(col)
    c.a[y,x]=hexc(shine)
    if h>=4 and w>=3: c.a[y+1,x]=hexc(shine)
def blush(c,x,y,col='#ff8fa3'):
    c.a[y,x]=hexc(col); c.a[y,x+1]=hexc(col)
