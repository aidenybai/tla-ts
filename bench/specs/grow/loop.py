# loop.py <rounds> <parallel> <command...>: runs the growing spec with each helper/worker mix, counts odd endings
import subprocess,sys,os,collections,time
from concurrent.futures import ThreadPoolExecutor
d=os.path.dirname(os.path.abspath(__file__)); n,par,cmd=int(sys.argv[1]),int(sys.argv[2]),sys.argv[3:]
def run(a):
    k,(h,w,r)=a
    p=subprocess.run([*cmd,'-workers',w,'-fp','0','-seed','1','-noTE','-lncheck','final','-metadir',f'{d}/m/{k}-{h}{w}{r}','M.tla'],cwd=d,capture_output=True,text=True,env={**os.environ,'TLA_TS_RULES':r,'TLA_TS_SECOND_THREAD':h})
    return (h,w,r),p.returncode,'389011 distinct states found, 0 ' in p.stdout,p.stderr[-1500:],p.stdout[-300:]
C=collections.Counter(); shown=0
with ThreadPoolExecutor(par) as ex:
    for c,code,ok,err,out in ex.map(run,[(k,c) for k in range(n) for c in (('1','1','1'),('2','1','1'),('0','4','1'),('0','4','0'))]):
        C[c,code,ok]+=1
        if (code or not ok) and shown<4: shown+=1; print('BAD',c,code,'\n',err,'\n',out,flush=True)
for k,v in sorted(C.items()): print(k,v)
