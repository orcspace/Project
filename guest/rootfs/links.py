# List the symlinks in a tar (without extracting): one "path<TAB>target" per line.
# The guest recreates them at boot inside the VM, so no link is ever made on the build host.
import sys, tarfile
with tarfile.open(sys.argv[1]) as t:
    for m in t.getmembers():
        if m.issym():
            p = m.name.lstrip("./")
            if "\t" in p or "\n" in p or "\t" in m.linkname or "\n" in m.linkname:
                continue
            print(f"{p}\t{m.linkname}")
