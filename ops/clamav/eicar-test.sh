#!/usr/bin/env bash
# Sends the harmless EICAR test string and a clean string to a local clamd with the INSTREAM protocol, the same one lib/scan.server.ts speaks.
# Passing means: the EICAR string is reported FOUND and the clean string is reported OK. It never touches production.
set -euo pipefail
host="${CLAMD_HOST:-127.0.0.1}"; port="${CLAMD_PORT:-3310}"
instream() { python3 - "$host" "$port" "$1" <<'PY'
import socket, struct, sys
host, port, data = sys.argv[1], int(sys.argv[2]), sys.argv[3].encode()
s = socket.create_connection((host, port), timeout=15)
s.sendall(b"zINSTREAM\0"); s.sendall(struct.pack("!I", len(data)) + data); s.sendall(struct.pack("!I", 0))
print(s.recv(4096).decode().strip("\0\n "))
PY
}
eicar='X5O!P%@AP[4\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*'
a=$(instream "$eicar"); b=$(instream "hello, this is a clean invoice")
echo "EICAR -> $a"; echo "clean -> $b"
[[ "$a" == *FOUND* ]] || { echo "FAIL: EICAR was not detected"; exit 1; }
[[ "$b" == *OK* ]] || { echo "FAIL: clean text was not reported OK"; exit 1; }
echo "PASS: clamd detects EICAR and passes clean data"
