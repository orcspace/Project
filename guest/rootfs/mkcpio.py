# Build a newc initramfs straight from a rootfs tar plus extra files, without
# extracting the tar on the build host (symlinks stay inside the archive).
# Usage: mkcpio.py <rootfs.tar> <out.cpio> [dest=src[:mode] ...]
import sys, tarfile, os, stat

def entry(out, name, mode, data=b"", nlink=1, mtime=0):
    name_b = name.encode() + b"\0"
    hdr = "070701" + "".join("%08X" % v for v in (
        entry.ino, mode, 0, 0, nlink, mtime, len(data), 0, 0, 0, 0, len(name_b), 0))
    entry.ino += 1
    out.write(hdr.encode() + name_b)
    out.write(b"\0" * ((4 - (110 + len(name_b)) % 4) % 4))
    out.write(data)
    out.write(b"\0" * ((4 - len(data) % 4) % 4))
entry.ino = 1

src, dst = sys.argv[1], sys.argv[2]
extra = {}
for a in sys.argv[3:]:
    d, s = a.split("=", 1)
    m = 0o755
    if ":" in s:
        s, m = s.rsplit(":", 1); m = int(m, 8)
    extra[d.strip("/")] = (s, m)

items = {}
with tarfile.open(src) as t:
    for m in t.getmembers():
        n = os.path.normpath(m.name.lstrip("./")) if m.name not in (".", "./") else "."
        if n.startswith("..") or n == ".dockerenv":
            continue
        if m.isdir():
            items[n] = (stat.S_IFDIR | m.mode, b"")
        elif m.issym():
            items[n] = (stat.S_IFLNK | 0o777, m.linkname.encode())
        elif m.isreg():
            items[n] = (stat.S_IFREG | m.mode, t.extractfile(m).read())
        elif m.islnk():
            tgt = os.path.normpath(m.linkname.lstrip("./"))
            if tgt in items:
                items[n] = items[tgt]
for d, (s, mode) in extra.items():
    parts = d.split("/")
    for i in range(1, len(parts)):
        items.setdefault("/".join(parts[:i]), (stat.S_IFDIR | 0o755, b""))
    items[d] = (stat.S_IFREG | mode, open(s, "rb").read())
items.setdefault(".", (stat.S_IFDIR | 0o755, b""))
with open(dst, "wb") as out:
    for n in sorted(items):
        mode, data = items[n]
        entry(out, n, mode, data, nlink=2 if stat.S_ISDIR(mode) else 1)
    entry(out, "TRAILER!!!", 0)
