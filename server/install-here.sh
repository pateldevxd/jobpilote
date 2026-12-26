#!/bin/sh
# Installs the server on this computer and starts it at http://127.0.0.1:8765 (only this computer can reach it): ./install-here.sh
# No sudo needed. Data and the token stay in ~/jobpilot-data. With "files" it only copies the program and starts nothing.
# Run it on one computer only: two servers with the same list would send the same application twice.
set -eu
cd "$(dirname "$0")"
python3 -B -m unittest -q
units=~/.config/systemd/user
mkdir -p ~/jobpilot/bin "$units/jobpilot-api.service.d"
if [ ! -x ~/jobpilot/bin/tectonic ]; then # writes the PDFs
  name=tectonic-0.17.0+20260731-x86_64-unknown-linux-musl.tar.gz
  tmp=$(mktemp -d)
  curl -sSfL -o "$tmp/$name" "https://github.com/tectonic-typesetting/tectonic/releases/download/continuous/$name"
  echo "9684093ea8a091be6bc2105cbb74ee7055798f2adc1b0ee3654cefa66d0d3834  $tmp/$name" | sha256sum -c --quiet
  tar -xzf "$tmp/$name" -C ~/jobpilot/bin tectonic
  rm -r "$tmp"
fi
cp ./*.py ../lib/fill.js ../lib/step.js companies.json review.html icon.png ~/jobpilot/
[ "${1:-}" != files ] || exit 0
cp jobpilot.service jobpilot.timer jobpilot-api.service "$units/"
printf '[Service]\nExecStart=\nExecStart=/usr/bin/python3 -u %%h/jobpilot/api.py\nEnvironment=JOBPILOT_HOST=127.0.0.1\n' > "$units/jobpilot-api.service.d/here.conf"
systemctl --user daemon-reload
systemctl --user enable -q --now jobpilot.timer jobpilot-api.service
systemctl --user restart jobpilot-api.service
for i in 1 2 3 4 5 6 7 8 9 10; do [ -s ~/jobpilot-data/token ] && break; sleep 1; done
# The extension in this folder connects with it when it is loaded or reloaded.
(umask 077 && printf '{"url": "http://127.0.0.1:8765", "token": "%s"}\n' "$(cat ~/jobpilot-data/token)" > ../server.local.json)
echo "Installed. Address: http://127.0.0.1:8765, token: cat ~/jobpilot-data/token"
