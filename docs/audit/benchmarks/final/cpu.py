"""Medir solo CPU acumulada de WebContent de Playwright WebKit en macOS, sin argumentos de proceso."""
import json
import re
import subprocess
import sys

def times():
    raw = subprocess.check_output(['ps','-ax','-o','pid,time,comm'],text=True)
    values = {}
    for line in raw.splitlines():
        parts = line.split(None,2)
        if len(parts)!=3 or not re.search(r'/ms-playwright/webkit-\d+/.*/com.apple.WebKit.WebContent.Development$',parts[2]):
            continue
        mins,seconds=parts[1].split(':')
        values[parts[0]]=round((int(mins)*60+float(seconds))*1000)
    return values

with subprocess.Popen(sys.argv[1:],stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True) as child:
    for message in child.stdout:
        if message.strip()=='WEBKIT_CPU':
            print(json.dumps(times()),file=child.stdin,flush=True)
        else:
            print(message,end='',flush=True)
    sys.exit(child.wait())
