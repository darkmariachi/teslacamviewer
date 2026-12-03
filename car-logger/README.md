# car-logger

An optional program for the teslausb Raspberry Pi in the car. It reads the car's state over Bluetooth with a key
paired to the car, and writes it to log files on the Pi: battery and charging, location and speed while driving,
locks, doors and windows, climate, tire pressure and software updates. TeslaCam will collect the log when the car
gets home.

It uses no cloud service and needs no Tesla account: it talks to the car the way a phone key does, using
Tesla's own [vehicle-command](https://github.com/teslamotors/vehicle-command) library.

**Status: experimental.** It runs on one car. We are still checking whether its readings keep the car awake
longer than it would otherwise stay, and how well the Bluetooth link holds while driving.

## How it reads

The car is in one of five modes, and each sets how often each kind of reading is taken:

| Mode     | When                                         | What it reads                                                     |
| -------- | -------------------------------------------- | ----------------------------------------------------------------- |
| driving  | In Drive, Reverse or Neutral                 | Location and speed every 15 s, battery every minute               |
| charging | Charging                                     | Charge every minute, the rest every 10 to 30 minutes              |
| parked   | Someone inside, or in use in the last 10 min | Gear every 30 s, charge and doors every 2 min                     |
| idle     | Awake, parked, nobody around                 | One full set every 30 minutes (`-idle-every`), and lets go between |
| asleep   | The car is asleep                            | Only the lock and sleep check, which never wakes the car          |

The Pi only has power while the car keeps its USB ports on, so the log has gaps while the car sleeps.

Records go to numbered [JSON Lines](https://jsonlines.org) files in `/mutable/car-log`, one reading per line,
each written to disk before the next because the car can cut the power at any moment. Every record carries the
car's own timestamp (`carTime`) as well as the Pi's (`piTime`): the Pi has no clock battery and only sets its
time on home Wi-Fi, so away from home its time is wrong. The log is capped at 150 MB, oldest files first.
`/mutable/car-log/status.json` shows the current mode, the last error and how many records were written.

## Setting it up

You need SSH access to the Pi as root, the car's VIN, and a key card. Do it with the Pi on your home Wi-Fi and the
car close by, because the last step happens in the driver's seat.

1. Log in to the Pi as root (`sudo -i`) and download the package. It comes with each release after 2.1.0, with
   car-logger and Tesla's two key tools inside:

   ```bash
   cd /tmp
   curl -L https://github.com/darkmariachi/teslacamviewer/releases/latest/download/car-logger-$(dpkg --print-architecture).tar.gz | tar xz
   ```

   If that fails with a 404, the latest release has no package yet: [build it yourself](#building-it-yourself).

2. Run the installer and follow what it asks:

   ```bash
   cd car-logger
   ./install.sh
   ```

   It makes a key on the Pi, asks for the VIN, and sends the key to the car over Bluetooth. Tap your key card on
   the console and approve the key on the car's screen. The key gets the `vehicle_monitor` role, which can read the
   car's state but not unlock or drive it. Then the installer starts the service and shows the token for TeslaCam
   Viewer.

If something goes wrong, run `./install.sh` again: it carries on where it stopped. To update, download the new
package and run its `./install.sh`; the key, the VIN, the token and the log are kept, and the car is not paired
again. A full teslausb re-setup may remove the service, and running the installer again puts it back.

Everything it needs is in `/mutable/tesla`, which only root can read.

### Building it yourself

On Linux (or WSL) with Go, from this folder:

```bash
./package.sh
```

That makes the same two packages in `dist/`: `car-logger-arm64.tar.gz` for a 64-bit system on the Pi, and
`car-logger-armhf.tar.gz` for a 32-bit one. Copy the right one to `/tmp` on the Pi, unpack it with `tar xzf`, and go
on with step 2.

## Collecting the log in TeslaCam

car-logger answers on port 8722 of the Pi. On first start it creates a token in `/mutable/tesla/sync-token`;
paste it into **Admin → Car** in TeslaCam. Whenever the car is home, TeslaCam asks for the records after the last
one it has (`GET /records?after=<file:line>`), saves them, and then tells the Pi it may delete the files it has
finished with (`POST /ack`). Every request needs the token (`Authorization: Bearer …`), because the log says
where the car has been. A sync cut short when the car leaves continues next time. If the log folder is started
afresh, its id (`/mutable/car-log/log-id`) changes and TeslaCam reads it from the beginning.

To remove it: `systemctl disable --now car-logger`, delete `/mutable/tesla` and `/mutable/car-log`, and delete
the key on the car's Locks screen. Your phones and key cards are not affected.

## Privacy

This records where the car goes. The log stays on the Pi, inside the car, until TeslaCam collects it from your
own network. Anyone who can log in to the Pi as root can read it, and can use the key with the car.
