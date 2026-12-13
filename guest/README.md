# Mini guest: the hidden mini Linux

One small Linux VM per computer. All agent containers live inside it.

- `kernel/mini.config` — kernel options on top of `make tinyconfig`: virtio (blk, net, console, gpu, vsock), cgroups v2, overlayfs, namespaces, nftables. No modules.
- `kernel/build.sh <linux-src> <out>` — reproducible kernel build (`bzImage`).
- `rootfs/build.sh <out> [minid] [selftest]` — Alpine 3.21 (official image) packed into `initramfs.cpio.zst` with our `init` and `minid`, plus `data.ext4` with the `alpine` container image.
- `rootfs/init` — pid 1: mounts, cgroup2, data disk, DHCP, starts `minid` on vsock port 7070.
- `test/boot-selftest.sh` — boot check run with `mini.test=1`.

## Measured (QEMU, software emulation, no KVM, 2 vCPU)

| | |
|---|---|
| kernel | 6.8.12, bzImage 3.2 MB |
| initramfs | 3.0 MB (zstd) |
| boot to userspace | 2.2 s (with hardware virtualization expect well under 1 s) |
| idle RAM | ~18 MB used + ~8 MB initramfs |

## Run

```sh
sh guest/kernel/build.sh /path/to/linux-6.x out
sh guest/rootfs/build.sh out
qemu-system-x86_64 -machine q35 -m 4096 -nographic -kernel out/bzImage \
  -initrd out/initramfs.cpio.zst -append "console=ttyS0 quiet" \
  -drive file=out/data.ext4,if=virtio,format=raw \
  -netdev user,id=n0 -device virtio-net-pci,netdev=n0
```
