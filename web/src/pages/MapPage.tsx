import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { MapPinOff, Route, SlidersHorizontal, Star, X } from 'lucide-react'
import type { GeoJSONSource, Map as MapLibreMap, Marker } from 'maplibre-gl'
import { api, thumbUrl, type EventType, type MapPoint } from '../api'
import { DrivePane } from '../components/DrivePane'
import { loadMapLibre, mapStyle } from '../lib/map'
import { resolvedTheme } from '../lib/prefs'
import { cx, eventTitle, formatDateTime, reasonLabel } from '../lib/format'
import { Segmented, Spinner, inputClass } from '../components/ui'

// Saved events are drawn in the text colour, so they flip with the theme.
const typeColors = (): Record<EventType, string> =>
  resolvedTheme() === 'light' ? { sentry: '#d81b21', saved: '#3a3a41', recent: '#2f5bd3' } : { sentry: '#e82127', saved: '#f5f5f7', recent: '#3e6ae1' }

type Period = 'all' | '7' | '30' | '90' | 'custom'

/** A Date as YYYY-MM-DD in local time, the form the date inputs and the events API use. */
const localDay = (d: Date) => d.toLocaleDateString('en-CA')

/** Every located event on one map. Nearby events cluster; a cluster that can't split further opens as a list. */
export default function MapPage() {
  const [params, setParams] = useSearchParams()
  const focusId = Number(params.get('focus')) || null
  const [type, setType] = useState<'all' | EventType>('all')
  const [favorite, setFavorite] = useState(false)
  // The rest of the filters live in the address, so a filtered map can be bookmarked or shared.
  const reason = params.get('reason') ?? undefined
  const city = params.get('city') ?? undefined
  const collection = Number(params.get('collection')) || undefined
  const customFrom = params.get('from') ?? undefined
  const customTo = params.get('to') ?? undefined
  const period: Period = customFrom || customTo ? 'custom' : ((params.get('period') as Period | null) ?? 'all')
  const days = period === 'all' || period === 'custom' ? null : Number(period)
  // Read the clock once; "last 7 days" doesn't need to roll over while the page is open.
  const [today] = useState(() => Date.now())
  const from = days ? localDay(new Date(today - (days - 1) * 86_400_000)) : customFrom
  const to = days ? undefined : customTo
  const [showFilters, setShowFilters] = useState(false)
  const filterCount = [reason, city, collection, customFrom, customTo].filter(Boolean).length
  const [picked, setPicked] = useState<MapPoint[] | null>(null)
  const [ready, setReady] = useState(false)
  const [showDrives, setShowDrives] = useState(true)
  const [drive, setDrive] = useState<number | null>(null)
  const cursor = useRef<Marker | null>(null)

  const node = useRef<HTMLDivElement>(null)
  const map = useRef<MapLibreMap | null>(null)
  const fitted = useRef(false)

  const points = useQuery({
    queryKey: ['map', type, favorite, reason, city, collection, from, to],
    queryFn: () =>
      api.mapPoints({ type: type === 'all' ? undefined : type, favorite: favorite || undefined, reason, city, collection, from, to }),
    placeholderData: (previous) => previous,
  })
  // Routes the clips themselves recorded (recent firmware), drawn under the markers with the same filters.
  const routes = useQuery({
    queryKey: ['map-routes', type, favorite, reason, city, collection, from, to],
    queryFn: () =>
      api.eventRoutes({ type: type === 'all' ? undefined : type, favorite: favorite || undefined, reason, city, collection, from, to }),
    placeholderData: (previous) => previous,
  })
  const facets = useQuery({ queryKey: ['facets'], queryFn: api.facets })
  const collections = useQuery({ queryKey: ['collections'], queryFn: api.collections })
  const byId = useMemo(() => new Map((points.data ?? []).map((p) => [p.id, p])), [points.data])
  const byIdRef = useRef(byId)
  byIdRef.current = byId
  // Drives come from car-logger or TeslaMate; without them the query just comes back empty and nothing is drawn. They follow
  // the time period; the other filters are about events.
  const drives = useQuery({ queryKey: ['car', 'drives', days ?? 365], queryFn: () => api.carDrives(days ?? 365), retry: false })
  const driveList = useMemo(
    () => (drives.data ?? []).filter((d) => (!from || localDay(new Date(d.start)) >= from) && (!to || localDay(new Date(d.start)) <= to)),
    [drives.data, from, to],
  )
  const hasDrives = (drives.data?.length ?? 0) > 0

  function setFilter(changes: Record<string, string | undefined>) {
    const next = new URLSearchParams(params)
    next.delete('focus')
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value)
      else next.delete(key)
    }
    setParams(next, { replace: true })
  }

  function setPeriod(p: Period) {
    setFilter({ period: p === 'all' || p === 'custom' ? undefined : p, from: undefined, to: undefined })
  }

  useEffect(() => {
    let cancelled = false
    loadMapLibre().then((maplibre) => {
      if (cancelled || !node.current) return
      const m = new maplibre.Map({ container: node.current, style: mapStyle(), center: [-98, 38], zoom: 3, attributionControl: { compact: true } })
      m.addControl(new maplibre.NavigationControl({ showCompass: false }), 'bottom-right')
      map.current = m
      m.on('load', () => {
        const TYPE_COLOR = typeColors()
        const edge = resolvedTheme() === 'light' ? '#ffffff' : '#0a0a0b'
        // Drives go in first so the event markers stay on top of them.
        m.addSource('drives', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } })
        const lineLayout = { 'line-join': 'round', 'line-cap': 'round' } as const
        const none = ['==', ['get', 'id'], -1] as ['==', ['get', string], number]
        m.addLayer({ id: 'drives', type: 'line', source: 'drives', layout: lineLayout, paint: { 'line-color': '#3e6ae1', 'line-width': 3, 'line-opacity': 0.55 } })
        m.addLayer({ id: 'drive-hover', type: 'line', source: 'drives', layout: lineLayout, filter: none, paint: { 'line-color': '#7b9bff', 'line-width': 5 } })
        m.addLayer({ id: 'drive-picked-casing', type: 'line', source: 'drives', layout: lineLayout, filter: none, paint: { 'line-color': edge, 'line-width': 10, 'line-opacity': 0.8 } })
        m.addLayer({ id: 'drive-picked', type: 'line', source: 'drives', layout: lineLayout, filter: none, paint: { 'line-color': '#5b85ff', 'line-width': 5 } })
        // A wide invisible line makes a thin route easy to hover and click.
        m.addLayer({ id: 'drives-hit', type: 'line', source: 'drives', layout: lineLayout, paint: { 'line-color': '#000000', 'line-width': 16, 'line-opacity': 0 } })
        m.addSource('routes', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } })
        m.addLayer({ id: 'routes', type: 'line', source: 'routes', layout: lineLayout, paint: { 'line-color': ['match', ['get', 'type'], 'sentry', TYPE_COLOR.sentry, 'saved', TYPE_COLOR.saved, TYPE_COLOR.recent], 'line-width': 3.5, 'line-opacity': 0.75 } })
        m.addLayer({ id: 'routes-hit', type: 'line', source: 'routes', layout: lineLayout, paint: { 'line-color': '#000000', 'line-width': 16, 'line-opacity': 0 } })
        m.addSource('events', { type: 'geojson', data: { type: 'FeatureCollection', features: [] }, cluster: true, clusterRadius: 46, clusterMaxZoom: 17 })
        m.addLayer({
          id: 'clusters',
          type: 'circle',
          source: 'events',
          filter: ['has', 'point_count'],
          paint: {
            'circle-color': '#e82127',
            'circle-opacity': 0.88,
            'circle-radius': ['step', ['get', 'point_count'], 16, 10, 21, 50, 27, 200, 34],
            'circle-stroke-width': 6,
            'circle-stroke-color': 'rgba(232,33,39,0.22)',
          },
        })
        m.addLayer({
          id: 'cluster-count',
          type: 'symbol',
          source: 'events',
          filter: ['has', 'point_count'],
          layout: { 'text-field': ['get', 'point_count_abbreviated'], 'text-font': ['Noto Sans Bold'], 'text-size': 13, 'text-allow-overlap': true },
          paint: { 'text-color': '#ffffff' },
        })
        m.addLayer({
          id: 'points',
          type: 'circle',
          source: 'events',
          filter: ['!', ['has', 'point_count']],
          paint: {
            'circle-color': ['match', ['get', 'type'], 'sentry', TYPE_COLOR.sentry, 'saved', TYPE_COLOR.saved, TYPE_COLOR.recent],
            'circle-radius': 7,
            'circle-stroke-width': 2,
            'circle-stroke-color': edge,
          },
        })

        m.on('click', 'clusters', async (e) => {
          const feature = e.features?.[0]
          if (!feature) return
          const source = m.getSource('events') as GeoJSONSource
          const clusterId = feature.properties.cluster_id as number
          const center = (feature.geometry as unknown as { coordinates: [number, number] }).coordinates
          const zoom = await source.getClusterExpansionZoom(clusterId)
          // Events recorded at the same spot (home, work) never separate; list them instead.
          if (zoom > 17 || m.getZoom() >= 16.5) {
            const leaves = await source.getClusterLeaves(clusterId, 500, 0)
            const list = leaves.map((l) => byIdRef.current.get(l.properties!.id as number)).filter((p): p is MapPoint => !!p)
            setDrive(null)
            setPicked(list.sort((a, b) => b.startTime.localeCompare(a.startTime)))
          } else {
            m.easeTo({ center, zoom: zoom + 0.5 })
          }
        })
        m.on('click', 'points', (e) => {
          const point = byIdRef.current.get(e.features?.[0]?.properties.id as number)
          if (point) {
            setDrive(null)
            setPicked([point])
          }
        })
        m.on('mousemove', 'drives-hit', (e) => {
          m.setFilter('drive-hover', ['==', ['get', 'id'], (e.features?.[0]?.properties.id as number) ?? -1])
        })
        m.on('mouseleave', 'drives-hit', () => m.setFilter('drive-hover', ['==', ['get', 'id'], -1]))
        m.on('click', 'drives-hit', (e) => {
          // An event marker over the line wins; it has its own click.
          if (m.queryRenderedFeatures(e.point, { layers: ['clusters', 'points'] }).length) return
          const id = e.features?.[0]?.properties.id as number | undefined
          if (id == null) return
          setPicked(null)
          setDrive(id)
        })
        m.on('click', 'routes-hit', (e) => {
          if (m.queryRenderedFeatures(e.point, { layers: ['clusters', 'points'] }).length) return
          const point = byIdRef.current.get(e.features?.[0]?.properties.id as number)
          if (point) {
            setDrive(null)
            setPicked([point])
          }
        })
        for (const layer of ['clusters', 'points', 'drives-hit', 'routes-hit']) {
          m.on('mouseenter', layer, () => (m.getCanvas().style.cursor = 'pointer'))
          m.on('mouseleave', layer, () => (m.getCanvas().style.cursor = ''))
        }
        setReady(true)
      })
    })
    return () => {
      cancelled = true
      map.current?.remove()
      map.current = null
    }
  }, [])

  useEffect(() => {
    const m = map.current
    if (!ready || !m || !points.data) return
    const source = m.getSource('events') as GeoJSONSource
    source.setData({
      type: 'FeatureCollection',
      features: points.data.map((p) => ({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [p.lon, p.lat] },
        properties: { id: p.id, type: p.type },
      })),
    })
    if (fitted.current || points.data.length === 0) return
    fitted.current = true
    const focus = focusId ? byId.get(focusId) : undefined
    if (focus) {
      m.jumpTo({ center: [focus.lon, focus.lat], zoom: 15 })
      setPicked([focus])
      return
    }
    const lons = points.data.map((p) => p.lon)
    const lats = points.data.map((p) => p.lat)
    m.fitBounds([[Math.min(...lons), Math.min(...lats)], [Math.max(...lons), Math.max(...lats)]], { padding: 70, maxZoom: 14, duration: 0 })
  }, [ready, points.data, byId, focusId])

  useEffect(() => {
    const m = map.current
    if (!ready || !m) return
    ;(m.getSource('drives') as GeoJSONSource).setData({
      type: 'FeatureCollection',
      features: (showDrives ? driveList : [])
        .filter((d) => d.route.length > 1)
        .map((d) => ({ type: 'Feature', geometry: { type: 'LineString', coordinates: d.route }, properties: { id: d.id } })),
    })
  }, [ready, driveList, showDrives])

  useEffect(() => {
    const m = map.current
    if (!ready || !m) return
    ;(m.getSource('routes') as GeoJSONSource).setData({
      type: 'FeatureCollection',
      features: (routes.data ?? []).map((r) => ({ type: 'Feature', geometry: { type: 'LineString', coordinates: r.points }, properties: { id: r.id, type: r.type } })),
    })
  }, [ready, routes.data])

  // The picked drive stands out, and the map moves to show all of it.
  useEffect(() => {
    const m = map.current
    if (!ready || !m) return
    const filter = ['==', ['get', 'id'], drive ?? -1] as ['==', ['get', string], number]
    m.setFilter('drive-picked', filter)
    m.setFilter('drive-picked-casing', filter)
    const route = driveList.find((d) => d.id === drive)?.route
    if (!route?.length) return
    const lons = route.map((p) => p[0])
    const lats = route.map((p) => p[1])
    // Leave room on the right for the pane on wide screens, and at the bottom on phones.
    const wide = window.matchMedia('(min-width: 640px)').matches
    m.fitBounds(
      [
        [Math.min(...lons), Math.min(...lats)],
        [Math.max(...lons), Math.max(...lats)],
      ],
      { padding: wide ? { top: 90, bottom: 60, left: 60, right: 430 } : { top: 80, bottom: 380, left: 40, right: 40 }, maxZoom: 15 },
    )
  }, [ready, drive, driveList])

  function showCursor(lonLat: [number, number] | null) {
    const m = map.current
    if (!m) return
    if (!lonLat) {
      cursor.current?.remove()
      cursor.current = null
      return
    }
    if (cursor.current) {
      cursor.current.setLngLat(lonLat)
      return
    }
    loadMapLibre().then((maplibre) => {
      const dot = Object.assign(document.createElement('div'), {
        className: 'size-3.5 rounded-full border-2 border-ink bg-fg shadow-[0_0_0_5px_rgb(245_245_247/0.25)]',
      })
      cursor.current = new maplibre.Marker({ element: dot }).setLngLat(lonLat).addTo(m)
    })
  }

  function closeDrive() {
    showCursor(null)
    setDrive(null)
  }

  return (
    <div className="relative h-[calc(100dvh-7rem-env(safe-area-inset-bottom)-var(--tb))] lg:h-[calc(100dvh-var(--tb))]">
      {/* Sized explicitly: MapLibre sets position: relative on its container, which would collapse an inset-0 box. */}
      <div ref={node} className="size-full bg-ink" />

      <div className="pointer-events-none absolute inset-x-0 top-0 flex flex-wrap items-center gap-2 p-3 sm:p-4">
        <div className="pointer-events-auto rounded-xl bg-ink/80 backdrop-blur">
          <Segmented
            value={type}
            onChange={setType}
            options={[
              { value: 'all', label: 'All' },
              { value: 'sentry', label: 'Sentry' },
              { value: 'saved', label: 'Saved' },
            ]}
          />
        </div>
        <button
          onClick={() => setFavorite((v) => !v)}
          aria-pressed={favorite}
          className={cx(
            'pointer-events-auto inline-flex h-9 items-center gap-1.5 rounded-lg border px-3 text-[13px] font-medium backdrop-blur transition-colors',
            favorite ? 'border-warn/50 bg-warn/20 text-warn' : 'border-line bg-ink/80 text-dim hover:text-fg',
          )}
        >
          <Star className="size-4" fill={favorite ? 'currentColor' : 'none'} /> Favorites
        </button>
        <div className="pointer-events-auto rounded-xl bg-ink/80 backdrop-blur">
          <Segmented
            value={period === 'custom' ? ('custom' as Period) : period}
            onChange={setPeriod}
            options={[
              { value: 'all', label: 'All time' },
              { value: '7', label: '7 days' },
              { value: '30', label: '30 days' },
              { value: '90', label: '90 days' },
              ...(period === 'custom' ? [{ value: 'custom' as Period, label: 'Dates' }] : []),
            ]}
          />
        </div>
        <button
          onClick={() => setShowFilters((v) => !v)}
          aria-expanded={showFilters}
          className={cx(
            'pointer-events-auto inline-flex h-9 items-center gap-1.5 rounded-lg border px-3 text-[13px] font-medium backdrop-blur transition-colors',
            showFilters || filterCount ? 'border-line-strong bg-raised/90 text-fg' : 'border-line bg-ink/80 text-dim hover:text-fg',
          )}
        >
          <SlidersHorizontal className="size-4" /> Filters
          {filterCount > 0 && <span className="tabular rounded-full bg-fg px-1.5 text-[11px] font-semibold text-ink">{filterCount}</span>}
        </button>
        {hasDrives && (
          <button
            onClick={() => {
              if (showDrives) closeDrive()
              setShowDrives((v) => !v)
            }}
            aria-pressed={showDrives}
            title="Drives from car-logger or TeslaMate, for the same time period"
            className={cx(
              'pointer-events-auto inline-flex h-9 items-center gap-1.5 rounded-lg border px-3 text-[13px] font-medium backdrop-blur transition-colors',
              showDrives ? 'border-blue/50 bg-blue/20 text-fg' : 'border-line bg-ink/80 text-dim hover:text-fg',
            )}
          >
            <Route className="size-4" /> Drives
          </button>
        )}
        <span className="tabular pointer-events-auto ml-auto rounded-lg bg-ink/80 px-3 py-2 text-[13px] text-dim backdrop-blur">
          {points.isPending ? (
            <Spinner className="size-4" />
          ) : (
            <>
              {plural(points.data?.length ?? 0, 'event')}
              {hasDrives && showDrives && <> · {plural(driveList.length, 'drive')}</>}
            </>
          )}
        </span>

        {showFilters && (
          <div className="rise pointer-events-auto grid w-full grid-cols-2 gap-3 rounded-2xl border border-line bg-panel/95 p-4 shadow-2xl backdrop-blur sm:max-w-3xl sm:grid-cols-3 lg:grid-cols-5">
            <FilterSelect label="Reason" value={reason ?? ''} onChange={(v) => setFilter({ reason: v || undefined })}>
              <option value="">Any reason</option>
              {facets.data?.reasons.map((r) => (
                <option key={r.value} value={r.value}>
                  {reasonLabel(r.value)} ({r.count})
                </option>
              ))}
            </FilterSelect>
            <FilterSelect label="City" value={city ?? ''} onChange={(v) => setFilter({ city: v || undefined })}>
              <option value="">Anywhere</option>
              {facets.data?.cities.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.value} ({c.count})
                </option>
              ))}
            </FilterSelect>
            <FilterSelect label="Collection" value={collection ? String(collection) : ''} onChange={(v) => setFilter({ collection: v || undefined })}>
              <option value="">Any</option>
              {collections.data?.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </FilterSelect>
            <label className="block">
              <span className="label mb-1.5 block">From</span>
              <input
                type="date"
                value={customFrom ?? ''}
                max={customTo}
                onChange={(e) => setFilter({ period: undefined, from: e.target.value || undefined })}
                className={inputClass}
              />
            </label>
            <label className="block">
              <span className="label mb-1.5 block">To</span>
              <input
                type="date"
                value={customTo ?? ''}
                min={customFrom}
                onChange={(e) => setFilter({ period: undefined, to: e.target.value || undefined })}
                className={inputClass}
              />
            </label>
            <div className="col-span-full flex flex-wrap items-center justify-between gap-2 text-[12px] text-faint">
              <span>Reason, city and collection pick events. Dates and the time period apply to drives too.</span>
              {filterCount > 0 && (
                <button
                  onClick={() => setFilter({ reason: undefined, city: undefined, collection: undefined, from: undefined, to: undefined })}
                  className="text-[13px] font-medium text-dim hover:text-fg"
                >
                  Clear filters
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {points.isSuccess && points.data.length === 0 && (filterCount > 0 || period !== 'all' || type !== 'all' || favorite) && (
        <div className="pointer-events-none absolute inset-x-0 bottom-6 flex justify-center">
          <p className="rounded-lg bg-ink/85 px-4 py-2 text-sm text-dim backdrop-blur">No events match these filters.</p>
        </div>
      )}

      {points.isSuccess && points.data.length === 0 && filterCount === 0 && period === 'all' && type === 'all' && !favorite && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-ink/70 text-center">
          <MapPinOff className="size-8 text-faint" />
          <p className="font-semibold">No located events</p>
          <p className="max-w-xs text-sm text-dim">Events show up here when the car recorded a location with them.</p>
        </div>
      )}

      {drive != null && <DrivePane key={drive} id={drive} onClose={closeDrive} onHover={showCursor} />}

      {picked && (
        <div className="rise absolute inset-x-3 bottom-3 z-10 max-h-[55%] overflow-hidden rounded-2xl border border-line bg-panel/95 shadow-2xl backdrop-blur sm:inset-x-auto sm:top-20 sm:right-4 sm:bottom-auto sm:max-h-[calc(100%-7rem)] sm:w-80">
          <div className="flex items-center justify-between border-b border-line px-4 py-3">
            <p className="text-sm font-semibold">
              {picked.length === 1 ? (picked[0].city ?? 'Event') : `${picked.length} events here`}
            </p>
            <button onClick={() => setPicked(null)} aria-label="Close" className="text-dim hover:text-fg">
              <X className="size-4.5" />
            </button>
          </div>
          <ul className="max-h-[calc(55dvh-3.5rem)] divide-y divide-line overflow-y-auto sm:max-h-[calc(100dvh-12rem)]">
            {picked.map((p) => (
              <li key={p.id}>
                <Link to={`/events/${p.id}`} className="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-hover">
                  <div className="aspect-4/3 w-20 shrink-0 overflow-hidden rounded-lg bg-raised">
                    {p.hasThumb && <img src={thumbUrl(p.id)} alt="" loading="lazy" className="size-full object-cover" />}
                  </div>
                  <div className="min-w-0">
                    <p className="flex items-center gap-1.5 truncate text-sm font-medium">
                      <span className="size-2 shrink-0 rounded-full" style={{ background: typeColors()[p.type] }} />
                      {eventTitle(p)}
                      {p.favorite && <Star className="size-3 shrink-0 text-warn" fill="currentColor" />}
                    </p>
                    <p className="tabular mt-0.5 truncate text-[13px] text-dim">{formatDateTime(p.startTime)}</p>
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}

const plural = (n: number, word: string) => `${n.toLocaleString()} ${word}${n === 1 ? '' : 's'}`

function FilterSelect({ label, value, onChange, children }: { label: string; value: string; onChange: (value: string) => void; children: ReactNode }) {
  return (
    <label className="block">
      <span className="label mb-1.5 block">{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value)} className={inputClass}>
        {children}
      </select>
    </label>
  )
}
