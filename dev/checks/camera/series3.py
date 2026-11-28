import numpy as np, cv2
from load import get
import tip as T
from series import penmask
from nib import silhouette
W=72; PRE=24
OFF={'Noteful':(-1.0,-1.0),'Foolscap':(-1.0,0.0)}
E2=cv2.getStructuringElement(cv2.MORPH_ELLIPSE,(5,5)); E4=cv2.getStructuringElement(cv2.MORPH_ELLIPSE,(9,9))
def run(name):
    a,t=get(name); B=T.paper(name); tip=np.load(f'{name}_tip.npy'); n=len(a)
    q=tip[:,:2]+np.array(OFF[name])
    PD=np.full((n,PRE),np.nan,np.float32); PC=np.ones((n,PRE),bool); SD=np.full((n,W),np.nan,np.float32); SM=np.full((n,W),np.nan,np.float32); C2=np.ones((n,W),bool); C4=np.ones((n,W),bool)
    for k in range(n):
        j0=max(0,k-W+1); js=np.arange(j0,k+1); js=js[~np.isnan(q[js,0])]
        if len(js)==0: continue
        D,keep=penmask(a[k],B)
        if not np.isnan(tip[k,0]): keep=keep|silhouette(keep.shape,tip[k])
        D=cv2.GaussianBlur(D,(0,0),1.0); DM=cv2.dilate(D,E2)
        c2=cv2.dilate(keep,E2); c4=cv2.dilate(keep,E4)
        mapx=q[js,0].astype(np.float32)[None]; mapy=q[js,1].astype(np.float32)[None]
        SD[js,k-js]=cv2.remap(D,mapx,mapy,cv2.INTER_LINEAR,borderMode=cv2.BORDER_REPLICATE)[0]
        yi=np.clip(np.round(q[js,1]).astype(int),0,D.shape[0]-1); xi=np.clip(np.round(q[js,0]).astype(int),0,D.shape[1]-1)
        SM[js,k-js]=DM[yi,xi]; C2[js,k-js]=c2[yi,xi]>0; C4[js,k-js]=c4[yi,xi]>0
        fs=np.arange(k+1,min(n,k+PRE+1)); fs=fs[~np.isnan(q[fs,0])]      # points the pen has not reached yet
        if len(fs):
            yi=np.clip(np.round(q[fs,1]).astype(int),0,D.shape[0]-1); xi=np.clip(np.round(q[fs,0]).astype(int),0,D.shape[1]-1)
            PD[fs,fs-k-1]=DM[yi,xi]; PC[fs,fs-k-1]=c4[yi,xi]>0
    np.savez(f'{name}_S.npz',SD=SD,SM=SM,C2=C2,C4=C4,PD=PD,PC=PC)
for name in ('Noteful','Foolscap'): run(name); print(name,'done')
