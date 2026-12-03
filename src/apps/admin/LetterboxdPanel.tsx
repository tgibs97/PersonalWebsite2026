import { useCallback, useEffect, useRef, useState } from 'react'
import { Spinner } from '../../os/Spinner'
import { parcels, readExport } from './letterboxdExport'

/*
 * The Shelf Manager's page for Letterboxd: upload the account export, or read the diary feed now. The scores and
 * reviews then show on films' cards by themselves (matched by title and year, or by the link on an item).
 */

interface Status {
  films: number
  reviews: number
  checkedAt: number
  feedOk: boolean
  importedAt: number
}

async function api(method: string, path: string, body?: unknown): Promise<(Status & { ok: boolean; read?: boolean; error?: string }) | null> {
  try {
    const res = await fetch(`/api/shelf-admin/letterboxd${path}`, {
      method,
      credentials: 'same-origin',
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    return (await res.json()) as Status & { ok: boolean; read?: boolean; error?: string }
  } catch {
    return null
  }
}

const when = (ms: number) => new Date(ms).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })

export function LetterboxdPanel() {
  const [status, setStatus] = useState<Status | 'loading' | 'error'>('loading')
  const [working, setWorking] = useState('')
  const [message, setMessage] = useState('')
  const [failed, setFailed] = useState(false)
  const input = useRef<HTMLInputElement>(null)

  const load = useCallback(async () => {
    const r = await api('GET', '')
    setStatus(r?.ok ? r : 'error')
  }, [])
  useEffect(() => {
    void load()
  }, [load])

  const say = (text: string, bad = false) => {
    setMessage(text)
    setFailed(bad)
  }

  async function checkFeed() {
    const r = await api('POST', '/feed')
    if (r?.ok) setStatus(r)
    return r?.ok && r.read
  }

  async function upload(list: FileList | null) {
    const files = [...(list ?? [])]
    if (input.current) input.current.value = ''
    if (files.length === 0) return
    say('')
    setWorking('Reading the export…')
    try {
      const found = await readExport(files)
      const batches = parcels(found.films)
      for (let i = 0; i < batches.length; i++) {
        setWorking(`Sending your films… (${i + 1} of ${batches.length})`)
        const r = await api('POST', '/import', { replace: found.complete && i === 0, films: batches[i] })
        if (!r?.ok) throw new Error(r?.error ?? 'The upload stopped part way. Choose the file again.')
      }
      // The feed may hold something newer than the export.
      setWorking('Checking your diary for anything newer…')
      await checkFeed()
      await load()
      say(`Done: ${found.films.length} films read from the export.`)
    } catch (err) {
      await load()
      say(err instanceof Error ? err.message : 'That file couldn’t be used.', true)
    }
    setWorking('')
  }

  async function readNow() {
    say('')
    setWorking('Reading your diary feed…')
    const worked = await checkFeed()
    setWorking('')
    say(worked ? 'Your diary feed was read.' : 'Letterboxd didn’t let the feed be read just now. The export upload still works.', !worked)
  }

  return (
    <div className="sm-editor sm-lb">
      <h3>Letterboxd scores and reviews</h3>
      {status === 'loading' && <Spinner label="Loading…" />}
      {status === 'error' && (
        <p className="sm-error">
          This couldn’t be loaded.{' '}
          <button type="button" className="xp-button sm-small" onClick={() => void load()}>
            Try again
          </button>
        </p>
      )}
      {typeof status === 'object' && (
        <>
          <p>
            <b>{status.films}</b> films held, <b>{status.reviews}</b> with a written review.
          </p>
          <ul>
            <li>Export last uploaded: {status.importedAt ? when(status.importedAt) : 'never'}</li>
            <li>
              Diary feed last read: {status.checkedAt ? when(status.checkedAt) : 'never'}
              {status.checkedAt > 0 && !status.feedOk ? ' (it couldn’t be read)' : ''}
            </li>
          </ul>
        </>
      )}

      <p>
        <b>Everything you’ve logged:</b> on letterboxd.com open Settings, then Data, then Export your data, and choose the .zip it downloads. Only the
        reviews and ratings in it are read.
      </p>
      <div className="sm-lb-actions">
        <label className={`xp-button sm-small sm-upload${working ? ' off' : ''}`}>
          Upload my export…
          <input ref={input} type="file" accept=".zip,.csv" multiple disabled={!!working} onChange={(e) => void upload(e.target.files)} />
        </label>
        <button type="button" className="xp-button sm-small" onClick={() => void readNow()} disabled={!!working}>
          Read my diary feed now
        </button>
      </div>
      <p>
        <small>New reviews come in from your diary feed by themselves, a few hours at most after you post them. The feed only holds your latest entries.</small>
      </p>
      {working ? <Spinner label={working} /> : message && <p className={failed ? 'sm-error' : 'sm-done'}>{message}</p>}
    </div>
  )
}
