import sys,re,bisect,collections
rows=[l.rstrip().split(" ",2) for l in open("/tmp/syms.txt",errors="replace") if l[0]!=" " and l[17:18].lower() in "tw"]
A=[int(r[0],16) for r in rows]
def name(a):
    if a<A[-1]+4096:
        i=bisect.bisect(A,a)-1; return rows[i][2][:110] if i>=0 else "?"
    return None
stacks=[];cur=[]
for l in open(sys.argv[1]):
    if "MMAP" in l:
        if "r-x" in l or "rwx" in l: print("MAP",l.strip()[-150:])
        continue
    m=re.match(r"\s+([0-9a-f]+)\b",l)
    if m: cur.append(int(m[1],16))
    elif cur: stacks.append(cur); cur=[]
if cur: stacks.append(cur)
n=len(stacks); print("samples",n)
leaf=collections.Counter(); caller=collections.Counter(); incl=collections.Counter(); aot=collections.Counter()
for s in stacks:
    f=name(s[0]); leaf[f or "AOT"]+=1
    if f is None: aot[s[0]&~0xff]+=1
    chain=[]
    for a in s:
        x=name(a) or "AOT:%x"%(a&~0xf)
        chain.append(x)
        if not x.startswith("AOT"): continue
        break
    if f: caller[" < ".join(c[:60] for c in chain[:4])]+=1
    for x in set(name(a) or "AOT:%x"%(a&~0xff) for a in s): incl[x]+=1
for t,c in (("LEAF",leaf),("CALLER",caller),("AOTLEAF",aot),("INCL",incl)):
    for k,v in c.most_common(26): print(t,"%.1f%%"%(100*v/n),k)
