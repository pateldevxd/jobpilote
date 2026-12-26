#!/bin/sh
# Copies the server to another computer over SSH and starts it: ./install.sh user@host
# No sudo needed. Data and the token stay in ~/jobpilot-data there.
set -eu
target=$1
cd "$(dirname "$0")"
python3 -B -m unittest -q
ssh "$target" 'mkdir -p ~/jobpilot ~/.config/systemd/user'
scp -q ./*.py ../lib/fill.js ../lib/step.js companies.json review.html icon.png "$target:jobpilot/"
scp -q jobpilot.service jobpilot.timer jobpilot-api.service "$target:.config/systemd/user/"
if [ -d private ]; then # your CV facts and photo
  ssh "$target" 'mkdir -p -m 700 ~/jobpilot-data'
  scp -q private/* "$target:jobpilot-data/"
fi
ssh "$target" 'export XDG_RUNTIME_DIR=/run/user/$(id -u)
systemctl --user daemon-reload
systemctl --user enable -q --now jobpilot.timer jobpilot-api.service
systemctl --user restart jobpilot.timer jobpilot-api.service
systemctl --user start --no-block jobpilot.service'
echo "Installed. Address: http://<Tailscale IP>:8765, token: ssh $target cat jobpilot-data/token"
