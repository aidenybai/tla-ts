import sys,collections,re,subprocess,struct
c=collections.Counter(); n=0
exe=sys.argv[2]; f=open(exe,'rb').read(4096); o=struct.unpack_from('<Q',f,32)[0]; k=struct.unpack_from('<H',f,56)[0]
ph=[struct.unpack_from('<IIQQQQ',f,o+j*56) for j in range(k)]; print('segments',[(hex(p[3]),hex(p[2]),hex(p[5]),p[1]) for p in ph if p[0]==1])
for l in open(sys.argv[1]):
    m=re.match(r'\s*([0-9a-f]+)\s+\((.*?)(?:\+0x([0-9a-f]+))?\)',l)
    if not m: continue
    n+=1
    if exe.split('/')[-1] in m[2]: c[int(m[1],16)]+=1
print('samples',n,'in exe',sum(c.values()),'addresses',len(c))
pages=collections.Counter()
for a,v in c.items(): pages[a>>12]+=v
print('4K pages', len(pages), 'for 90%:', next(i for i,_ in enumerate(pages) if sum(x for _,x in pages.most_common(i+1))>=.9*sum(pages.values())))
print('top addresses'); 
for a,v in c.most_common(40): print(f'{100*v/n:5.2f}% {a:x}')
b=collections.Counter()
for a,v in c.items(): b[a>>10]+=v
print('top 1K blocks',' '.join(f'{x<<10:x}:{100*v/n:.1f}' for x,v in b.most_common(60)))
lo=min(c) if c else 0
base=0
for s in open('/proc/self/maps'): break
for x,v in b.most_common(8):
    a=x<<10; t=subprocess.run(['objdump','-D','--no-show-raw-insn',f'--start-address={a}',f'--stop-address={a+1024}',exe],capture_output=True,text=True).stdout
    print(f'-- block {a:x} {100*v/n:.1f}%')
    for l in t.split('\n'):
        m=re.match(r'\s*([0-9a-f]+):\s+(.*)',l)
        if m: h=c.get(int(m[1],16),0); print(f'{100*h/n if h else 0:5.2f} {m[1]} {re.sub(r"<.*?>","",m[2])[:70]}')
