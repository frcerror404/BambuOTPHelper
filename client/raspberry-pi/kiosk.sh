#!/bin/sh
# Opens the code display full screen. Usage: kiosk.sh http://SERVER:3000
URL="$1"

if [ -z "$URL" ]; then
  echo "Usage: $0 http://SERVER:3000" >&2
  exit 1
fi

# The network or server may not be up yet right after boot.
until curl -fs -o /dev/null "$URL"; do
  sleep 2
done

exec chromium "$URL" --kiosk --noerrdialogs --disable-infobars --no-first-run --password-store=basic
