import os
import numpy as np, subprocess, sys
H=340
def build(name, y0):
    f=f"{os.environ.get('CLIPS', '.')}/{name}.MOV"
    t=np.array([float(x) for x in open(f'{name}.pts') if x.strip()])
    n=len(t)
    out=np.lib.format.open_memmap(f'{name}_band.npy','w+',np.uint8,(n,H,1920))
    p=subprocess.Popen(['ffmpeg','-v','error','-i',f,'-fps_mode','passthrough','-vf',f'crop=1920:{H}:0:{y0}','-pix_fmt','gray','-f','rawvideo','-'],stdout=subprocess.PIPE)
    i=0
    while True:
        b=p.stdout.read(H*1920)
        if len(b)<H*1920: break
        out[i]=np.frombuffer(b,np.uint8).reshape(H,1920); i+=1
    assert i==n,(i,n)
    out.flush(); np.save(f'{name}_t.npy',t)
def get(name):
    return np.load(f'{name}_band.npy',mmap_mode='r'), np.load(f'{name}_t.npy')
if __name__=='__main__':
    for name,y0 in (('Noteful',480),('Foolscap',340)):
        build(name,y0); a,t=get(name); print(name,a.shape)
