import { useEffect, type ReactNode } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { authQuery } from '../api'
import { Card, PageHeader } from '../components/ui'

const SECTIONS = [
  { id: 'getting-clips-in', title: 'Getting clips in' },
  { id: 'library-folder', title: 'Your library folder' },
  { id: 'encryption', title: "The car's dashcam settings" },
  { id: 'watching', title: 'Watching an event' },
  { id: 'map', title: 'The map' },
  { id: 'appearance', title: 'Light theme and units' },
  { id: 'saving-space', title: 'Saving space' },
  { id: 'archive', title: 'An archive folder' },
  { id: 'teslausb', title: 'teslausb' },
  { id: 'car-logger', title: "The car's state" },
  { id: 'teslamate', title: 'TeslaMate' },
  { id: 'phone', title: 'Using it from a phone' },
  { id: 'privacy', title: 'Privacy' },
  { id: 'troubleshooting', title: 'Troubleshooting' },
]

/** The user guide, inside the app. The README covers installing; this covers using it. */
export default function HelpPage() {
  const desktop = useQuery(authQuery).data?.desktop ?? false
  const location = useLocation()

  // Links such as /help#teslausb land on their section.
  useEffect(() => {
    if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView()
  }, [location.hash])

  return (
    <>
      <PageHeader title="Help" subtitle="How to get clips in, find what matters, and keep the library tidy." />
      <div className="grid gap-6 lg:grid-cols-[220px_minmax(0,1fr)]">
        <nav className="hidden lg:block">
          <ul className="sticky top-[calc(2rem+var(--tb))] space-y-1 text-sm">
            {SECTIONS.map((s) => (
              <li key={s.id}>
                <a href={`#${s.id}`} className="block rounded-md px-2 py-1.5 text-dim hover:bg-raised hover:text-fg">
                  {s.title}
                </a>
              </li>
            ))}
          </ul>
        </nav>

        <div className="max-w-3xl space-y-5">
          <Section id="getting-clips-in" title="Getting clips in">
            <p>
              Your Tesla saves its recordings on the USB drive in the glovebox, in a folder called <Code>TeslaCam</Code>. There
              are three ways to bring them here:
            </p>
            <ol>
              <li>
                <strong>Import from the USB drive.</strong> Take the drive out of the car and plug it into{' '}
                {desktop ? 'this computer' : 'the computer you are using'}, then choose <strong>Import</strong> on the Events page.
                {desktop
                  ? ' The drive is listed as soon as it is plugged in. You can have its clips cleared afterwards, so the car has room again.'
                  : ' Choose the drive or its TeslaCam folder, and the new clips are uploaded to the server.'}{' '}
                Clips that are already in the library are skipped, so importing the same drive twice is harmless.
              </li>
              <li>
                <strong>Automatically, with teslausb.</strong> A small computer in the car pretends to be the USB drive and copies
                new clips to your network whenever the car gets home. See <a href="#teslausb">teslausb</a> below.
              </li>
              <li>
                <strong>Copy them yourself.</strong>{' '}
                {desktop
                  ? 'Copy the SentryClips, SavedClips or RecentClips folders into the library folder shown in Admin → Library.'
                  : 'Copy the SentryClips, SavedClips or RecentClips folders into the clip folder the server was set up with.'}{' '}
                The folder is checked every few minutes; Admin → Library → Scan now checks straight away. Dragging the drive's
                whole TeslaCam folder in works too.
              </li>
            </ol>
            <p>
              Sentry events and saved clips each become one event. Recent clips (the car's rolling dashcam footage) are grouped
              into drives wherever recording stopped for a while.
            </p>
          </Section>

          <Section id="library-folder" title="Your library folder">
            {desktop ? (
              <>
                <p>
                  The library is one folder of clips. When the app first opens it asks whether to start a new one or to use a
                  folder where you already keep your clips; nothing is copied or moved in that case. Admin → Library shows the
                  folder and can switch to another. Each folder keeps its own notes, favorites and collections, so switching
                  back loses nothing.
                </p>
                <p>
                  When the car's USB drive is plugged in, or was already plugged in when the app opened, the app offers to import
                  whatever on it is new. Importing never adds a clip twice: anything already in the library is skipped, wherever
                  it came from.
                </p>
              </>
            ) : (
              <p>
                The library is the clip folder the server was set up with. Everything in it is shown, including a TeslaCam folder
                dropped inside it.
              </p>
            )}
            <p>
              <strong>If you copied or moved clips while the app was closed,</strong> they are picked up when it opens: the folder
              is read again at start. If the drive is still plugged in, only what didn't make it across is offered for import, and
              "Clear the clips from the drive afterwards" then removes what is safely in the library. A copy that was interrupted
              is finished by importing again, since a file with the wrong size is copied again.
            </p>
            <p>
              <strong>If the folder goes missing,</strong> for example because it is on a drive that is unplugged, the app says so
              and keeps everything it knows. The library comes back by itself when the folder does. A folder on the car's own
              drive is a poor home for the library for the same reason: choose one on {desktop ? 'this computer' : 'the server'} and
              import from the drive instead.
            </p>
          </Section>

          <Section id="encryption" title="The car's dashcam settings">
            <p>
              Newer Tesla software can encrypt dashcam recordings (Controls → Safety → <strong>Encrypt Dashcam Recordings</strong>).
              Encrypted clips go into an <Code>EncryptedClips</Code> folder that only the car, or Tesla's own website, can open, so
              they can't be shown here. Turn the setting off if you want your clips in this library. Recordings made while it was
              on stay encrypted.
            </p>
            <p>Don't use "Format USB Drive" in the car if you use teslausb: it would wipe the drive teslausb manages.</p>
          </Section>

          <Section id="watching" title="Watching an event">
            <ul>
              <li>Every camera plays in sync on one timeline. Click a camera to make it the large view, or switch to Merged.</li>
              <li>The red mark on the timeline is the moment the car was triggered, and playback starts just before it.</li>
              <li>Hovering an event card plays the car's own few seconds around the trigger, when the car saved them.</li>
              <li>
                The two buttons next to Select show events as a grid of thumbnails or as a list. The list adds the trigger camera,
                collections and, when the car's state is set up, the drive the event happened during, with a sketch of the route
                and a dot where it happened. The choice is kept on this device, and is also under Admin → Settings → Appearance.
              </li>
              <li>
                The panel button next to Cameras (or S) shows only the large camera, without the others beside it, so it
                fills the player and, in full screen, the whole screen. The button with the camera's name, or 1 – 6, picks
                another camera, and the panel button brings the rest back. The choice is kept on this device.
              </li>
              <li>The 1× button changes the playback speed.</li>
              <li>The scissors select a range to export, from one camera or as a grid, or to keep while the rest goes to the trash.</li>
              <li>
                <strong>Time-lapse.</strong> Tick Time-lapse next to the Export button to speed the clip up to a length you
                choose, in minutes. You can keep some seconds at normal speed at the start and the end, for example to slow
                down for the view when you arrive; those seconds don't count toward the length. The line under the boxes says
                how much faster it plays and how long the video will be. "Select the whole event" picks the full drive. The
                size menu exports at full size, 1080p or 720p.
              </li>
              <li>
                <strong>Driving data.</strong> Recent Tesla software writes the car's speed, gear, accelerator and brake, steering,
                turn signals, Autopilot, heading and position into every frame it records while the car is on. When an event has
                it, the video shows it along the bottom and the gauge button (or H) hides it. The bar in the middle fills to
                the right with the accelerator, with its percentage, and to the left as the car slows. That side is red when
                the car is braking and grey when it is only lifting off. The car records whether the brake pedal is pressed but
                not how hard, so there is no brake percentage, and BRAKE lights up only for the pedal. When Cruise Control,
                Autopilot or emergency braking slows the car on its own, BRAKE stays dark, but the bar still turns red once the
                car slows harder than lifting off can. The blue label on the right says when Cruise Control, Autosteer or
                self-driving is on. The ring on the right is the
                g-force: the dot moves up when the car speeds up, down when it brakes, and sideways in turns. Footage recorded
                while parked, and clips from older software, have none.
              </li>
              <li>
                <strong>Date and time.</strong> The top right corner shows when the footage was recorded, by the car's own
                clock. The calendar button (or D) hides it, and Admin → Settings → Appearance sets the order of the date
                (2026-11-25, 25-11-2026 or 11/25/2026).
              </li>
              <li>
                Exports can carry both: tick <strong>Date and time</strong> or <strong>Driving data</strong> next to the Export
                button. They are drawn into the video in the same places, with the speed in mph or km/h as set under Appearance.
              </li>
              <li>
                Drives and other events with driving data also get their route on the event's map, with a dot that follows
                the car as the video plays. Drives have no event.json, so they take their start and end from it, and borrow
                the place name of the nearest event that has one.
              </li>
            </ul>
            <table className="mt-3 w-full text-left text-[13px]">
              <tbody className="divide-y divide-line">
                {[
                  ['Space', 'Play / pause'],
                  ['← →', '5 seconds back / forward (with Shift: 1 second)'],
                  ['1 – 6', 'Choose a camera'],
                  ['S', 'Show only the large camera, or all of them'],
                  ['G', 'Merged view'],
                  ['T', 'Jump to the trigger'],
                  ['H', 'Show or hide the driving data'],
                  ['D', 'Show or hide the date and time'],
                  ['F', 'Full screen'],
                ].map(([key, action]) => (
                  <tr key={key}>
                    <td className="w-28 py-1.5 font-mono text-fg">{key}</td>
                    <td className="py-1.5">{action}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Section>

          <Section id="map" title="The map">
            <p>
              The Map page shows every event the car recorded a location for. Nearby events group into a numbered circle; click
              it to zoom in, and where events can't be told apart (at home, say) it lists them instead.
            </p>
            <ul>
              <li>Along the top, pick Sentry or Saved, only favorites, and a time period: all time, or the last 7, 30 or 90 days.</li>
              <li>
                Filters narrows events by reason, city or collection, or to dates of your choosing. The filters are part of the
                page's address, so a filtered map can be bookmarked.
              </li>
              <li>
                With car-logger or TeslaMate, drives are drawn as blue lines for the same time period. Click one to see its numbers beside the
                map; the Drives button hides them.
              </li>
              <li>
                Events whose clips carry driving data are drawn as their route, in the event's colour (blue for drives). Click
                one to open it.
              </li>
            </ul>
          </Section>

          <Section id="appearance" title="Light theme and units">
            <p>
              Admin → Settings → <strong>Appearance</strong> switches between a dark and a light theme, or follows
              {desktop ? ' your computer' : ' the device'} (the default). It also sets whether speeds are shown in mph or km/h,
              and whether driving data and the date and time are shown over the video. These choices apply at once and are kept
              {desktop ? ' in this app' : ' in this browser'}, so a phone and a computer can each have their own.
            </p>
          </Section>

          <Section id="saving-space" title="Saving space">
            <ul>
              <li>
                <strong>Trim.</strong> Newer cars save ten minutes of lead-up with each Sentry event. Trim (in an event's menu, or
                for many events in selection mode) keeps only the minutes around the trigger. Admin → Settings sets how much.
              </li>
              <li>
                <strong>Keep only part.</strong> Pick a range with the scissors on the timeline and choose <strong>Keep only this</strong>.
                Every camera's footage outside the range moves to the trash folder and the event is rebuilt from what's left.
                Cuts land on the nearest keyframe, so a second or two more may stay.
              </li>
              <li>
                <strong>Delete.</strong> Deleted events go to a trash folder inside the clip folder and can be restored from Admin
                → Trash until the retention period ends. Admin → Trash can also clear out old events, always keeping favorites
                and anything in a collection.
              </li>
              <li>
                <strong>Sentry at home.</strong> If Sentry stays on at home, mark an event there with "This is home" (in its menu)
                and turn on the clean-up in Admin → Settings. Sentry events at home then go to the trash after a few days, except
                favorites, events in a collection and bumps.
              </li>
              <li>
                <strong>Merged videos</strong> take extra space. Admin → Settings chooses which events get one automatically.
              </li>
            </ul>
          </Section>

          <Section id="archive" title="An archive folder">
            {desktop ? (
              <p>
                The server version can keep a second, permanent clip folder next to a drive brought in from the car, and copy
                events into it. In the desktop app, import from the drive instead: the library folder is already permanent.
              </p>
            ) : (
              <>
                <p>
                  If the clip folder is a drive you bring in from the car, the server can also keep a permanent archive folder,
                  set with <Code>TESLACAM_ARCHIVE_ROOT</Code> (see the README). Events from both are listed together.
                </p>
                <ul>
                  <li>
                    The archive button on an event, or <strong>Archive</strong> on a selection, copies the event into the archive
                    with its event.json and thumbnail. The drive keeps its own copy. Progress shows in Admin → Processing.
                  </li>
                  <li>
                    The event keeps its notes, favorite and collections, shows an Archive badge, and plays from the archive from
                    then on. Filters → Where lists only archived events, or only the rest.
                  </li>
                  <li>
                    Unplugging the drive never removes archived events, and an event the archive already has with different
                    files is never overwritten. Deleting an archived event moves it to the archive's own trash folder.
                  </li>
                </ul>
              </>
            )}
          </Section>

          <Section id="teslausb" title="teslausb">
            <p>
              <a href="https://github.com/marcone/teslausb" target="_blank" rel="noreferrer">teslausb</a> runs on a Raspberry Pi
              plugged into the car's USB port. It stores the car's recordings and, whenever the car is on your home Wi-Fi, copies
              new ones to a shared folder. Point this app's clip folder at that share.
            </p>
            <ol>
              <li>Turn on Admin → Settings → teslausb. A Car tab appears in Admin.</li>
              <li>
                In Admin → Car, enter teslausb's address (usually <Code>http://teslausb.local</Code>). The app then shows whether
                the car is home, its Wi-Fi, temperature, power and storage. It also reads teslausb's own log to show its latest
                check and the last time it copied clips. It keeps two weeks of temperature, power and Wi-Fi readings as trends,
                and warns about problems: the car is home but teslausb can't reach the shared folder, an upload stopped partway,
                or the power keeps dipping.
              </li>
              <li>
                Copy the two webhook lines shown there into teslausb's <Code>teslausb_setup_variables.conf</Code> and run its setup
                again, so every upload is announced here and new clips appear right away.
              </li>
            </ol>
            <p>
              Cars switch the USB port off shortly after you walk away, which can stop an upload halfway. Leaving Sentry on at
              home keeps the port powered; the Sentry at home clean-up then removes the walk-past recordings for you.
            </p>
          </Section>

          <Section id="car-logger" title="The car's state">
            <p>
              car-logger is an optional program for the teslausb Pi. It reads the car's state over Bluetooth with a key you pair to
              the car, the way a phone key works, so it needs no Tesla account or paid service. It records the battery, charging,
              locks, doors and windows, cabin temperature, tire pressures and, while driving, where the car goes.
            </p>
            <ol>
              <li>
                Download the car-logger package for the Pi from the project's Releases page on GitHub and run its{' '}
                <Code>install.sh</Code>. It asks for the car's VIN and guides you through pairing its key with your key card. The
                steps are in <Code>car-logger/README.md</Code> in the project.
              </li>
              <li>
                At the top of Admin → Car, choose Add the token, and paste the token car-logger created (<Code>/mutable/tesla/sync-token</Code>
                on the Pi).
              </li>
            </ol>
            <p>
              Whenever the car is home, the app collects the new readings from the Pi, and a Car page appears in the menu: a
              drawing of the car with each tire's pressure (low ones marked), open doors, windows, trunk and frunk, the lock and
              Sentry, then the battery and charging, cabin temperature, odometer, software updates and the battery over the last
              two weeks, with the last drive below. The Drives tab lists the last 30 days of drives. Open one to see its route
              on a map (click the start or end dot to open that spot in Google Maps), charts of speed and power (hover over
              them to see where the car was at that moment), and its numbers:
              average and top speed, energy used and won back by regenerative braking, battery, stops and climb. A stop in Park
              of under three minutes counts as part of the same drive. The same drives are drawn as blue lines on the Map page (see The map). Speed and power are read about every 15 seconds, so
              energy is an estimate. The Pi deletes readings once the app has them. It is experimental: we are still checking how it
              affects the car's battery while parked.
            </p>
          </Section>

          <Section id="teslamate" title="TeslaMate">
            <p>
              If you already run TeslaMate, the app can read your drives and the car's last state from its database, so you don't
              need car-logger{desktop ? '' : ' or teslausb'}. It fills the Car page and the Drives tab, draws drives on the Map page, and shows
              the drive each event happened during in the list view.
            </p>
            <ol>
              <li>
                Make a login in TeslaMate's database that can only read, and make the database reachable from{' '}
                {desktop ? 'this computer' : 'this server'}. The exact steps are under TeslaMate in the project's README on GitHub.
              </li>
              <li>
                In Admin → Settings → TeslaMate, enter the database's address, user and password, and choose Test connection. If
                TeslaMate has several cars, pick the one whose clips are here, then choose Use TeslaMate.
              </li>
            </ol>
            {!desktop && (
              <p>
                If TeslaMate runs in Docker on the same machine as this app, join this app's container to TeslaMate's Docker network
                and enter the address database with port 5432. The machine's own address with a port TeslaMate publishes usually
                doesn't work from inside a container on the same machine: the test just says the database took too long to answer,
                even though other computers can connect. The README shows the change to docker-compose.yml.
              </p>
            )}
            <p>
              TeslaMate doesn't record doors, locks or Sentry, so the Car page leaves them out. Energy used is TeslaMate's own
              estimate from the range the car lost. The app uses one source at a time: while TeslaMate is on, car-logger's readings
              are still collected but not shown, and Stop using TeslaMate brings them back. The app never writes to TeslaMate's database.
            </p>
          </Section>

          <Section id="phone" title="Using it from a phone">
            {desktop ? (
              <p>
                The desktop app only answers on this computer, so other devices can't open it. To watch from your phone or
                anywhere else, run the server version on a computer that stays on, such as a NAS or home server. The README
                explains how.
              </p>
            ) : (
              <>
                <p>
                  On your home network, open the same address on your phone; the app is made for small screens too. Add it to your
                  home screen to open it like an app.
                </p>
                <p>
                  Away from home, the safest way in is a private network such as{' '}
                  <a href="https://tailscale.com" target="_blank" rel="noreferrer">
                    Tailscale
                  </a>{' '}
                  on the server and your phone: nothing is opened to the internet. If you would rather publish it, put it behind a
                  reverse proxy with HTTPS. The app has a password and slows down repeated wrong guesses, but footage of your car and
                  its surroundings deserves care.
                </p>
              </>
            )}
          </Section>

          <Section id="privacy" title="Privacy">
            <p>Your clips never leave {desktop ? 'this computer' : 'your server'}. There is no account, no analytics and no telemetry.</p>
            <ul>
              <li>Map tiles come from OpenFreeMap, which sees the area of the map you are looking at.</li>
              {desktop && <li>The app asks GitHub whether a newer version exists, and downloads it if so.</li>}
              <li>If you set a webhook, new Sentry events are announced to the address you entered.</li>
              <li>If you use teslausb, the app talks to it on your home network.</li>
              <li>If you connect TeslaMate, the app reads from its database at the address you entered, and never writes to it.</li>
              <li>If you set up car-logger, the app stores the car's readings, including where it has driven, in its own database.</li>
            </ul>
          </Section>

          <Section id="troubleshooting" title="Troubleshooting">
            <dl className="space-y-3">
              <Item q="New clips don't show up.">
                Folders that are still being written are skipped for 90 seconds. Admin → Library → Scan now looks again straight away,
                and shows an error if the clip folder can't be read.
              </Item>
              <Item q="A clip doesn't play.">
                Some cars record in HEVC, which not every browser plays. The event's page offers to make compatible copies; the
                originals are not changed.
              </Item>
              <Item q="Processing is slow.">
                Merged videos are the slow part. Admin → Processing shows whether a graphics chip is used; Admin → Settings can lower
                the resolution, pick which events are merged and limit heavy work to the night.
              </Item>
              <Item q="The library is empty after choosing a folder.">
                The app looks for SentryClips, SavedClips or RecentClips in the folder, or in a TeslaCam folder inside it. Clips
                in an EncryptedClips folder can't be shown; see the car's dashcam settings above.
              </Item>
              <Item q="Import can't find the drive.">
                {desktop
                  ? 'Check that the drive opens in your file manager and has a TeslaCam folder, then choose it with "Choose a folder…".'
                  : 'Choose the TeslaCam folder itself rather than a file inside it. Very large imports are easier with the desktop app or by copying the folders to the server.'}
              </Item>
            </dl>
            <p>
              Still stuck? Open an issue on{' '}
              <a href="https://github.com/darkmariachi/teslacamviewer/issues" target="_blank" rel="noreferrer">
                GitHub
              </a>
              .
            </p>
          </Section>

          <p className="pb-4 text-xs text-faint">
            TeslaCam Viewer is an independent, open-source project. It is not affiliated with Tesla or teslausb.{' '}
            <Link to="/" className="underline">
              Back to events
            </Link>
          </p>
        </div>
      </div>
    </>
  )
}

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <Card className="scroll-mt-20 p-5 sm:p-6">
      <section id={id} className="space-y-3 text-sm leading-relaxed text-dim [&_a]:text-fg [&_a]:underline [&_li]:mt-1.5 [&_ol]:list-decimal [&_ol]:pl-5 [&_strong]:text-fg [&_ul]:list-disc [&_ul]:pl-5">
        <h2 className="text-[17px] font-semibold text-fg">{title}</h2>
        {children}
      </section>
    </Card>
  )
}

function Code({ children }: { children: ReactNode }) {
  return <code className="rounded bg-raised px-1 py-0.5 font-mono text-[12px] text-fg">{children}</code>
}

function Item({ q, children }: { q: string; children: ReactNode }) {
  return (
    <div>
      <dt className="font-medium text-fg">{q}</dt>
      <dd className="mt-0.5">{children}</dd>
    </div>
  )
}
