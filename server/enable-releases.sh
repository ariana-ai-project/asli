#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
test "$EUID" = 0
test -x /opt/node-24/bin/node
test -s /var/lib/asli/asli.sqlite
test -x /usr/bin/python3
systemctl is-active --quiet asli
install -D -m 644 release.py /usr/local/lib/asli-release.py
install -m 644 asli-release.service asli-release.timer /etc/systemd/system/
systemctl daemon-reload
systemctl start asli-release.service
systemctl enable --now asli-release.timer
curl -fsS -D - -o /dev/null http://127.0.0.1:8787/tamin-poshtibani/api/health | grep -i '^x-asli-revision:'
