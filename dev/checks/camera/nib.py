import numpy as np, cv2
RHO=6.5; BACK=2.0
def silhouette(shape,tp):
    """tp: row of tip.npy for the frame. The pen near its end, drawn from the fitted edges and a round end."""
    x,y,aL,bL,aR,bR,low=tp[:7]; ux,uy=tp[10],tp[11]
    m=np.zeros(shape,np.uint8)
    cx,cy=x-ux*BACK,y-uy*BACK
    y0=max(0.0,low-70)
    # the cone between the edges from well up the pen down to the centre of the round end
    pts=np.array([[aL*y0+bL,y0],[aR*y0+bR,y0],[aR*cy+bR,cy],[aL*cy+bL,cy]],np.float32)
    cv2.fillPoly(m,[np.round(pts*16).astype(np.int32)],1,shift=4)
    cv2.circle(m,(int(round(cx*16)),int(round(cy*16))),int(round(RHO*16)),1,-1,shift=4)
    return m
if __name__=='__main__':
    from load import get
    for name in ('Noteful','Foolscap'):
        a,t=get(name); tip=np.load(f'{name}_tip.npy')
        v=np.full(len(t),np.nan)
        v[2:-2]=np.hypot(tip[4:,0]-tip[:-4,0],tip[4:,1]-tip[:-4,1])/(t[4:]-t[:-4])
        fast=np.argsort(np.nan_to_num(v))[::-1]
        pick=[]; 
        for i in fast:
            if all(abs(i-p)>60 for p in pick) and v[i]<3000: pick.append(i)
            if len(pick)==8: break
        tiles=[]
        for i in pick:
            x,y=tip[i,:2]; x0=int(x)-45; y0=int(y)-40
            c=a[i][y0:y0+70, x0:x0+90]
            m=silhouette(a[i].shape,tip[i])[y0:y0+70, x0:x0+90]
            c=cv2.cvtColor(cv2.resize(c,None,fx=6,fy=6,interpolation=cv2.INTER_CUBIC),cv2.COLOR_GRAY2BGR)
            cs,_=cv2.findContours(cv2.resize(m,None,fx=6,fy=6,interpolation=cv2.INTER_NEAREST),cv2.RETR_EXTERNAL,cv2.CHAIN_APPROX_NONE)
            cv2.drawContours(c,cs,-1,(0,255,0),1)
            cv2.circle(c,(int((x-x0)*6),int((y-y0)*6)),3,(0,0,255),-1)
            cv2.putText(c,f'{i} v={v[i]:.0f}',(5,15),cv2.FONT_HERSHEY_SIMPLEX,0.5,(255,0,0),1)
            tiles.append(c)
        cv2.imwrite(f'{name}_nib.png',np.vstack([np.hstack(tiles[:4]),np.hstack(tiles[4:])]))
        print(name,'speed px/s percentiles 50/75/90/99',np.nanpercentile(v,[50,75,90,99]).round(0))
