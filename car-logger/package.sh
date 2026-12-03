#!/bin/bash
# Builds the download for the teslausb Pi: car-logger, Tesla's two key tools, the installer and every licence.
#   ./package.sh [output folder]
# Makes car-logger-arm64.tar.gz (64-bit system) and car-logger-armhf.tar.gz (32-bit system). Needs Go, on Linux.
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p "${1:-dist}"
out="$(cd "${1:-dist}" && pwd)"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

# The tools come from the same release of Tesla's library that car-logger is built with. Its go.mod replaces a
# module, which "go install" refuses, so they are built from a copy of the source that go.sum has vouched for.
module_dir() { go mod download -json "$1" | sed -n 's/^\t"Dir": "\(.*\)",\{0,1\}$/\1/p'; }
tesla="$(go list -m -f '{{.Path}}@{{.Version}}' github.com/teslamotors/vehicle-command)"
cp -r "$(module_dir "$tesla")" "$work/tesla"
chmod -R u+w "$work/tesla"
export CGO_ENABLED=0 GOOS=linux

for name in arm64 armhf; do
  # GOARM=6 runs on every 32-bit Pi.
  if [ "$name" = arm64 ]; then export GOARCH=arm64; else export GOARCH=arm GOARM=6; fi
  dir="$work/$name/car-logger"
  mkdir -p "$dir/licenses"
  go build -trimpath -ldflags="-s -w" -o "$dir/car-logger" .
  for tool in tesla-control tesla-keygen; do
    (cd "$work/tesla" && go build -trimpath -ldflags="-s -w" -o "$dir/$tool" "./cmd/$tool")
  done
  install -m 644 car-logger.service README.md ../LICENSE "$dir/"
  install -m 755 install.sh "$dir/"

  # Each program records the modules it was built from, so the licences always match what is inside.
  for program in car-logger tesla-control tesla-keygen; do
    go version -m "$dir/$program"
  done | awk '$1 == "=>" { last = $2 "@" $3; next } { if (last) print last; last = "" } $1 == "dep" { last = $2 "@" $3 } END { if (last) print last }' |
    sort -u | while read -r module; do
    src="$(module_dir "$module")"
    files="$(find "$src" -maxdepth 1 -type f \( -iname 'licen[sc]e*' -o -iname 'copying*' -o -iname 'notice*' \))"
    [ -n "$files" ] || { echo "No licence file in $module" >&2; exit 1; }
    while read -r file; do
      install -m 644 "$file" "$dir/licenses/$(echo "$module" | tr '/' '_')-$(basename "$file")"
    done <<< "$files"
  done
  cp "$(go env GOROOT)/LICENSE" "$dir/licenses/go-LICENSE"

  tar -C "$work/$name" --owner=0 --group=0 -czf "$out/car-logger-$name.tar.gz" car-logger
  echo "Built $out/car-logger-$name.tar.gz"
done
