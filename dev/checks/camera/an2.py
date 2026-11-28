import numpy as np
def points(name,variant='tight'):
    S=np.load(f'{name}_S.npz'); t=np.load(f'{name}_t.npy'); tip=np.load(f'{name}_tip.npy'); sh=np.load(f'{name}_shift.npy')[:,:2]
    d_all,c_all=(S['SD'],S['C2']) if variant=='tight' else (S['SM'],S['C4'])
    SM=S['SM']; C4=S['C4']; PD=S['PD']; PC=S['PC']
    n,W=d_all.shape
    down=np.zeros(n,bool); fin=np.zeros(n)
    for j in range(n-W):
        if np.isnan(tip[j,0]): continue
        late=SM[j,30:70][~C4[j,30:70]]
        pre=PD[j,5:][~PC[j,5:]]                  # what was here 25 to 100 ms before the pen arrived
        if len(pre)>=4 and np.median(pre)>45: continue      # already inked before the pen got here: a crossing or a retrace
        if len(late)>=12 and np.percentile(late,40)>=60:
            down[j]=True
            l2=d_all[j,30:70][~c_all[j,30:70]]; fin[j]=np.median(l2) if len(l2) else 0
    rows=[]
    for j in range(8,n-W-8):
        if not down[j-3:j+4].all() or fin[j]<50: continue
        if np.isnan(tip[j-2:j+3,0]).any(): continue
        v=(tip[j+2,:2]-tip[j-2,:2])/(t[j+2]-t[j-2]); sp=np.hypot(*v)
        d=d_all[j]; c=c_all[j]; thr=fin[j]/2
        unc=np.where(~c & ~np.r_[c[1:],False])[0]
        if len(unc)==0 or unc[0]>45: continue
        A=unc[0]
        if np.abs(sh[j:j+A+14]-sh[j]).max()>1.5: continue
        tA=(t[j+A]-t[j])*1e3
        if d[A]>=thr: rows.append((j,sp,1,0.0,tA,tA))
        else:
            ks=np.where((d[A:]>=thr)&~c[A:])[0]
            if len(ks)==0: continue
            k=A+ks[0]
            rows.append((j,sp,0,(t[j+k-1]-t[j])*1e3,(t[j+k]-t[j])*1e3,tA))
    return np.array(rows)
def turnbull(lo,hi,grid):
    # NPMLE of the distribution on grid cells from intervals (lo,hi]
    cells=np.c_[grid[:-1],grid[1:]]
    Aij=((cells[None,:,0]>=lo[:,None]-1e-9)&(cells[None,:,1]<=hi[:,None]+1e-9)).astype(float)
    ok=Aij.sum(1)>0; Aij=Aij[ok]
    p=np.ones(len(cells))/len(cells)
    for _ in range(3000):
        w=Aij*p; w/=w.sum(1,keepdims=True); p2=w.mean(0)
        if np.abs(p2-p).max()<1e-7: p=p2; break
        p=p2
    return p
def quant(p,grid,qs):
    c=np.r_[0,np.cumsum(p)]
    return [float(np.interp(q,c,grid)) for q in qs]
if __name__=='__main__':
    grid=np.arange(0,200.1,4.1667); rng=np.random.default_rng(1)
    for variant in ('tight',):
        for name in ('Noteful','Foolscap'):
            R=points(name,variant); np.save(f'{name}_R_{variant}.npy',R)
            ex=R[:,2]==0
            med=lambda Q: quant(turnbull(Q[:,3],Q[:,4],grid),grid,[.25,.5,.75])
            q=med(R)
            # strokes: runs of consecutive points; resample whole runs
            runs=np.split(np.arange(len(R)),np.where(np.diff(R[:,0])>6)[0]+1)
            bs=[]
            for _ in range(300):
                idx=np.concatenate([runs[i] for i in rng.integers(0,len(runs),len(runs))]); bs.append(med(R[idx])[1])
            lo,hi=np.percentile(bs,[5,95])
            print(f'{name:9s} points {len(R):4d} in {len(runs)} runs; seen arriving {ex.sum()}, already there {(~ex).sum()}; speed median {np.median(R[:,1]):.0f} px/s')
            print('          latency ms: p25 %.1f  median %.1f (90%% interval %.1f to %.1f)  p75 %.1f'%(q[0],q[1],lo,hi,q[2]))
            line='          P(ink there by t): '
            for a,b in ((0,20),(20,28),(28,36),(36,46),(46,60),(60,90)):
                m=(R[:,5]>a)&(R[:,5]<=b)
                if m.sum()>=8: line+=f'{a}-{b}ms {1-ex[m].mean():.2f} (n={m.sum()})  '
            print(line)
            fast=R[:,1]>300
            if fast.sum()>30:
                qf=med(R[fast]); print('          faster than 300 px/s only (n=%d): median %.1f'%(fast.sum(),qf[1]))
