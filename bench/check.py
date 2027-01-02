# sweep.py <part> <parts> <workers> <rounds>: each job with main on Node and with the native build, in turns; output, CPU, elapsed time and peak memory
import json,os,re,subprocess,sys,time,shutil,tempfile,statistics,hashlib
P=os.getcwd(); D=json.load(open('bench/sweep-jobs.json')); part,parts,mode,limit=int(sys.argv[1]),int(sys.argv[2]),sys.argv[3],int(sys.argv[4])
C=P+'/corpora'; os.makedirs(C,exist_ok=True); jobs=[]; load=[0]*parts; only=os.environ.get('ONLY')
for j in D['jobs']:
    if only:
        w=[1 for t in only.split(',') if t in j['id']]
        if not w: continue
    k=load.index(min(load)); load[k]+=j['cost']/20+2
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

from concurrent.futures import ThreadPoolExecutor
NOTES=mode=='notes'
def one(j):
    m=tempfile.mkdtemp(); a=list(j['args']); a[a.index('-workers')+1]='1'
    env={**os.environ,'TLA_TS_CLOSURES':'1','TLA_TS_RULES':'1','TLA_TS_SECOND_THREAD':'0','ROWMS':str(1000*limit),**({'ROWLANES':'1'} if mode=='lanes' else {})}
    p=subprocess.run(['timeout','-s','INT','-k','5',str(limit+30),'bun',P+'/packages/tla-ts/'+('notes' if NOTES else 'chk')+'/src/cli.ts','-metadir',m,*a],cwd=C+'/'+j['cwd'],capture_output=True,text=True,errors='replace',env=env)
    return j,p.returncode,p.stdout+p.stderr
n=packed=bad=0
with ThreadPoolExecutor(1 if NOTES else 4) as ex:
    for j,code,t in ex.map(one,jobs):
        n+=1
        if NOTES:
            print('==',j['id']); last=None; count=0
            for l in t.split('\n'):
                if not re.match(r'HEAT|GREW|WHYARR|ROWS|LANE|SEEN|NOTE|UNSUPP|RETRY|\d+ states gen|error|Error',l): continue
                print(l[:600])
            continue
        c=re.findall(r'CHECKED (\S+) LANED (\S+) BAD (\S+) INV (\S+) INVBAD (\S+)',t); c=c[-1] if c else None
        isp=bool(c and (c[0]!='undefined' or c[1]!='0')); packed+=isp
        r=re.findall(r'(\d+) states generated, (\d+) distinct',t)
        why=[l[:200] for l in t.split('\n') if 'NOROWS' in l or 'UNSUPPORTED' in l]
        diff=[l[:1200] for l in t.split('\n') if 'DIFF' in l or '   got' in l or '   want' in l or 'rror:' in l and 'Error: ' not in l]
        isbad=any('DIFF' in l for l in diff) or (c and (c[2] not in('undefined','0') or c[4] not in('undefined','0')))
        bad+=bool(isbad)
        if isp or isbad: print('CHK',j['id'],code,c,r[-1:] ,flush=True)
        else: print('NOP',j['id'],code,r[-1:],why[:2],*([] if r else [t[-300:].replace('\n',' / ')]),flush=True)
        if isbad: print('BAD',j['id']); print('\n'.join(diff[:14]),flush=True)
print('CHKSUM',mode,part,'jobs',n,'packed',packed,'bad',bad)
