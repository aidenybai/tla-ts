import subprocess, sys, time, resource, os
model = sys.argv[1]; root = os.getcwd(); os.chdir("bench/ts")
ways = {"node": ["node", root + "/packages/tla-ts/dist/cli.js"], "native": [root + "/packages/tla-ts/tla-native"], "single": ["env", "TLA_TS_SECOND_THREAD=0", root + "/packages/tla-ts/tla-native"]}
wall = {way: [] for way in ways}; cpu = {way: [] for way in ways}; counts = {}
for turn in range(3):
    for way, command in ways.items():
        before = resource.getrusage(resource.RUSAGE_CHILDREN); start = time.time()
        out = subprocess.run([*command, "-noTE", "-workers", "1", "-fp", "3", model + ".ts"], capture_output=True, text=True).stdout
        after = resource.getrusage(resource.RUSAGE_CHILDREN)
        wall[way].append(time.time() - start); cpu[way].append(after.ru_utime + after.ru_stime - before.ru_utime - before.ru_stime)
        counts.setdefault(way, set()).add(next((line for line in out.splitlines() if "states generated, " in line and "left on queue" in line and "Progress" not in line), "none"))
middle = lambda values: sorted(values)[1]
print("RESULT", model, *(f"{way} wall {middle(wall[way]):.2f}s cpu {middle(cpu[way]):.2f}s" for way in ways), f"native/node wall {middle(wall['native']) / middle(wall['node']):.2f} cpu {middle(cpu['native']) / middle(cpu['node']):.2f}", f"single/node wall {middle(wall['single']) / middle(wall['node']):.2f}", "same counts" if counts["node"] == counts["native"] == counts["single"] else counts)
