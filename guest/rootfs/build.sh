#!/bin/sh
# Reproducible build of the Mini guest userland.
# Usage: build.sh <out-dir> [minid-binary] [selftest.sh]
# Makes:  <out>/initramfs.cpio.zst  Alpine base + init + minid (the whole mini Linux, in RAM)
#         <out>/data.ext4            data disk with the "alpine" container image
# Alpine comes from the official alpine image on Docker Hub (pinned tag).
set -eu
OUT=$(realpath "$1"); MINID=${2:-}; SELFTEST=${3:-}
HERE=$(cd "$(dirname "$0")" && pwd)
ALPINE=${ALPINE_IMAGE:-alpine:3.21}
mkdir -p "$OUT"; W=$(mktemp -d); trap 'rm -rf "$W"' EXIT
docker pull -q "$ALPINE" >/dev/null
CID=$(docker create "$ALPINE" /bin/true)
docker export "$CID" > "$W/alpine.tar"; docker rm "$CID" >/dev/null
# 1. Guest root (initramfs), written straight from the tar.
python3 -I "$HERE/links.py" "$W/alpine.tar" > "$W/links.txt"
EXTRA="init=$HERE/init:755"
[ -n "$MINID" ] && EXTRA="$EXTRA usr/bin/minid=$MINID:755"
[ -n "$SELFTEST" ] && EXTRA="$EXTRA etc/mini/selftest.sh=$SELFTEST:755"
python3 -I "$HERE/mkcpio.py" "$W/alpine.tar" "$W/initramfs.cpio" $EXTRA
zstd -19 -q -f "$W/initramfs.cpio" -o "$OUT/initramfs.cpio.zst"
# 2. Data disk with the base container image
mkdir -p "$W/data/images/alpine/rootfs" "$W/data/containers"
tar -xf "$W/alpine.tar" -C "$W/data/images/alpine/rootfs" 2>/dev/null
cp "$W/links.txt" "$W/data/images/alpine/links.txt"
rm -f "$OUT/data.ext4"; truncate -s 4G "$OUT/data.ext4"
mkfs.ext4 -q -F -L minidata -E root_owner=0:0 -d "$W/data" "$OUT/data.ext4"
ls -la "$OUT"
