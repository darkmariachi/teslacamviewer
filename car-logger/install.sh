#!/bin/bash
# Installs or updates car-logger on a teslausb Pi. Run as root on the Pi, from the folder it was unpacked into:
#   ./install.sh
# The first time, it makes a key, asks for the car's VIN and pairs the key with the car. Run again later, it
# only updates the programs and the service: the key, the VIN, the token and the log are kept.
set -euo pipefail
cd "$(dirname "$0")"

home=/mutable/tesla

fail() { echo "$*" >&2; exit 1; }

[ "$(id -u)" = 0 ] || fail "Run this as root: sudo -i first, then ./install.sh"
[ -d /mutable ] || fail "There is no /mutable here. This is meant for a Raspberry Pi running teslausb."
[ -x ./car-logger ] || fail "car-logger is missing from this folder. Use the download from the Releases page, or build it first (see README.md)."
./car-logger -h >/dev/null 2>&1 || [ $? -ne 126 ] || fail "This download is for another kind of system. Use the arm64 download on a 64-bit system and armhf on a 32-bit one (dpkg --print-architecture tells you)."

# Everything in here, the key above all, is for root only.
umask 077
mkdir -p "$home"
chmod 700 "$home"

# car-logger itself goes in last, after pairing, so a first run that was cut short picks up at the pairing.
first=no
[ -x "$home/car-logger" ] || first=yes

# The running service would keep the Bluetooth adapter busy, and its program can't be replaced while in use.
systemctl stop car-logger.service 2>/dev/null || true

for tool in tesla-control tesla-keygen; do
  if [ -f "$tool" ]; then install -m 700 "$tool" "$home/$tool"; fi
done

if [ ! -f "$home/private.pem" ]; then
  [ -x "$home/tesla-keygen" ] || fail "Missing $home/private.pem and tesla-keygen to make it: see README.md."
  echo "Making a key for this Pi..."
  "$home/tesla-keygen" -key-file "$home/private.pem" -output "$home/public.pem" create
fi

if [ ! -s "$home/vin" ]; then
  while :; do
    read -rp "The car's VIN (17 characters, on the car's screen under Controls, Software): " vin || fail "No VIN given."
    vin="$(echo "$vin" | tr -d '[:space:]' | tr '[:lower:]' '[:upper:]')"
    # VINs never use I, O or Q, which catches most typing mistakes.
    [[ "$vin" =~ ^[A-HJ-NPR-Z0-9]{17}$ ]] && break
    echo "That doesn't look like a VIN. It has 17 letters and digits, and never I, O or Q."
  done
  echo "$vin" > "$home/vin"
fi

control() { timeout 90 "$home/tesla-control" -ble -vin "$(cat "$home/vin")" "$@"; }
reads_car() { control -key-file "$home/private.pem" state charge >/dev/null 2>&1; }

if [ "$first" = yes ]; then
  echo "Checking whether the car already knows this key (up to a minute and a half)..."
  if ! reads_car; then
    [ -x "$home/tesla-control" ] && [ -f "$home/public.pem" ] || fail "tesla-control or $home/public.pem is missing, so the key can't be paired: see README.md."
    echo
    echo "Pair the key: sit in the car with a key card, with the screen on."
    read -rp "Press Enter when you are ready. " _ || fail "Pairing needs someone in the car. Run ./install.sh again when you are there."
    # vehicle_monitor is the role for reading the car's state.
    control add-key-request "$home/public.pem" vehicle_monitor cloud_key ||
      fail "Couldn't reach the car over Bluetooth. Check that the VIN in $home/vin is right and the car is awake, then run ./install.sh again."
    echo
    echo "Now tap the key card on the console and approve the new key on the car's screen."
    paired=no
    for _ in 1 2 3; do
      read -rp "Press Enter once you have approved it. " _ || break
      echo "Asking the car..."
      if reads_car; then paired=yes; break; fi
      echo "The car doesn't answer to the key yet."
    done
    [ "$paired" = yes ] || fail "Not paired. Nothing is running; run ./install.sh again to retry."
  fi
  echo "The car answers to the key."
fi

install -m 700 car-logger "$home/car-logger"

# teslausb keeps the system disk read-only; the unit file is the only thing that lives there.
# A full teslausb re-setup may remove it; running this script again puts it back.
mount / -o remount,rw
install -m 644 car-logger.service /etc/systemd/system/car-logger.service
systemctl daemon-reload
systemctl enable car-logger.service
mount / -o remount,ro || echo "The system disk stays writable until the next reboot."

systemctl restart car-logger.service

# car-logger makes the token on its first start.
for _ in 1 2 3 4 5 6 7 8 9 10; do
  [ -s "$home/sync-token" ] && break
  sleep 1
done
echo
echo "car-logger is running. Status: cat /mutable/car-log/status.json"
if [ "$first" = yes ] && [ -s "$home/sync-token" ]; then
  echo
  echo "In TeslaCam Viewer, open Admin → Car, choose Add the token, and paste this:"
  cat "$home/sync-token"
  echo
  echo "Keep it private: it lets anyone on your network read where the car has been."
fi
