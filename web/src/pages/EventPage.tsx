import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  AlertTriangle, Archive, ArrowLeft, ChevronLeft, ChevronRight, Download, ExternalLink, FolderPlus, LayoutGrid, MapPin, MoreHorizontal,
  House, RefreshCw, Scissors, Star, Trash2, X,
} from 'lucide-react'
import { api, authQuery, type DriveData, type EventDetail, type Job } from '../api'
import {
  cameraLabel, cameraShort, cx, eventTitle, formatBytes, formatClock, formatDay, formatDuration, formatTime, placeOf, TYPE_LABEL,
} from '../lib/format'
import { Badge, Button, Card, ConfirmDialog, EmptyState, IconButton, Menu, MenuItem, ProgressBar, Spinner, inputClass } from '../components/ui'
import { Player } from '../components/Player'
import { MiniMap } from '../components/MiniMap'
import { RouteMap } from '../components/RouteMap'
import { momentAt, routeOf } from '../lib/drive'
import { usePrefs } from '../lib/prefs'
import { planTimelapse } from '../lib/timelapse'
import { CollectionPicker } from '../components/CollectionPicker'

const isActive = (job?: Job) => job?.status === 'queued' || job?.status === 'running'

/** Where the car was at a point on the event's timeline, as [lon, lat], from its drive data. */
function carAt(detail: EventDetail, drive: DriveData | undefined, seconds: number): [number, number] | null {
  if (!drive) return null
  let start = 0
  for (const s of detail.segments) {
    if (seconds < start + s.durationSec || s === detail.segments[detail.segments.length - 1]) {
      const m = momentAt(drive, s.index, seconds - start)
      return m?.lat != null && m.lon != null ? [m.lon, m.lat] : null
    }
    start += s.durationSec
  }
  return null
}

