import glob, re
for f in glob.glob(".next/static/chunks/**/*.js", recursive=True):
    t = open(f, errors="ignore").read()
    for m in re.finditer(r'eval\(|new Function\(|Function\("', t):
        print(f, m.start(), repr(t[max(0, m.start() - 160):m.start() + 120]))
