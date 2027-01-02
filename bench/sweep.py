# sweep.py <part> <parts> <workers> <rounds>: each job with main on Node and with the native build, in turns; output, CPU, elapsed time and peak memory
import json,os,re,subprocess,sys,time,shutil,tempfile,statistics,hashlib
P=os.getcwd(); D=json.load(open('bench/sweep-jobs.json')); part,parts,workers,rounds=int(sys.argv[1]),int(sys.argv[2]),sys.argv[3],int(sys.argv[4])
REFS=open('bench/refs.txt').read().split(); V=REFS[-1][:7]; CMD={**{'ref'+str(k):[P+'/packages/tla-ts/tla-'+r[:7]] for k,r in enumerate(REFS[1:-1],1)},'node':['node',P+'/packages/tla-ts/dist-main/cli.js'],'native':[P+'/packages/tla-ts/tla-'+V]}
C=P+'/corpora'; os.makedirs(C,exist_ok=True); jobs=[]; load=[0]*parts; only=os.environ.get('ONLY')
for j in D['jobs']:
    if only:
        w=[t.split('@')[1] for t in only.split(',') if t.split('@')[0] in j['id']]
        if not w: continue
        j['workers']=w
    k=load.index(min(load)); load[k]+=j['cost']+2
    if k==part: jobs.append(j)
dirs={}
for j in jobs: dirs.setdefault(j['path'],set()).add(j['cwd'].split('/',1)[1] if '/' in j['cwd'] else '')
for c,ds in dirs.items():
    url,sha=D['repos'][c]; g=lambda *a:subprocess.run(['git','-C',C+'/'+c,*a],check=True,capture_output=True)
    for attempt in range(4):
        try:
            shutil.rmtree(C+'/'+c,ignore_errors=True); os.makedirs(C+'/'+c); g('init','-q'); g('remote','add','origin',url); g('config','remote.origin.promisor','true'); g('config','remote.origin.partialclonefilter','blob:none')
            if '' not in ds: g('sparse-checkout','set','--no-cone',*['/'+d+'/' for d in ds])
            g('fetch','-q','--depth','1','--filter=blob:none','origin',sha); g('checkout','-q',sha); break
        except subprocess.CalledProcessError as e: print('fetch',c,e.stderr[-300:],flush=True); time.sleep(5)
def clean(t): return '\n'.join(l for l in t.split('\n') if not re.match(r'Progress|Running |Starting|Finished|.*\d\d:\d\d:\d\d|TLC2 Version|Checking \d+ branches|\s*$',l))
def run(c,j,limit,extra={}):
    m=tempfile.mkdtemp(); a=list(j['args']); a[a.index('-workers')+1]=workers; o=open(m+'/o','w+b'); t=time.time()
    p=subprocess.Popen([*c,'-metadir',m+'/meta',*a],cwd=C+'/'+j['cwd'],stdout=o,stderr=subprocess.STDOUT,env={**os.environ,**extra})
    import threading; late=[False]; w=threading.Timer(limit,lambda:(late.__setitem__(0,True),p.kill())); w.start(); _,st,u=os.wait4(p.pid,0); e=time.time()-t; w.cancel(); p.returncode=os.waitstatus_to_exitcode(st)
    o.seek(0); text=o.read().decode(errors='replace').replace(m,''); o.close(); shutil.rmtree(m,ignore_errors=True)
    return None if late[0] else (e,u.ru_utime+u.ru_stime,u.ru_maxrss/(1024 if sys.platform=='linux' else 1048576),p.returncode,clean(text))
sets=[t.split(':',1) for t in os.environ.get('SETS','').split(';') if t]
if sets:
    for j in jobs:
        for w in j.get('workers',[workers]):
            workers=w; A={n:[] for n,_ in [('node','')]+sets}
            for k in range(rounds if j['cost']<60 else min(rounds,3)):
                for n,v in [('node','')]+sets:
                    if k and not A[n]: continue
                    x=run(CMD['node' if n=='node' else n.split('_')[0] if n.startswith('ref') else 'native'],j,200 if j["cost"]==300 else 300,dict(t.split('=',1) for t in v.split('+') if t))
                    if x: A[n].append(x)
            bad=[n for n,r in A.items() if r and A['node'] and r[0][3:]!=A['node'][0][3:]]
            if bad: print('SETS DIFFERENT',j['id'],w,bad,flush=True)
            print('SETJ '+json.dumps({'id':j['id'].split('/')[-1],'w':w,'sets':{n:[min(x[1] for x in r),min(x[0] for x in r),statistics.median(x[2] for x in r)] for n,r in A.items() if r}}),flush=True)
            print(f"SETS {j['id'][-38:]:38} w{w} "+' | '.join(f"{n} {statistics.median(x[2] for x in r):.0f}MB {min(x[1] for x in r):.2f}s {min(x[0] for x in r):.2f}s" for n,r in A.items() if r),flush=True)
    sys.exit()
for j in jobs:
    R={'node':[],'native':[]}; limit=200 if j["cost"]==300 else 420
    for k in range(rounds if j['cost']<60 else min(rounds,3)):
        for n in (('node','native') if k%2==0 else ('native','node')):
            if k and not (R['node'] and R['node'][0] and R['native'] and R['native'][0]): continue
            R[n].append(run(CMD[n],j,limit))
    a,b=R['node'][0],R['native'][0]; row={'id':j['id'],'w':workers}
    if a and b:
        counts=lambda t:re.findall(r'(\d+ states generated, \d+ distinct)',t)[-1:]
        row['same']='yes' if a[3:]==b[3:] else 'counts' if (a[3],counts(a[4]))==(b[3],counts(b[4])) else 'NO'
        for n in R:
            ok=[x for x in R[n] if x]; row[n]=[round(statistics.median(x[i] for x in ok),3) for i in range(3)]+[ok[0][3]]
        row['low']=[round(min(x[1] for x in R[n] if x),3) for n in R]
        if row['same']!='yes':
            x,y=a[4].split('\n'),b[4].split('\n'); row['diff']=[next(((p[:160],q[:160]) for p,q in zip(x,y) if p!=q),(len(x),len(y)))]
    else: row['same']=f"{'node' if a else 'NODE SLOW'} {'native' if b else 'NATIVE SLOW'}"
    print('SWEEP '+json.dumps(row),flush=True)
print('SWEEPCPU',open('/proc/cpuinfo').read().split('model name')[1].split('\n')[0] if sys.platform=='linux' and 'model name' in open('/proc/cpuinfo').read() else sys.platform)
