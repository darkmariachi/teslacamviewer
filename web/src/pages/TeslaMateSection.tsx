import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Check } from 'lucide-react'
import { api, type TeslaMateCar, type TeslaMateInput, type TeslaMateStatus } from '../api'
import { Button, Card, Field, Spinner, inputClass } from '../components/ui'

const queryKey = ['teslamate']

/**
 * Admin → Settings: the connection to a TeslaMate database. It has its own buttons rather than the page's Save,
 * because it only sticks once the database has answered.
 */
export default function TeslaMateSection() {
  const saved = useQuery({ queryKey, queryFn: api.teslaMate })
  return (
    <Card className="p-5">
      <h2 className="text-[15px] font-semibold">TeslaMate</h2>
      <p className="mt-1 text-sm text-dim">
        If you already run TeslaMate, the Car and Drives pages can read from its database instead of car-logger. The app only reads from it. See{' '}
        <Link to="/help#teslamate" className="text-fg underline">
          Help
        </Link>
        .
      </p>
      <div className="mt-4">{saved.isPending ? <Spinner /> : saved.data ? <Connection key={String(saved.data.enabled)} saved={saved.data} /> : <p className="text-sm text-accent-hover">Couldn't load the connection.</p>}</div>
    </Card>
  )
}

function Connection({ saved }: { saved: TeslaMateStatus }) {
  const queryClient = useQueryClient()
  const [draft, setDraft] = useState<TeslaMateInput>({ host: saved.host, port: saved.port, database: saved.database, user: saved.user, password: '', carId: saved.carId })
  const [cars, setCars] = useState<TeslaMateCar[] | null>(null)
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState<'test' | 'save' | 'off' | null>(null)
  const [error, setError] = useState<string | null>(null)

  function set(change: Partial<TeslaMateInput>) {
    setDraft((d) => ({ ...d, ...change }))
    // A different database has different cars; the test has to be run again.
    if (!('carId' in change)) setCars(null)
    setError(null)
  }

  async function run(kind: 'test' | 'save' | 'off', work: () => Promise<void>) {
    setBusy(kind)
    setError(null)
    try {
      await work()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong')
    } finally {
      setBusy(null)
    }
  }

  async function refresh() {
    await Promise.all([queryClient.invalidateQueries({ queryKey }), queryClient.invalidateQueries({ queryKey: ['car'] })])
  }

  const test = () =>
    run('test', async () => {
      const found = (await api.teslaMateTest(draft)).cars
      setCars(found)
      if (!found.some((c) => c.id === draft.carId)) setDraft((d) => ({ ...d, carId: found[0].id }))
    })

  const save = () =>
    run('save', async () => {
      await api.teslaMateSave(draft)
      await refresh()
      setCars(null)
      setEditing(false)
    })

  const turnOff = () =>
    run('off', async () => {
      await api.teslaMateOff()
      await refresh()
    })

  if (saved.enabled && !editing) {
    return (
      <div className="flex flex-wrap items-center gap-3">
        <p className="flex w-full min-w-0 items-center gap-2 text-sm sm:w-auto sm:flex-1">
          <Check className="size-4 shrink-0 text-ok" />
          <span className="truncate">
            Reading from {saved.host}:{saved.port}
          </span>
        </p>
        <Button size="sm" onClick={() => setEditing(true)}>
          Change
        </Button>
        <Button size="sm" variant="ghost" busy={busy === 'off'} onClick={turnOff}>
          Stop using TeslaMate
        </Button>
        {error && <p className="w-full text-sm text-accent-hover">{error}</p>}
      </div>
    )
  }

  const samePlace = draft.host.trim() === saved.host && draft.port === saved.port && draft.user.trim() === saved.user
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault()
        if (cars) save()
        else test()
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Database address">
          <input value={draft.host} onChange={(e) => set({ host: e.target.value })} placeholder="192.168.1.20" className={inputClass} autoComplete="off" spellCheck={false} />
        </Field>
        <Field label="Port">
          <input type="number" min={1} max={65535} value={draft.port || ''} onChange={(e) => set({ port: Number(e.target.value) })} className={inputClass} />
        </Field>
        <Field label="Database name">
          <input value={draft.database} onChange={(e) => set({ database: e.target.value })} className={inputClass} autoComplete="off" spellCheck={false} />
        </Field>
        <Field label="User">
          <input value={draft.user} onChange={(e) => set({ user: e.target.value })} className={inputClass} autoComplete="off" spellCheck={false} />
        </Field>
        <Field label="Password" hint={saved.hasPassword && samePlace ? 'Leave empty to keep the current one.' : undefined}>
          <input type="password" value={draft.password} onChange={(e) => set({ password: e.target.value })} className={inputClass} autoComplete="new-password" />
        </Field>
        {cars && cars.length > 1 && (
          <Field label="Car">
            <select value={draft.carId ?? ''} onChange={(e) => set({ carId: Number(e.target.value) })} className={inputClass}>
              {cars.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </Field>
        )}
      </div>
      {cars && (
        <p className="flex items-center gap-2 text-sm text-ok">
          <Check className="size-4 shrink-0" />
          {cars.length === 1 ? `Connected. Found ${cars[0].name}.` : `Connected. Found ${cars.length} cars; pick the one whose clips are here.`}
        </p>
      )}
      {error && <p className="text-sm text-accent-hover">{error}</p>}
      <div className="flex flex-wrap gap-2">
        {cars ? (
          <Button type="submit" variant="primary" busy={busy === 'save'}>
            Use TeslaMate
          </Button>
        ) : (
          <Button type="submit" busy={busy === 'test'} disabled={!draft.host.trim()}>
            Test connection
          </Button>
        )}
        {saved.enabled && (
          <Button
            variant="ghost"
            type="button"
            onClick={() => {
              setEditing(false)
              setCars(null)
              setError(null)
            }}
          >
            Cancel
          </Button>
        )}
      </div>
    </form>
  )
}