export default function EventPage() {
  const id = Number(useParams().id)
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [range, setRange] = useState<[number, number] | null>(null)
  const [exportCamera, setExportCamera] = useState('grid')
  const prefs = usePrefs()
  // Exports carry what the player shows over the video, unless changed here.
  const [exportHud, setExportHud] = useState(prefs.hud)
  const [exportClock, setExportClock] = useState(prefs.clock)
  const [exportHeight, setExportHeight] = useState<'full' | '1080' | '720'>('full')
  const [timelapse, setTimelapse] = useState(false)
  // The sped-up part's length in minutes, and the seconds kept at normal speed at each end.
  const [lapseMinutes, setLapseMinutes] = useState(1)
  const [lapseHead, setLapseHead] = useState(0)
  const [lapseTail, setLapseTail] = useState(0)
  const [dialog, setDialog] = useState<'collect' | 'trim' | 'trash' | 'keep' | { segment: number } | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const query = useQuery({
    queryKey: ['event', id],
    queryFn: () => api.event(id),
    // Keep the page fresh while something is being processed for this event.
    refetchInterval: (q) => (q.state.data && [...q.state.data.jobs, ...q.state.data.exports].some(isActive) ? 1500 : false),
  })
  const detail = query.data
  const drive = useQuery({
    queryKey: ['drive', id],
    queryFn: () => api.driveData(id),
    enabled: detail?.summary.hasDriveData === true,
    staleTime: Infinity,
    retry: false,
  })
  const route = useMemo(() => routeOf(drive.data), [drive.data])
  const archive = useQuery(authQuery).data?.archive ?? null

  // Where playback is, a few times a second, so the map can follow the car without redrawing the page every frame.
  const [position, setPosition] = useState(0)
  const lastPosition = useRef(0)
  const onPosition = useCallback((seconds: number) => {
    if (Math.abs(seconds - lastPosition.current) < 0.25) return
    lastPosition.current = seconds
    setPosition(seconds)
  }, [])

  useEffect(() => {
    setRange(null)
    setActionError(null)
    setNotice(null)
  }, [id])

  if (query.isPending) {
    return (
      <div className="flex h-[60dvh] items-center justify-center">
        <Spinner className="size-7" />
      </div>
    )
  }
  if (!detail) {
    return (
      <EmptyState icon={<AlertTriangle className="size-6" />} title="Event not found">
        It may have been deleted. <Link to="/" className="text-fg underline">Back to events</Link>
      </EmptyState>
    )
  }

  const { summary } = detail
  const marker = carAt(detail, drive.data, position)
  const place = placeOf(summary)
  const job = (kind: Job['kind']) => detail.jobs.find((j) => j.kind === kind)
  const previewJob = job('preview')
  const transcodeJob = job('transcode')
  const archiveJob = job('archive')
  const canArchive = !!archive && !summary.archived && !summary.trashedAt
  const unplayable = detail.segments.flatMap((s) => s.files).filter((f) => !f.playable)
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['event', id] })
  const setDetail = (patch: (d: EventDetail) => EventDetail) => queryClient.setQueryData<EventDetail>(['event', id], (d) => d && patch(d))

  async function run(action: () => Promise<unknown>) {
    setActionError(null)
    try {
      await action()
      await refresh()
    } catch (e) {
      setActionError(e instanceof Error ? e.message : 'Something went wrong')
    }
  }

  async function toggleFavorite() {
    const favorite = !summary.favorite
    setDetail((d) => ({ ...d, summary: { ...d.summary, favorite } }))
    await run(() => api.patchEvent(id, { favorite }))
    queryClient.invalidateQueries({ queryKey: ['events'] })
    queryClient.invalidateQueries({ queryKey: ['facets'] })
  }

  return (
    <div className="rise">
      <div className="mb-4 flex items-center gap-2">
        <Button size="sm" variant="ghost" icon={<ArrowLeft className="size-4" />} onClick={() => (window.history.length > 1 ? navigate(-1) : navigate('/'))}>
          Back
        </Button>
        <div className="ml-auto flex items-center gap-1">
          <IconButton label="Newer event" disabled={!detail.newerId} onClick={() => navigate(`/events/${detail.newerId}`, { replace: true })} className="disabled:opacity-30">
            <ChevronLeft className="size-5" />
          </IconButton>
          <IconButton label="Older event" disabled={!detail.olderId} onClick={() => navigate(`/events/${detail.olderId}`, { replace: true })} className="disabled:opacity-30">
            <ChevronRight className="size-5" />
          </IconButton>
        </div>
      </div>

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="min-w-0 space-y-4">
          <Player
            key={id}
            detail={detail}
            previewJob={previewJob}
            onGeneratePreview={() => run(() => api.process(id, 'preview'))}
            range={range}
            onRangeChange={setRange}
            onPosition={onPosition}
            drive={drive.data}
          />

          {unplayable.length > 0 && (
            <Card className="flex flex-wrap items-center gap-3 border-warn/40 bg-warn/5 p-4">
              <AlertTriangle className="size-5 shrink-0 text-warn" />
              <div className="min-w-0 flex-1 text-sm">
                <p className="font-medium">
                  {unplayable.length} {unplayable.length === 1 ? 'clip uses' : 'clips use'} {(unplayable[0].codec ?? 'a format').toUpperCase()}, which some browsers can't play.
                </p>
                {isActive(transcodeJob) ? (
                  <div className="mt-2 max-w-xs">
                    <ProgressBar value={transcodeJob!.progress} />
                  </div>
                ) : (
                  <p className="text-dim">Make compatible copies to play them anywhere. The originals stay untouched.</p>
                )}
              </div>
              {!isActive(transcodeJob) && (
                <Button size="sm" onClick={() => run(() => api.process(id, 'transcode'))}>
                  Make compatible copies
                </Button>
              )}
            </Card>
          )}

          {canArchive && (isActive(archiveJob) || archiveJob?.status === 'failed') && (
            <Card className="flex flex-wrap items-center gap-3 p-4">
              <Archive className="size-5 shrink-0 text-dim" />
              <div className="min-w-0 flex-1 text-sm">
                {isActive(archiveJob) ? (
                  <>
                    <p className="font-medium">{archiveJob!.status === 'running' ? 'Copying to the archive…' : 'Waiting to copy to the archive…'}</p>
                    <div className="mt-2 max-w-xs">
                      <ProgressBar value={archiveJob!.progress} />
                    </div>
                  </>
                ) : (
                  <p className="text-accent-hover">Copying to the archive failed: {archiveJob!.error}</p>
                )}
              </div>
            </Card>
          )}

          {range && (
            <Card className="rise flex flex-wrap items-center gap-3 border-blue/50 p-4">
              <Scissors className="size-5 shrink-0 text-blue" />
              <div className="tabular min-w-56 flex-1 text-sm">
                <p className="font-medium">
                  Clip {formatClock(range[0])} – {formatClock(range[1])} <span className="font-normal text-dim">({formatDuration(range[1] - range[0])})</span>
                </p>
                <p className="text-dim">
                  Drag the blue handles on the timeline to adjust, or{' '}
                  <button className="text-fg underline-offset-2 hover:underline" onClick={() => setRange([0, detail.segments.reduce((sum, s) => sum + s.durationSec, 0)])}>
                    select the whole event
                  </button>
                  .
                </p>
              </div>
              <select value={exportCamera} onChange={(e) => setExportCamera(e.target.value)} className={inputClass + ' !w-auto'} aria-label="Camera to export">
                <option value="grid">All cameras (grid)</option>
                {summary.cameras.map((c) => (
                  <option key={c} value={c}>
                    {cameraLabel(c)}
                  </option>
                ))}
              </select>
              <label className="flex items-center gap-2 text-[13px] text-dim" title="Draw the date and time in the top right corner of the exported video">
                <input type="checkbox" checked={exportClock} onChange={(e) => setExportClock(e.target.checked)} className="size-4 accent-blue" />
                Date and time
              </label>
              {summary.hasDriveData && (
                <label className="flex items-center gap-2 text-[13px] text-dim" title="Draw the speed, gear, pedals, steering and g-force over the exported video">
                  <input type="checkbox" checked={exportHud} onChange={(e) => setExportHud(e.target.checked)} className="size-4 accent-blue" />
                  Driving data
                </label>
              )}
              <select value={exportHeight} onChange={(e) => setExportHeight(e.target.value as typeof exportHeight)} className={inputClass + ' !w-auto'} aria-label="Size of the exported video">
                <option value="full">Full size</option>
                <option value="1080">1080p</option>
                <option value="720">720p</option>
              </select>
              <label className="flex items-center gap-2 text-[13px] text-dim" title="Speed the clip up to a length you choose">
                <input type="checkbox" checked={timelapse} onChange={(e) => setTimelapse(e.target.checked)} className="size-4 accent-blue" />
                Time-lapse
              </label>
              <Button
                variant="primary"
                icon={<Download className="size-4" />}
                onClick={() =>
                  run(async () => {
                    await api.exportClip(
                      id,
                      exportCamera,
                      range[0],
                      range[1],
                      exportClock ? { dateFormat: prefs.dateFormat } : null,
                      exportHud && summary.hasDriveData ? { speedUnit: prefs.speedUnit } : undefined,
                      {
                        timelapse: timelapse ? { targetSec: lapseMinutes * 60, headSec: lapseHead, tailSec: lapseTail } : undefined,
                        height: exportHeight === 'full' ? undefined : (Number(exportHeight) as 720 | 1080),
                      },
                    )
                    setRange(null)
                  })
                }
              >
                Export
              </Button>
              <Button icon={<Scissors className="size-4" />} onClick={() => setDialog('keep')}>
                Keep only this
              </Button>
              {timelapse && (
                <TimelapseFields
                  rangeSec={range[1] - range[0]}
                  minutes={lapseMinutes}
                  head={lapseHead}
                  tail={lapseTail}
                  onMinutes={setLapseMinutes}
                  onHead={setLapseHead}
                  onTail={setLapseTail}
                />
              )}
            </Card>
          )}

          {actionError && <p className="text-sm text-accent-hover">{actionError}</p>}
          {notice && <p className="text-sm text-dim">{notice}</p>}

          {detail.exports.length > 0 && (
            <Card className="p-4">
              <h3 className="label mb-3">Exported clips</h3>
              <ul className="divide-y divide-line">
                {detail.exports.map((e) => (
                  <ExportRow key={e.id} job={e} />
                ))}
              </ul>
            </Card>
          )}

          <Card className="overflow-hidden">
            <details>
              <summary className="flex cursor-pointer items-center justify-between px-4 py-3.5 text-sm font-medium select-none hover:bg-raised">
                Original files
                <span className="text-[13px] font-normal text-dim">
                  {summary.segmentCount} {summary.segmentCount === 1 ? 'segment' : 'segments'} · {formatBytes(summary.sizeBytes)}
                </span>
              </summary>
              <ul className="divide-y divide-line border-t border-line">
                {detail.segments.map((s) => (
                  <li key={s.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2.5 text-[13px]">
                    <span className="tabular w-28 font-medium">{formatTime(s.startTime, true)}</span>
                    <span className="tabular w-12 text-dim">{formatClock(s.durationSec)}</span>
                    <span className="flex flex-1 flex-wrap gap-1.5">
                      {s.files.map((f) => (
                        <a
                          key={f.id}
                          href={`${f.url}?download=true`}
                          title={`Download ${cameraLabel(f.camera)} (${formatBytes(f.sizeBytes)})`}
                          className="inline-flex h-6 items-center gap-1 rounded-md border border-line px-2 text-[11px] font-medium text-dim transition-colors hover:border-line-strong hover:text-fg"
                        >
                          <Download className="size-3" />
                          {cameraShort(f.camera)}
                        </a>
                      ))}
                    </span>
                    {detail.segments.length > 1 && (
                      <IconButton label="Delete this segment" className="size-7" onClick={() => setDialog({ segment: s.id })}>
                        <Trash2 className="size-3.5" />
                      </IconButton>
                    )}
                  </li>
                ))}
              </ul>
            </details>
          </Card>
        </div>

        <aside className="space-y-4">
          <Card className="p-5">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="mb-2 flex flex-wrap gap-1.5">
                  <Badge tone={summary.type === 'sentry' ? 'accent' : summary.type === 'saved' ? 'neutral' : 'blue'}>{TYPE_LABEL[summary.type].toUpperCase()}</Badge>
                  {summary.hasPreview && <Badge tone="ok">MERGED</Badge>}
                  {summary.archived && <Badge tone="neutral">ARCHIVED</Badge>}
                </div>
                <h1 className="text-xl leading-tight font-semibold">{eventTitle(summary)}</h1>
                <p className="mt-1.5 text-sm text-dim">{formatDay(summary.triggerTime ?? summary.startTime)}</p>
                <p className="tabular text-sm text-dim">
                  {formatTime(summary.startTime)} – {formatTime(summary.endTime)}
                </p>
              </div>
              <div className="flex shrink-0 items-center">
                {canArchive && !isActive(archiveJob) && (
                  <IconButton
                    label={archive.writable ? 'Copy to the archive' : `The archive folder ${archive.folder} can't be written to right now`}
                    disabled={!archive.writable}
                    onClick={() => run(() => api.archiveEvent(id))}
                    className="disabled:opacity-30"
                  >
                    <Archive className="size-5" />
                  </IconButton>
                )}
                <IconButton label={summary.favorite ? 'Remove from favorites' : 'Add to favorites'} onClick={toggleFavorite} className={summary.favorite ? '!text-warn' : ''}>
                  <Star className="size-5" fill={summary.favorite ? 'currentColor' : 'none'} />
                </IconButton>
                <Menu
                  trigger={(_, toggle) => (
                    <IconButton label="More actions" onClick={toggle}>
                      <MoreHorizontal className="size-5" />
                    </IconButton>
                  )}
                >
                  {(close) => (
                    <>
                      <MenuItem icon={<FolderPlus className="size-4" />} onClick={() => { close(); setDialog('collect') }}>
                        Add to collection
                      </MenuItem>
                      <MenuItem icon={<RefreshCw className="size-4" />} onClick={() => { close(); run(() => api.process(id, 'thumbnail')) }}>
                        Refresh thumbnail
                      </MenuItem>
                      {summary.lat != null && summary.lon != null && (
                        <MenuItem
                          icon={<House className="size-4" />}
                          onClick={() => {
                            close()
                            run(async () => {
                              const settings = await api.settings()
                              const saved = await api.saveSettings({ ...settings, homeLat: summary.lat, homeLon: summary.lon })
                              queryClient.setQueryData(['settings'], saved)
                              setNotice(
                                saved.homeCleanupEnabled
                                  ? 'Home location updated.'
                                  : 'Home location set. Turn on the clean-up of home events in Admin → Settings.',
                              )
                            })
                          }}
                        >
                          This is home
                        </MenuItem>
                      )}
                      {detail.trim && (
                        <MenuItem icon={<Scissors className="size-4" />} onClick={() => { close(); setDialog('trim') }}>
                          Trim to the trigger
                        </MenuItem>
                      )}
                      <MenuItem icon={<Trash2 className="size-4" />} danger onClick={() => { close(); setDialog('trash') }}>
                        Delete event
                      </MenuItem>
                    </>
                  )}
                </Menu>
              </div>
            </div>

            <dl className="mt-5 grid grid-cols-3 gap-3 border-t border-line pt-4 text-sm">
              <Fact label="Length" value={formatDuration(summary.durationSec)} />
              <Fact label="Cameras" value={String(summary.cameras.length)} />
              <Fact label="Size" value={formatBytes(summary.sizeBytes)} />
            </dl>
            {summary.reason && (
              <p className="mt-3 truncate font-mono text-[11px] text-faint" title="Tesla's reason code and, for bumps, the measured jolt">
                {summary.reason}
                {summary.reasonValue != null && ` · ${summary.reasonValue.toFixed(2)}`}
              </p>
            )}
          </Card>

          {detail.homeCleanupAt && (
            <Card className="flex gap-3 p-4">
              <House className="mt-0.5 size-5 shrink-0 text-dim" />
              <p className="text-sm text-dim">
                Recorded at home. Moves to the trash on {formatDay(detail.homeCleanupAt)} unless you favorite it or add it to a collection.
              </p>
            </Card>
          )}

          {summary.lat != null && summary.lon != null && (
            <Card className="overflow-hidden">
              {route.length >= 2 ? (
                <RouteMap route={route} marker={marker} className="h-56 w-full" />
              ) : (
                <MiniMap lat={summary.lat} lon={summary.lon} className="h-44 w-full" />
              )}
              <div className="flex items-center justify-between gap-3 px-4 py-3">
                <p className="flex min-w-0 items-center gap-1.5 text-sm">
                  <MapPin className="size-4 shrink-0 text-accent-hover" />
                  <span className="truncate">{place ?? 'Unknown place'}</span>
                </p>
                <div className="flex shrink-0 gap-3 text-[13px] text-dim">
                  <Link to={`/map?focus=${id}`} className="hover:text-fg">
                    All events
                  </Link>
                  <a
                    href={`https://www.google.com/maps/search/?api=1&query=${summary.lat},${summary.lon}`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 hover:text-fg"
                  >
                    Maps <ExternalLink className="size-3" />
                  </a>
                </div>
              </div>
            </Card>
          )}

          <Card className="p-5">
            <h3 className="label mb-3">Merged video</h3>
            {detail.preview ? (
              <div className="flex items-center justify-between gap-3">
                <p className="text-sm text-dim">
                  All cameras in one file · {formatBytes(detail.preview.sizeBytes)}
                </p>
                <a href={`${detail.preview.url}?download=true`}>
                  <Button size="sm" icon={<Download className="size-4" />}>
                    Download
                  </Button>
                </a>
              </div>
            ) : isActive(previewJob) ? (
              <div className="space-y-2">
                <p className="text-sm text-dim">{previewJob!.status === 'running' ? `Merging… ${Math.round(previewJob!.progress * 100)}%` : 'Waiting in the queue…'}</p>
                <ProgressBar value={previewJob!.progress} />
              </div>
            ) : (
              <div className="space-y-3">
                <p className="text-sm text-dim">Combine every camera into a single video for phones and sharing.</p>
                {previewJob?.status === 'failed' && <p className="text-sm [overflow-wrap:anywhere] text-accent-hover">The last attempt failed: {previewJob.error?.slice(0, 160)}</p>}
                <Button size="sm" icon={<LayoutGrid className="size-4" />} onClick={() => run(() => api.process(id, 'preview'))}>
                  Create merged video
                </Button>
              </div>
            )}
          </Card>

          <Card className="p-5">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="label">Collections</h3>
              <button onClick={() => setDialog('collect')} className="text-[13px] text-dim hover:text-fg">
                Add
              </button>
            </div>
            {detail.collections.length === 0 ? (
              <p className="text-sm text-faint">Not in any collection.</p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {detail.collections.map((c) => (
                  <span key={c.id} className="inline-flex h-7 items-center gap-1 rounded-full border border-line bg-raised pr-1 pl-3 text-[13px]">
                    <Link to={`/collections/${c.id}`} className="hover:underline">
                      {c.name}
                    </Link>
                    <button
                      aria-label={`Remove from ${c.name}`}
                      onClick={() => run(() => api.removeFromCollection(c.id, id))}
                      className="flex size-5 items-center justify-center rounded-full text-faint hover:bg-hover hover:text-fg"
                    >
                      <X className="size-3" />
                    </button>
                  </span>
                ))}
              </div>
            )}
          </Card>

          <Notes key={id} id={id} initial={detail.notes ?? ''} />
        </aside>
      </div>

      {dialog === 'collect' && (
        <CollectionPicker
          current={detail.collections.map((c) => c.id)}
          onPick={(collectionId, isMember) => (isMember ? api.removeFromCollection(collectionId, id) : api.addToCollection(collectionId, id))}
          onClose={() => {
            setDialog(null)
            refresh()
          }}
        />
      )}
      {dialog === 'trash' && (
        <ConfirmDialog
          title="Delete this event?"
          message="The clips move to the trash and can be restored from the Admin page until the trash is emptied."
          confirmLabel="Move to trash"
          danger
          onConfirm={async () => {
            await api.trashEvent(id)
            queryClient.invalidateQueries({ queryKey: ['events'] })
            queryClient.invalidateQueries({ queryKey: ['facets'] })
            navigate(detail.olderId ? `/events/${detail.olderId}` : '/', { replace: true })
          }}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog === 'keep' && range && (
        <ConfirmDialog
          title="Keep only this part of the event?"
          message={`Every camera's footage outside ${formatClock(range[0])} – ${formatClock(range[1])} moves to the trash folder (about ${formatBytes(bytesOutside(detail, range))}), and the event is rebuilt from what's left. Cuts land on the nearest keyframe, so a second or two more may stay. The space is freed when the trash is emptied.`}
          confirmLabel="Keep this part"
          danger
          onConfirm={async () => {
            await api.keepRange(id, range[0], range[1])
            setRange(null)
            // The event is reindexed in the background; give it a moment before reloading.
            await new Promise((r) => setTimeout(r, 1500))
            await refresh()
            queryClient.invalidateQueries({ queryKey: ['events'] })
          }}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog === 'trim' && detail.trim && (
        <ConfirmDialog
          title="Trim this event to the trigger?"
          message={`Keeps the footage from ${formatDuration(detail.trim.beforeSec)} before the trigger to ${formatDuration(detail.trim.afterSec)} after it. The other ${detail.trim.segments} of ${detail.segments.length} segments (${formatBytes(detail.trim.bytes)}) move to the trash folder, and the merged video is rebuilt.`}
          confirmLabel="Trim event"
          danger
          onConfirm={async () => {
            await api.trimEvent(id)
            // The event is reindexed in the background; give it a moment before reloading.
            await new Promise((r) => setTimeout(r, 1500))
            await refresh()
            queryClient.invalidateQueries({ queryKey: ['events'] })
          }}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog && typeof dialog === 'object' && (
        <ConfirmDialog
          title="Delete this segment?"
          message="Every camera's file for this minute moves to the trash folder. The rest of the event stays, and its merged video is rebuilt when needed."
          confirmLabel="Delete segment"
          danger
          onConfirm={async () => {
            await api.trashSegment(id, dialog.segment)
            // The event is reindexed in the background; give it a moment before reloading.
            await new Promise((r) => setTimeout(r, 1500))
            await refresh()
          }}
          onClose={() => setDialog(null)}
        />
      )}
    </div>
  )
}

/** Roughly what keeping only a range removes: each segment's files, in proportion to the time cut from it. */
function bytesOutside(detail: EventDetail, [start, end]: [number, number]) {
  let at = 0
  let bytes = 0
  for (const seg of detail.segments) {
    const kept = Math.max(0, Math.min(end, at + seg.durationSec) - Math.max(start, at))
    const size = seg.files.reduce((sum, f) => sum + f.sizeBytes, 0)
    bytes += seg.durationSec > 0 ? size * (1 - kept / seg.durationSec) : 0
    at += seg.durationSec
  }
  return bytes
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="label">{label}</dt>
      <dd className="tabular mt-1 font-medium">{value}</dd>
    </div>
  )
}

/** How long the sped-up part lasts and how much real time to keep at each end, with what that makes of the clip. */
function TimelapseFields(props: {
  rangeSec: number
  minutes: number
  head: number
  tail: number
  onMinutes: (v: number) => void
  onHead: (v: number) => void
  onTail: (v: number) => void
}) {
  const plan = planTimelapse(props.rangeSec, { targetSec: props.minutes * 60, headSec: props.head, tailSec: props.tail })
  const number = (value: number, onChange: (v: number) => void, label: string, step: number) => (
    <input
      type="number"
      min={0}
      step={step}
      value={value}
      onChange={(e) => onChange(Math.max(0, Number(e.target.value) || 0))}
      aria-label={label}
      className={inputClass + ' !w-20'}
    />
  )
  return (
    <div className="flex basis-full flex-wrap items-center gap-x-4 gap-y-2 border-t border-line pt-3 text-[13px] text-dim">
      <label className="flex items-center gap-2">
        Sped up to {number(props.minutes, props.onMinutes, 'Length of the sped-up part in minutes', 0.5)} min
      </label>
      <label className="flex items-center gap-2">
        Real time at the start {number(props.head, props.onHead, 'Seconds at normal speed at the start', 5)} s
      </label>
      <label className="flex items-center gap-2">
        and at the end {number(props.tail, props.onTail, 'Seconds at normal speed at the end', 5)} s
      </label>
      <p className="tabular basis-full text-fg">
        {plan.speed > 1
          ? `${formatDuration(plan.middle)} plays ${plan.speed >= 10 ? Math.round(plan.speed) : plan.speed.toFixed(1)}× faster. The video runs ${formatClock(plan.lengthSec)}.`
          : 'That is close to real time, so the clip is exported at normal speed. Pick a shorter length or a longer clip.'}
      </p>
    </div>
  )
}

function ExportRow({ job }: { job: Job }) {
  const args = job.args
    ? (JSON.parse(job.args) as { camera: string; start: number; end: number; hud?: boolean; clock?: boolean; timelapse?: { targetSec: number } | null; height?: number | null })
    : null
  return (
    <li className="flex items-center gap-3 py-2.5 text-sm">
      <div className="tabular min-w-0 flex-1">
        <p className="font-medium">
          {args ? `${cameraLabel(args.camera)} · ${formatClock(args.start)} – ${formatClock(args.end)}${args.clock ? ' · date and time' : ''}${args.hud ? ' · driving data' : ''}${args.timelapse ? ` · time-lapse of ${formatClock(args.timelapse.targetSec)}` : ''}${args.height ? ` · ${args.height}p` : ''}` : `Export ${job.id}`}
        </p>
        {job.status === 'running' && (
          <div className="mt-1.5 max-w-52">
            <ProgressBar value={job.progress} />
          </div>
        )}
        {job.status === 'queued' && <p className="text-[13px] text-dim">Waiting in the queue…</p>}
        {job.status === 'failed' && <p className="truncate text-[13px] text-accent-hover">{job.error}</p>}
        {job.status === 'done' && job.outputSizeBytes != null && <p className="text-[13px] text-dim">{formatBytes(job.outputSizeBytes)}</p>}
      </div>
      {job.status === 'done' && (
        <a href={`/api/media/export/${job.id}`}>
          <Button size="sm" icon={<Download className="size-4" />}>
            Download
          </Button>
        </a>
      )}
    </li>
  )
}

function Notes({ id, initial }: { id: number; initial: string }) {
  const queryClient = useQueryClient()
  const [value, setValue] = useState(initial)
  const [saved, setSaved] = useState(initial)
  const [state, setState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle')

  async function save() {
    if (value === saved) return
    setState('saving')
    try {
      await api.patchEvent(id, { notes: value })
      setSaved(value)
      setState('saved')
      queryClient.invalidateQueries({ queryKey: ['events'] })
    } catch {
      setState('error')
    }
  }

  return (
    <Card className="p-5">
      <div className="mb-3 flex items-center justify-between">
        <h3 className="label">Notes</h3>
        <span className={cx('text-xs', state === 'error' ? 'text-accent-hover' : 'text-faint')}>
          {state === 'saving' ? 'Saving…' : state === 'saved' ? 'Saved' : state === 'error' ? "Couldn't save" : ''}
        </span>
      </div>
      <textarea
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onBlur={save}
        rows={3}
        placeholder="What happened here?"
        className={inputClass + ' h-auto resize-y py-2.5 leading-relaxed'}
      />
    </Card>
  )
}
