# memprobe.py <exe> <rounds>: peak memory by kind for specs with one worker under several settings
import subprocess,os,time,re,sys,statistics as st,glob,tempfile,shutil
B=os.getcwd()+'/bench/specs/'; X=sys.argv[1]; NODE=['node',os.getcwd()+'/packages/tla-ts/dist-main/cli.js']
SETS={'node':None,'native':{},'one thread':{'TLA_TS_SECOND_THREAD':'0'}}
for a in sys.argv[3:]: k,v=a.split(':',1); SETS[k]=dict(x.split('=',1) for x in v.split(',') )
def kinds(pid):
    d={}
    try:
        for l in open(f'/proc/{pid}/smaps'):
            m=re.match(r'^[0-9a-f]+-[0-9a-f]+ (\S+) \S+ \S+ (\d+)\s*(.*)',l)
            if m: n=m[3].strip(); k='exe '+('code' if 'x' in m[1] else 'data') if re.search(r'tla-|/node',n) else 'lib' if n.startswith('/usr') or n.startswith('/lib') else 'shm '+n[:20] if 's' in m[1] else 'heap' if n=='[heap]' else 'stack' if n=='[stack]' else 'anon '+m[1]; 
            elif l.startswith('Rss:'): d[k]=d.get(k,0)+int(l.split()[1])/1024
    except (FileNotFoundError,ProcessLookupError,PermissionError): pass
    return d
def find(n): return sorted(glob.glob(B+'**/'+n+'.cfg',recursive=True))[0][:-4]
for n in os.environ.get('SPECS','M393 N295 EWD840 MCLamportMutex MCCheckpointCoordinationFailure SlushSmall').split():
    p=find(n); d,b=os.path.split(p)
    for s,e in SETS.items():
        r=[]; best={}
        for k in range(int(sys.argv[2])+1):
            m=tempfile.mkdtemp(); q=subprocess.Popen([*(NODE if e is None else [X]),'-metadir',m,'-workers',os.environ.get('W','1'),'-noTE','-lncheck','final','-config',b+'.cfg',{'SlushSmall':'Slush','MCCheckpointCoordinationFailure':'MCCheckpointCoordination'}.get(b,b)+'.tla'],cwd=d,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,env={**os.environ,**(e or {})})
            if k==0:
                while q.poll() is None:
                    x=kinds(q.pid); 
                    if sum(x.values())>sum(best.values()): best=x
                    time.sleep(.01)
                    try: os.waitid(os.P_PID,q.pid,os.WEXITED|os.WNOHANG|os.WNOWAIT)
                    except ChildProcessError: pass
            else: _,_,u=os.wait4(q.pid,0); r.append((u.ru_maxrss/1024,u.ru_utime+u.ru_stime)); q.returncode=0
            shutil.rmtree(m,ignore_errors=True)
        print(f"PROF {n:24} {s:12} peak {st.median(x[0] for x in r):4.0f} cpu {min(x[1] for x in r):.2f} |",', '.join(f'{k} {v:.0f}' for k,v in sorted(best.items(),key=lambda t:-t[1]) if v>=1),flush=True)
