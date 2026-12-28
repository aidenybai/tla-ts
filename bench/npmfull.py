# npmfull.py <exe> <list.json> <part>/<parts> <seconds> <out.jsonl>: checks every file of the npm conformance corpus with native and Node on the same source, compares exit code and complete output; continues an earlier run
import json,subprocess,sys,time,re,os,signal,resource
W=os.getcwd()+'/'; N=['node','--stack-size=8000',W+'packages/tla-ts/dist/cli.js']; C=W+'packages/conformance/'
if sys.argv[1]=='list':
    import random
    seen=set(); G={'main':[],'wpt':[]}
    for p in json.load(open(C+'npm-repositories.json')):
        d=C+'.oracles/npm/'+p['repository'][19:-4]+'/'+p['commit']
        if d in seen: continue
        seen.add(d)
        for f in sorted(subprocess.run(['git','ls-files','--recurse-submodules','-z'],cwd=d,capture_output=True,text=True).stdout.split('\0')):
            if re.search(r'\.(?:[cm]?[jt]s|[jt]sx)$',f) and not re.search(r'\.d\.[cm]?ts$',f): G['wpt' if f.startswith('test/web-platform-tests/wpt/') else 'main'].append([p['name'],d,f])
    random.seed(1)
    for k,v in G.items(): random.shuffle(v); json.dump(v,open(W+k+'.json','w')); print(k,len(v))
    sys.exit()
A='-strictThrows -workers 1 -fp 0 -seed 4 -lncheck final -noGenerateSpecTE'.split(); LIMIT=30
exe=[W+'packages/tla-ts/tla-native']; L=json.load(open(W+sys.argv[1]+'.json')); p,n=map(int,sys.argv[2].split('/')); end=time.time()+float(sys.argv[3]); out=sys.argv[4]
done={tuple(json.loads(l)[:2]) for l in open(out)} if os.path.exists(out) else set(); O=open(out,'a')
E=dict(os.environ); [E.pop(k,None) for k in ('NODE_OPTIONS','TLA_TS_SECOND_THREAD','NODE_ENV')]
def clean(s): return re.sub(r'\d{4}-\d\d-\d\d \d\d:\d\d:\d\d|(?<=pid: )\d+|\(node:\d+\)|\b\d+(min |ms|s\b)|^(Running |TLC2 Version|Starting\.\.\.|Finished in |Progress).*$','',s,flags=re.M)
def run(c,d,f):
    t=time.time(); q=subprocess.Popen([*c,*A,f],cwd=d,stdin=subprocess.DEVNULL,stdout=subprocess.PIPE,stderr=subprocess.PIPE,env=E,start_new_session=True)
    try: a,b=q.communicate(timeout=LIMIT)
    except subprocess.TimeoutExpired:
        os.killpg(q.pid,signal.SIGKILL); q.communicate(); return None,LIMIT
    return (q.returncode,clean(a.decode('utf8','replace')),clean(b.decode('utf8','replace'))),time.time()-t
for name,d,f in L[p::n]:
    if (name,f) in done: continue
    if time.time()>end: break
    a,ta=run(N,d,f); b,tb=run(exe,d,f); k='late' if a is None and b is None else 'same' if a==b else 'late' if a is None or b is None else 'DIFF'
    O.write(json.dumps([name,f,k,round(ta,3),round(tb,3),a and a[0],b and b[0],*( [a and a[1][-3000:],a and a[2][-1500:],b and b[1][-3000:],b and b[2][-1500:]] if k!='same' else [])])+'\n'); O.flush()
