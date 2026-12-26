#!/bin/sh
# Installs the job server on this Mac and starts it at http://127.0.0.1:8765 (only this Mac can reach it): sh server/install-mac.sh
# No sudo needed. Data and the token stay in ~/jobpilot-data. Run it again after every update.
# Stop it for good: sh server/install-mac.sh remove (keeps ~/jobpilot-data)
set -eu
cd "$(dirname "$0")"
agents="$HOME/Library/LaunchAgents"; me="gui/$(id -u)"
stop() { launchctl bootout "$me/$1" 2>/dev/null || true; }
[ "$(uname -s)" = Darwin ] || { echo "This installer is for macOS. On Linux: server/install-here.sh"; exit 1; }
if [ "${1:-}" = remove ]; then
  for n in jobpilot.api jobpilot.collect; do stop "$n"; rm -f "${agents:?}/${n:?}.plist"; done
  echo "Stopped. Your data is still in ~/jobpilot-data"; exit 0
fi

python=
for p in /opt/homebrew/bin/python3 /usr/local/bin/python3 "$(command -v python3 || true)"; do
  if [ -x "$p" ] && "$p" -c 'import sys; sys.exit(sys.version_info < (3, 10))' 2>/dev/null; then python=$p; break; fi
done
[ -n "$python" ] || { echo "Python 3.10 or newer is missing. Get it from https://www.python.org/downloads/macos/ and run this again."; exit 1; }
if ! "$python" -c 'import urllib.request as u; u.urlopen("https://github.com", timeout=20)' 2>/dev/null; then
  echo "Python cannot open https pages. Check your internet connection. If it works, open Applications > Python 3.x, double-click 'Install Certificates.command' and run this again."; exit 1
fi
"$python" -B -m unittest -q

mkdir -p ~/jobpilot/bin ~/jobpilot-data "$agents"
chmod 700 ~/jobpilot-data
if [ ! -x ~/jobpilot/bin/tectonic ]; then # writes the PDFs
  case "$(uname -m)" in
    arm64) arch=aarch64; sum=24e921e05befa8f0be643f5c5b1404ecda9e5f983cd1421e01d9a281231e8159 ;;
    *) arch=x86_64; sum=fb5603aad19472e6a9d28374208522c3e5f3b6747a79d7c05e72fc66797ac439 ;;
  esac
  tmp=$(mktemp -d)
  curl -sSfL -o "$tmp/tectonic.tar.gz" "https://github.com/tectonic-typesetting/tectonic/releases/download/continuous/tectonic-0.17.0+20260731-$arch-apple-darwin.tar.gz"
  echo "$sum  $tmp/tectonic.tar.gz" | shasum -a 256 -c - >/dev/null
  tar -xzf "$tmp/tectonic.tar.gz" -C ~/jobpilot/bin tectonic
  rm -f "${tmp:?}/tectonic.tar.gz"; rmdir "$tmp"
fi
cp ./*.py ../lib/fill.js ../lib/step.js companies.json review.html icon.png ~/jobpilot/

"$python" - "$agents" "$python" <<'PY'
import plistlib, sys
from pathlib import Path
agents, python = Path(sys.argv[1]), sys.argv[2]
app, data = Path.home() / "jobpilot", Path.home() / "jobpilot-data"
env = {"PATH": "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin", "JOBPILOT_HOST": "127.0.0.1", "LANG": "en_US.UTF-8"}
common = {"WorkingDirectory": str(app), "EnvironmentVariables": env}
jobs = {
    "jobpilot.api": {"ProgramArguments": [python, "-u", str(app / "api.py")], "RunAtLoad": True, "KeepAlive": True, "ThrottleInterval": 10},
    # New jobs at 7 and 19 o'clock; a time missed while the Mac slept is made up when it wakes.
    "jobpilot.collect": {"ProgramArguments": ["/bin/sh", "-c", '"$0" collect.py; "$0" documents.py', python], "StartCalendarInterval": [{"Hour": h, "Minute": 0} for h in (7, 19)], "Nice": 10},
}
for name, job in jobs.items():
    log = str(data / (name.split(".")[1] + ".log"))
    (agents / f"{name}.plist").write_bytes(plistlib.dumps({"Label": name, **common, **job, "StandardOutPath": log, "StandardErrorPath": log}))
PY
for n in jobpilot.api jobpilot.collect; do
  stop "$n"; i=0
  until launchctl bootstrap "$me" "$agents/$n.plist" 2>/dev/null; do i=$((i + 1)); [ $i -lt 10 ] || { echo "macOS did not start $n"; exit 1; }; sleep 1; done
done
for i in 1 2 3 4 5 6 7 8 9 10; do [ -s ~/jobpilot-data/token ] && break; sleep 1; done
[ -s ~/jobpilot-data/token ] || { echo "The server did not start. Look into ~/jobpilot-data/api.log"; exit 1; }
# The extension in this folder connects with it when it is loaded or reloaded.
(umask 077 && printf '{"url": "http://127.0.0.1:8765", "token": "%s"}\n' "$(cat ~/jobpilot-data/token)" > ../server.local.json)
echo "Installed. Now load or reload DorkPilot in chrome://extensions."
[ -f ~/jobpilot-data/profile.json ] || echo "Still missing: your CV facts in ~/jobpilot-data/profile.json (see SETUP-MAC.md, step 4)."
