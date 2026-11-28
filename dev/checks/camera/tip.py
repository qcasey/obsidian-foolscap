import numpy as np, cv2
from load import get
WREF=18.0
K=cv2.getStructuringElement(cv2.MORPH_ELLIPSE,(11,11))
def paper(name):
    c=np.load(f'{name}_clean.npy')  # temporal max (lines smeared away)
    return cv2.GaussianBlur(c,(0,0),12).astype(np.float32)
def fitline(ys,xs):
    # robust x = a*y + b
    ys=np.asarray(ys,float); xs=np.asarray(xs,float)
    w=np.ones(len(ys))
    for _ in range(6):
        A=np.c_[ys,np.ones(len(ys))]*w[:,None]
        a,b=np.linalg.lstsq(A,xs*w,rcond=None)[0]
        r=xs-(a*ys+b); s=max(0.4,1.4826*np.median(np.abs(r)))
        w=1/(1+(r/(2*s))**2)
    return a,b,np.median(np.abs(r))
def track(f,B,xmax=1700):
    """returns apex x,y, axis slope info, or None"""
    D=B-f.astype(np.float32)
    m=(D>40).astype(np.uint8); m[:, xmax:]=0
    o=cv2.morphologyEx(m,cv2.MORPH_OPEN,K)
    n,lab,st,_=cv2.connectedComponentsWithStats(o,8)
    best=None
    for k in range(1,n):
        x,y,w,h,area=st[k]
        if y>2 or area<800: continue      # must come in from the top of the band
        low=y+h-1
        if best is None or low>best[0]: best=(low,k)
    if best is None: return None
    low,k=best
    comp=(lab==k)
    xs=np.where(comp[low])[0]; cx=xs.mean()
    # the blob must be narrow at its lowest end (a nib, not a knuckle)
    L=[];R=[];Y=[]
    c=cx
    for r in range(low-10,max(low-70,1),-1):
        row=comp[r]; xs=np.where(row)[0]
        if len(xs)==0: break
        # contiguous run nearest c
        runs=np.split(xs,np.where(np.diff(xs)>1)[0]+1)
        run=min(runs,key=lambda q:abs(q.mean()-c)); c=run.mean()
        if len(run)>70: break
        g=D[r]
        def edge(i,step):
            # walk outward from inside the pen until darkness falls under half the pen's
            ref=np.median(g[run]); half=ref/2
            j=i
            while 0<j+step<len(g)-1 and g[j+step]>half: j+=step
            a,b=g[j],g[j+step]
            return j+step*((a-half)/(a-b) if a!=b else 0.5)
        L.append(edge(int(run[0]),-1)); R.append(edge(int(run[-1]),1)); Y.append(r)
    if len(Y)<20: return None
    aL,bL,eL=fitline(Y,L); aR,bR,eR=fitline(Y,R)
    if abs(aL-aR)<1e-3: return None
    y=(bR-bL)/(aL-aR); x=aL*y+bL            # where the two edges of the cone would meet
    if not (low-5<y<low+80): return None
    dl=np.array([aL,1.0]); dl/=np.hypot(*dl); dr=np.array([aR,1.0]); dr/=np.hypot(*dr)
    u=dl+dr; u/=np.hypot(*u)                 # along the pen, pointing down the page (x,y)
    tan=np.tan(np.arccos(np.clip(dl@dr,-1,1))/2)
    s=WREF/(2*tan)                           # how far back from that point the cone is WREF wide
    tx,ty=x-u[0]*s,y-u[1]*s
    return tx,ty,aL,bL,aR,bR,low,max(eL,eR),x,y,u[0],u[1]
if __name__=='__main__':
    import sys
    for name in ('Noteful','Foolscap'):
        a,t=get(name); B=paper(name)
        out=np.full((len(a),12),np.nan)
        for i in range(len(a)):
            r=track(a[i],B)
            if r: out[i]=r
        np.save(f'{name}_tip.npy',out)
        ok=~np.isnan(out[:,0]); print(name,'tracked',ok.sum(),'of',len(a),'edge resid median',np.nanmedian(out[:,7]))
