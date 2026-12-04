import { useEffect, useRef, useState } from 'react'
import { Spinner } from '../../os/Spinner'
import type { Kind } from '../shelf/cases'
import { BarcodeScanner } from './BarcodeScanner'

/*
 * The barcode box at the top of the Shelf Manager's editor. Scan the box with the camera (BarcodeScanner.tsx), or
 * type or paste the digits under the bars (a USB scanner types them too, and presses Enter), and it says what the
 * release is and whether it is already on the shelf. The Worker side is worker/barcode.ts.
 */

/** What the Worker read from the listing: a starting point for a new item. */
export interface ListingRead {
  kind: Kind | null
  platform: string
  edition: string
  boxset: boolean
  title: string
  also: string[]
  year: number | null
}

interface Answer {
  ok: boolean
  code?: string
  outcome?: 'found' | 'unknown' | 'fast' | 'spent' | 'error'
  /** The listing's whole title. */
  title?: string
  read?: ListingRead | null
  owned?: { id: string; title: string; platform: string; edition: string }[]
  /** Answered from what the site already knew, so no lookup was used. */
  remembered?: boolean
  /** Lookups left today for whoever asked, if the service said. */
  left?: number | null
  via?: 'home' | 'direct' | 'home-failed'
  homeStatus?: number
  error?: string
}

/** What this lookup cost, and which way it went (worker/shelf-sources.ts). */
function allowance({ remembered, left, via, homeStatus }: Answer): string {
  if (remembered) return 'Answered from memory, so no lookup was used.'
  const count = typeof left === 'number' ? `${left} ${left === 1 ? 'lookup' : 'lookups'} left today` : ''
  if (via === 'home') return count ? `${count}, through your home server.` : 'Asked through your home server.'
  if (via === 'home-failed') {
    // The number is what stood in the way: 403 or 302 is the Access token, 502 or 530 the tunnel or server.
    const why = homeStatus ? `error ${homeStatus}` : 'no reply'
    return `Your home server couldn’t be reached (${why}), so the shared route was used instead.${count ? ` ${count} there.` : ''}`
  }
  return count ? `${count} on the shared allowance.` : ''
}

async function ask(code: string): Promise<Answer> {
  try {
    const res = await fetch(`/api/shelf-admin/lookup/barcode?code=${encodeURIComponent(code)}`, { credentials: 'same-origin' })
    return (await res.json()) as Answer
  } catch {
    return { ok: false, error: 'The site couldn’t be reached.' }
  }
}

/** Why there is nothing to fill in. Whatever happened, the number is still saved with the item. */
const NOTHING: Record<string, string> = {
  unknown: 'The barcode service doesn’t know this one.',
  fast: 'The barcode service says that was too soon. Wait a few seconds and press Look up again.',
  spent: 'The barcode service has no lookups left for today.',
  error: 'The barcode service didn’t answer properly.',
}

export function BarcodeField({
  value,
  itemId,
  autoFocus,
  onChange,
  onFound,
  onMissed,
}: {
  value: string
  /** The item being edited, so it isn't reported as another that has this barcode. */
  itemId: string | null
  autoFocus: boolean
  onChange: (code: string) => void
  /** For a new item: fill it in from what was found. `warned`: something up here needs reading first. */
  onFound?: (read: ListingRead, warned: boolean) => void
  /** A lookup ended with nothing to fill in from. */
  onMissed?: () => void
}) {
  const [answer, setAnswer] = useState<Answer | 'looking' | null>(null)
  const [scanning, setScanning] = useState(false)
  /** Why the camera stopped without reading anything. */
  const [problem, setProblem] = useState('')
  // Browsers offer the camera only to secure (https) pages.
  const hasCamera = !!navigator.mediaDevices?.getUserMedia
  // On a touch screen, putting the cursor in the box would raise the keyboard over the Scan button.
  const [touch] = useState(() => window.matchMedia('(pointer: coarse)').matches)
  /** Goes up whenever an answer on its way is no longer wanted. */
  const asked = useRef(0)
  useEffect(
    () => () => {
      asked.current += 1
    },
    [],
  )

  /** `scanned` is a number just read by the camera, which `value` doesn't hold yet. */
  async function lookUp(scanned?: string) {
    const typed = (scanned ?? value).trim()
    if (!typed || (answer === 'looking' && !scanned)) return
    setScanning(false)
    setProblem('')
    const mine = ++asked.current
    setAnswer('looking')
    const got = await ask(typed)
    if (asked.current !== mine) return
    setAnswer(got)
    // Spaces and dashes as printed are tidied away.
    if (got.ok && got.code) onChange(got.code)
    if (got.ok && got.read) onFound?.(got.read, !got.read.platform || !!got.owned?.some((o) => o.id !== itemId))
    else if (got.ok) onMissed?.()
  }

  const done = answer === 'looking' ? null : answer
  const others = done?.owned?.filter((o) => o.id !== itemId) ?? []
  const read = done?.read

  return (
    <div className="sm-section">
      <div className="sm-barcode">
        <label className="sm-field">
          <span>Barcode</span>
          <input
            type="text"
            inputMode="numeric"
            value={value}
            maxLength={20}
            autoFocus={autoFocus && !(touch && hasCamera)}
            autoComplete="off"
            spellCheck={false}
            placeholder="Digits under the bars"
            onChange={(e) => {
              asked.current += 1
              setAnswer(null)
              setScanning(false)
              setProblem('')
              onChange(e.target.value)
            }}
            onKeyDown={(e) => {
              if (e.key !== 'Enter') return
              e.preventDefault()
              void lookUp()
            }}
          />
        </label>
        <button type="button" className="xp-button sm-small" onClick={() => void lookUp()} disabled={!value.trim() || answer === 'looking'}>
          Look up
        </button>
        {hasCamera && (
          <button
            type="button"
            className="xp-button sm-small"
            onClick={() => {
              asked.current += 1
              setAnswer(null)
              setProblem('')
              setScanning((on) => !on)
            }}
          >
            {scanning ? 'Cancel' : 'Scan'}
          </button>
        )}
      </div>
      {scanning && (
        <BarcodeScanner
          onRead={(code) => {
            onChange(code)
            void lookUp(code)
          }}
          onClose={(why) => {
            setScanning(false)
            setProblem(why ?? '')
          }}
        />
      )}
      {problem && <p className="sm-error">{problem}</p>}
      {answer === 'looking' && <Spinner label="Looking up the barcode…" />}
      {done && !done.ok && <p className="sm-error">{done.error ?? 'That didn’t work.'}</p>}
      {others.length > 0 && (
        <p className="sm-owned" role="alert">
          Already on your shelf: {others.map((o) => `${o.title} (${[o.platform, o.edition].filter(Boolean).join(', ')})`).join('; ')}
        </p>
      )}
      {done?.ok && done.outcome === 'found' && (
        <p className="sm-listing">
          Listed as: <i>{done.title}</i>
          {onFound && read && (
            <>
              <br />
              Filled in below from that. Check it, then pick the match.
              {read.platform === '' && <b> The listing doesn’t say which {read.kind === 'game' ? 'platform' : 'format'}.</b>}
              {read.boxset && <b> It looks like a box set: check what’s inside.</b>}
            </>
          )}
        </p>
      )}
      {done?.ok && done.outcome && done.outcome !== 'found' && (
        <p className="sm-listing">
          {NOTHING[done.outcome]} {onFound ? 'Type the title as usual; the barcode is still saved with the item.' : ''}
        </p>
      )}
      {done?.ok && allowance(done) && <p className="sm-listing">{allowance(done)}</p>}
    </div>
  )
}
