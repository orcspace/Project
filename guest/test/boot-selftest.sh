#!/bin/sh
# Boot check: run inside the guest with mini.test=1.
echo "== boot =="
echo "uptime_s=$(cut -d' ' -f1 /proc/uptime)"
echo "== memory (MB) =="
free -m | head -2
awk '/MemTotal|MemFree|MemAvailable|Shmem:|Slab:/' /proc/meminfo
echo "== kernel features =="
uname -r
echo "cgroup2: $(cat /sys/fs/cgroup/cgroup.controllers)"
grep -wq overlay /proc/filesystems && echo "overlayfs: yes"
[ -e /dev/vsock ] && echo "vsock: yes"
ls /proc/self/ns | tr '\n' ' '; echo
ip -4 addr show eth0 | awk '/inet/{print "eth0:", $2}'
ls /dev/vport* 2>/dev/null
df -h /var/lib/mini | tail -1
