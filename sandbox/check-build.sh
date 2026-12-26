#!/bin/bash
set -euo pipefail
toolchain=$(realpath "${1:-/opt/premier/windows-x64.cmake}")
d=$(mktemp -d); trap 'rm -rf -- "$d"' EXIT
cd "$d"; export HOME=$d
node -e 'if (+process.versions.node.split(".")[0] !== 22) process.exit(1); console.log(process.version)'
printf '%s\n' '{"name":"premier-check","version":"1.0.0","scripts":{"test":"node -e \"console.log(42)\""}}' >package.json
pkg-config --version; x86_64-w64-mingw32-windres --version; npm --version; npm --offline test
cat >CMakeLists.txt <<'EOF'
cmake_minimum_required(VERSION 3.16)
project(PremierCheck LANGUAGES C CXX)
add_executable(PremierCheck main.cpp math.c)
EOF
printf 'int answer(void){return 42;}\n' > math.c
cat >main.cpp <<'EOF'
#include <iostream>
extern "C" int answer(void);
int main(){ std::cout << "Premier: " << answer() << std::endl; return 0; }
EOF
cmake -S . -B linux -G Ninja
cmake --build linux
[[ $(./linux/PremierCheck) == 'Premier: 42' ]]
cmake -S . -B windows -G Ninja -DCMAKE_TOOLCHAIN_FILE="$toolchain" -DCMAKE_BUILD_TYPE=Release
cmake --build windows
x=windows/PremierCheck.exe
file linux/PremierCheck "$x"
x86_64-w64-mingw32-objdump -f "$x" | grep 'file format pei-x86-64'
x86_64-w64-mingw32-objdump -p "$x" > headers
grep 'DLL Name:' headers
if grep -Ei 'DLL Name: (libgcc|libstdc|libwinpthread)' headers; then exit 1; fi
if [[ -n ${SAVE_SAMPLE:-} ]]; then cp "$x" "$SAVE_SAMPLE"; fi
