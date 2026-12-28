import json,sys,glob,collections,math
R=[json.loads(l) for g in sys.argv[1:] for f in glob.glob(g) for l in open(f)]; K=collections.Counter(r[2] for r in R); T=[r for r in R if r[2]=='same']
q=[r[4]/r[3] for r in T]; print(len(R),dict(K),'geomean %.3f'%math.exp(sum(map(math.log,q))/len(q)),'node %.0fs native %.0fs'%(sum(r[3] for r in T),sum(r[4] for r in T)),'slower',sum(x>1 for x in q))
for r in sorted(T,key=lambda r:-r[4]/r[3])[:8]: print('  slow',round(r[4]/r[3],2),r[:5])
print('late',collections.Counter(('node' if r[5] is None else '')+('native' if r[6] is None else '') for r in R if r[2]=='late'))
G=collections.defaultdict(list)
for r in R:
    if r[2]!='DIFF': continue
    a=(r[7]+r[8]).splitlines(); b=(r[9]+r[10]).splitlines(); i=next((i for i,(x,y) in enumerate(zip(a,b)) if x!=y),min(len(a),len(b))); G[((a[i] if i<len(a) else '<end>')[:110],(b[i] if i<len(b) else '<end>')[:110])].append(r[0]+'/'+r[1])
for k,v in sorted(G.items(),key=lambda e:-len(e[1]))[:25]: print(len(v),'\n   NODE  ',k[0],'\n   NATIVE',k[1],'\n     ',v[:2])
