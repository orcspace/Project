#!/bin/sh
# Reproducible build of the Mini guest kernel.
# Usage: build.sh <linux-source-dir> <out-dir>
# Source: Ubuntu linux-source-6.8.0 (apt) or any 6.x tree from kernel.org.
set -eu
SRC=$1; OUT=$2; HERE=$(cd "$(dirname "$0")" && pwd)
mkdir -p "$OUT"
export KBUILD_BUILD_TIMESTAMP=2026-01-01 KBUILD_BUILD_USER=mini KBUILD_BUILD_HOST=mini
make -C "$SRC" O="$OUT/obj" tinyconfig
"$SRC/scripts/kconfig/merge_config.sh" -m -O "$OUT/obj" "$OUT/obj/.config" "$HERE/mini.config"
make -C "$SRC" O="$OUT/obj" olddefconfig
make -C "$SRC" O="$OUT/obj" -j"$(nproc)" bzImage
cp "$OUT/obj/arch/x86/boot/bzImage" "$OUT/bzImage"
cp "$OUT/obj/.config" "$OUT/kernel.config"
ls -la "$OUT/bzImage"
