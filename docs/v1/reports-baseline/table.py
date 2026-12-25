"""Writes the results of one run directory as a Markdown table."""
import json
import os
import sys

run = sys.argv[1]
print('```text')
print(open(os.path.join(run, 'machine.txt')).read().strip())
print('```\n')
path = os.path.join(run, 'results.jsonl')
rows = [json.loads(line) for line in open(path)] if os.path.exists(path) else []
if any(r['mode'] != 'turn' for r in rows):
    print('NOT A MEASUREMENT: the machine was not quiet.\n')
print('Times are in milliseconds. The load is the load average of 1 minute, before and after the runs.\n')
print('| Case | Time | Median | Runs | Each run | Load |')
print('|---|---|---|---|---|---|')
for r in rows:
    each = ', '.join(f'{v:.1f}' for v in r['runs'])
    print(f"| {r['case']} | {r['metric']} | {r['median']:.1f} | {r['n']} | {each} | {r['loadBefore'][0]:.1f}, {r['loadAfter'][0]:.1f} |")
print('\n| Case | Facts |')
print('|---|---|')
seen = set()
for r in rows:
    if r['case'] in seen or not r['notes']:
        continue
    seen.add(r['case'])
    facts = '; '.join(f"{k}: {', '.join(v) if isinstance(v, list) else v}" for k, v in r['notes'].items())
    print(f"| {r['case']} | {facts} |")

path = os.path.join(run, 'processes.log')
if os.path.exists(path):
    most = {}
    for line in open(path):
        at, case, when, pid, cpu, name = line.rstrip('\n').split('\t')
        key = (case, pid, name)
        if float(cpu) > 50 and float(cpu) > most.get(key, (0,))[0]:
            most[key] = (float(cpu), at, when)
    print('\nOther programs that used more than half a processor core (seen before, during or after a case; the full lists are in processes.log):\n')
    if not most:
        print('None.')
    else:
        print('| Process of the case | Program | pid | Most CPU | Seen |')
        print('|---|---|---|---|---|')
        for (case, pid, name), (cpu, at, when) in most.items():
            print(f'| {case} | {os.path.basename(name)} | {pid} | {cpu:.0f}% | {at} {when} |')
