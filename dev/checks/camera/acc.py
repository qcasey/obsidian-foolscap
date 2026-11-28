import numpy as np, cv2
from load import get
import tip as T
from series import penmask
OFF={'Noteful':(-1.0,-1.0),'Foolscap':(-1.0,0.0)}
for name in ('Noteful','Foolscap'):
    a,t=get(name); B=T.paper(name); tip=np.load(f'{name}_tip.npy'); R=np.load(f'{name}_R_tight.npy'); sh=np.load(f'{name}_shift.npy')[:,:2]
    dev=[];curv=[];width=[]
    for j in R[:,0].astype(int):
        k=j+50
        if np.abs(sh[j:k+1]-sh[j]).max()>0.7: continue
        D,keep=penmask(a[k],B); D=cv2.GaussianBlur(D,(0,0),1.2)
        x,y=tip[j,:2]+np.array(OFF[name]); xi,yi=int(round(x)),int(round(y))
        if keep[max(0,yi-9):yi+10, max(0,xi-9):xi+10].any(): continue
        # direction of travel, and the ink's profile across it
        v=tip[j+2,:2]-tip[j-2,:2]; sp=np.hypot(*v)
        if sp<1.5: continue
        nrm=np.array([-v[1],v[0]])/sp
        s=np.arange(-7,7.01,0.5)
        prof=cv2.remap(D,(x+s*nrm[0]).astype(np.float32)[None],(y+s*nrm[1]).astype(np.float32)[None],cv2.INTER_LINEAR)[0]
        if prof.max()<60: continue
        w=prof-prof.min(); w[w<0.3*w.max()]=0          # the stroke nearest the path, not a neighbour
        i0=np.argmax(prof[10:19])+10
        # walk out from the peak nearest the path to isolate one stroke
        l=i0
        while l>0 and w[l-1]>0: l-=1
        r=i0
        while r<len(w)-1 and w[r+1]>0: r+=1
        c=(s[l:r+1]*w[l:r+1]).sum()/w[l:r+1].sum(); dev.append(c)
        half=prof>=prof[i0]/2; width.append(half[l:r+1].sum()*0.5)
        v1=tip[j,:2]-tip[j-4,:2]; v2=tip[j+4,:2]-tip[j,:2]
        ang=np.degrees(np.arccos(np.clip(v1@v2/(np.hypot(*v1)*np.hypot(*v2)+1e-9),-1,1))); curv.append(ang)
    dev=np.array(dev);curv=np.array(curv);width=np.array(width)
    print(f'{name:9s} n={len(dev)}  ink centre vs tip path, across the stroke (px): median |d| {np.median(np.abs(dev)):.2f}, p90 {np.percentile(np.abs(dev),90):.2f}, mean signed {dev.mean():+.2f};  on bends (>25 deg in 33 ms, n={int((curv>25).sum())}): median |d| {np.median(np.abs(dev[curv>25])):.2f}; straight: {np.median(np.abs(dev[curv<=10])):.2f};  line width at half darkness {np.median(width):.1f} px')
