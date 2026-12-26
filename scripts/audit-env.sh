#!/usr/bin/env bash
# Read-only inventory; temporary build products are discarded.
set -euo pipefail
cd "$(dirname "$0")/.."
code=$(cat <<'AUDIT'
  set -eu
  d=$(mktemp -d); trap 'rm -rf -- "$d"' EXIT
  cd "$d"; export HOME="$d" MPLCONFIGDIR="$d/mpl" PYTHONDONTWRITEBYTECODE=1
  uname -m; grep '^PRETTY_NAME=' /etc/os-release || true
  python3 - "$1" <<'PY'
import sys,importlib.metadata as meta
print('Python',sys.version.split()[0]); total=match=0
for line in sys.argv[1].splitlines():
    if '==' not in line or line.startswith('#'):continue
    k,v=line.strip().split('=='); total+=1
    try: got=meta.version(k)
    except meta.PackageNotFoundError: got='missing'
    if v==got: match+=1
    else: print(k,'expected',v,'found',got)
print('Python pins matched:',match,'/',total)
import numpy,pandas,matplotlib.pyplot,bs4,lxml.etree,requests
print('Imports OK')
PY
  if [ "$2" = python ]; then exit 0; fi
  for x in gcc g++ make pkg-config cmake ninja node npm git curl file objdump x86_64-w64-mingw32-gcc x86_64-w64-mingw32-g++ i686-w64-mingw32-gcc i686-w64-mingw32-g++ x86_64-w64-mingw32-windres; do
    if command -v "$x" >/dev/null; then echo "$x: $("$x" --version 2>&1 | sed -n '1p')"; else echo "$x: missing"; fi
  done
  node -e 'console.log("Node OK",process.platform,process.arch)'; npm --version
  printf 'int main(void){return 0;}\n' > sample.c
  printf '#include <iostream>\nint main(){std::cout<<"C++ OK"<<std::endl;}\n' > sample.cpp
  printf 'all:\n\tgcc sample.c -o c-test\n\tg++ -std=c++17 sample.cpp -o cpp-test\n' > Makefile
  make; ./c-test; ./cpp-test; file c-test cpp-test; objdump -f cpp-test | sed -n '2,3p'
AUDIT
)
case ${1:-local} in
  local) echo 'Local environment vs cloud pins'; sh -c "$code" audit "$(cat sandbox/cloud.requirements.txt)" cloud;;
  docker)
    for kind in cloud python; do
      image=${CLOUD_IMAGE:-premier-cloud}; shell=/bin/bash
      if [[ $kind == python ]]; then image=${CODE_IMAGE:-premier-python}; shell=/bin/sh; fi
      docker image inspect --format '{{.Id}}' "$image"
      docker run --rm --pull=never --network none --user 65534:65534 --read-only --cap-drop ALL --security-opt no-new-privileges --tmpfs /tmp:rw,exec,nosuid,size=512m --workdir /tmp --entrypoint "$shell" "$image" -c "$code" audit "$(cat sandbox/$kind.requirements.txt)" "$kind"
      if [[ $kind == cloud ]]; then
        docker run --rm --pull=never --network none --user 65534:65534 --read-only --cap-drop ALL --security-opt no-new-privileges --tmpfs /tmp:rw,exec,nosuid,size=512m --workdir /tmp --entrypoint /bin/bash "$image" /opt/premier/check-build.sh
      fi
    done;;
  *) echo 'Usage: bash scripts/audit-env.sh [local|docker]' >&2; exit 2;;
esac
