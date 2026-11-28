import os
import numpy as np, subprocess
def patch(name,x0,y0,w,h):
    f=f"{os.environ.get('CLIPS', '.')}/{name}.MOV"
    p=subprocess.Popen(['ffmpeg','-v','error','-i',f,'-fps_mode','passthrough','-vf',f'crop={w}:{h}:{x0}:{y0}','-pix_fmt','gray','-f','rawvideo','-'],stdout=subprocess.PIPE)
    return np.frombuffer(p.stdout.read(),np.uint8).reshape(-1,h,w)
def shifts(P):
    ref=np.median(P[len(P)//2-100:len(P)//2+100:10],0)
    win=np.outer(np.hanning(P.shape[1]),np.hanning(P.shape[2]))
    R=np.conj(np.fft.rfft2((ref-ref.mean())*win))
    out=[]
    for A in P:
        F=np.fft.rfft2((A-A.mean())*win)*R
        r=np.fft.irfft2(F/(np.abs(F)+1e-6),s=A.shape)
        k=np.unravel_index(r.argmax(),r.shape)
        def sub(v,i,n):
            a,b,c=v[(i-1)%n],v[i],v[(i+1)%n]; d=a-2*b+c
            return ((i+n//2)%n-n//2)+(0.5*(a-c)/d if d!=0 else 0)
        out.append((sub(r[:,k[1]],k[0],A.shape[0]),sub(r[k[0],:],k[1],A.shape[1]),r.max()))
    return np.array(out)
for name,box in (('Noteful',(100,860,1200,128)),('Foolscap',(500,880,800,128))):
    P=patch(name,*box); s=shifts(P); np.save(f'{name}_shift.npy',s)
    print(name,P.shape,'dy range',s[:,0].min(),s[:,0].max(),'dx range',s[:,1].min(),s[:,1].max(),'peak min',s[:,2].min())
    for i in range(0,len(s),200): print('  ',i,np.round(s[i],2))
