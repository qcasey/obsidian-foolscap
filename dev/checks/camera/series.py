import numpy as np, cv2, sys
from load import get
import tip as T
E5=cv2.getStructuringElement(cv2.MORPH_ELLIPSE,(5,5))
E9=cv2.getStructuringElement(cv2.MORPH_ELLIPSE,(9,9))
def penmask(f,B,xmax=1700):
    D=B-f.astype(np.float32)
    m=(D>40).astype(np.uint8); m[:, xmax:]=0
    o=cv2.morphologyEx(m,cv2.MORPH_OPEN,T.K)
    n,lab,st,_=cv2.connectedComponentsWithStats(o,8)
    keep=np.zeros_like(o)
    for k in range(1,n):
        if st[k][4]>=800: keep[lab==k]=1     # pen, fingers; not ink
    return D,keep
def calib(name,lag=50):
    a,t=get(name); B=T.paper(name); tip=np.load(f'{name}_tip.npy')
    offs=np.arange(-14,15)
    acc=np.zeros((len(offs),len(offs))); n=0
    for j in range(200,len(a)-lag-1,7):
        if np.isnan(tip[j,0]) : continue
        D=B-a[j+lag].astype(np.float32); D=cv2.GaussianBlur(D,(0,0),1.0)
        x,y=tip[j,0],tip[j,1]
        xi=int(round(x)); yi=int(round(y))
        if not (20<yi<a.shape[1]-20 and 20<xi<1680): continue
        patch=D[yi-14:yi+15, xi-14:xi+15]
        acc+=np.clip(patch,0,150); n+=1
    acc/=n
    k=np.unravel_index(acc.argmax(),acc.shape)
    return acc,(offs[k[1]],offs[k[0]]),n
if __name__=='__main__':
    np.set_printoptions(linewidth=250,precision=0,suppress=True)
    for name in ('Noteful','Foolscap'):
        acc,off,n=calib(name); print(name,'offset of ink from tracked point (dx,dy):',off,'n',n,'peak',acc.max().round(1),'mean',acc.mean().round(1))
        print(acc[::2,::2])
        np.save(f'{name}_offmap.npy',acc)
