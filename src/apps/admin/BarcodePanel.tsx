import { useEffect, useRef, useState } from 'react'
import { Spinner } from '../../os/Spinner'

/*
 * The first step towards scanning barcodes: type or paste numbers and see what the lookup service says they are.
 * Nothing is added to the shelf. Lookups are spaced out, because the free service only allows 6 a minute.
 */

/** From one lookup to the next, and how long to hold off after being told it was too soon. */
const GAP_MS = 11_000
const BACK_OFF_MS = 60_000
const MAX_CODES = 50

interface Answer {
  ok: boolean
  outcome?: 'found' | 'unknown' | 'fast' | 'spent' | 'error'
  title?: string
  brand?: string
  status?: number
  left?: number | null
  error?: string
}

interface Line {
  code: string
  answer: Answer
  /** It was turned away the first time and had to be asked again. */
  again: boolean
}

async function ask(code: string): Promise<Answer> {
  try {
    const res = await fetch(`/api/shelf-admin/lookup/barcode?code=${encodeURIComponent(code)}`, { credentials: 'same-origin' })
    return (await res.json()) as Answer
  } catch {
    return { ok: false, error: 'The site couldn’t be reached.' }
  }
}

function describe(a: Answer): string {
  if (!a.ok) return a.error ?? 'That didn’t work.'
  if (a.outcome === 'found') return `${a.title}${a.brand ? ` (${a.brand})` : ''}`
  if (a.outcome === 'unknown') return 'Not recognised.'
  if (a.outcome === 'fast') return 'Turned away: asked too soon. The allowance may be shared with others.'
  if (a.outcome === 'spent') return 'Turned away: today’s allowance is used up.'
  return `The barcode service didn’t answer properly${a.status ? ` (${a.status})` : ''}.`
}

function summary(lines: Line[]): string {
  const count = (test: (l: Line) => boolean) => lines.filter(test).length
  const left = [...lines].reverse().find((l) => typeof l.answer.left === 'number')?.answer.left
  return [
    `${count((l) => l.answer.outcome === 'found')} recognised`,
    `${count((l) => l.answer.outcome === 'unknown')} not recognised`,
    `${count((l) => l.answer.outcome === 'fast' || l.answer.outcome === 'spent')} turned away`,
    `${count((l) => !l.answer.ok || l.answer.outcome === 'error')} failed`,
    `${count((l) => l.again)} asked twice`,
    typeof left === 'number' ? `${left} lookups left today` : '',
  ]
    .filter(Boolean)
    .join(' · ')
}

export function BarcodePanel() {
  const [text, setText] = useState('')
  const [lines, setLines] = useState<Line[]>([])
  const [working, setWorking] = useState('')
  const [message, setMessage] = useState('')
  /** Goes up to call off whatever is running: Stop was pressed, or the page was left. */
  const run = useRef(0)
  const nextAt = useRef(0)
  useEffect(
    () => () => {
      run.current += 1
    },
    [],
  )

  async function lookUp() {
    const codes = [...new Set(text.split(/[\n,;]+/).map((c) => c.replace(/[\s-]/g, '')).filter(Boolean))]
    if (codes.length === 0) return setMessage('Type a barcode number first.')
    if (codes.length > MAX_CODES) return setMessage(`${MAX_CODES} numbers at a time, at most.`)
    const mine = ++run.current
    setMessage('')
    setLines([])
    for (const [i, code] of codes.entries()) {
      const place = codes.length > 1 ? ` ${i + 1} of ${codes.length}` : ''
      let answer: Answer
      let tries = 0
      do {
        const wait = nextAt.current - Date.now()
        if (wait > 0) {
          setWorking(`Waiting before looking up${place || ' again'}…`)
          await new Promise((resolve) => window.setTimeout(resolve, wait))
        }
        if (run.current !== mine) return
        setWorking(`Looking up${place}…`)
        answer = await ask(code)
        if (run.current !== mine) return
        tries += 1
        // A number the site itself refuses never reaches the barcode service, so it needs no wait.
        if (answer.ok) nextAt.current = Date.now() + (answer.outcome === 'fast' ? BACK_OFF_MS : GAP_MS)
      } while (answer.outcome === 'fast' && tries < 2)
      const line = { code, answer, again: tries > 1 }
      setLines((all) => [...all, line])
      // With the day's allowance gone there is no point asking for the rest.
      if (answer.outcome === 'spent') break
    }
    setWorking('')
  }

  return (
    <div className="sm-editor sm-lb">
      <h3>Barcode lookup (a first try)</h3>
      <p>Type or paste the numbers under the bars, one to a line. This only shows what they are: nothing is added to the shelf.</p>
      <textarea
        className="sm-codes-in"
        value={text}
        onChange={(e) => setText(e.target.value)}
        aria-label="Barcode numbers"
        autoComplete="off"
        spellCheck={false}
        disabled={!!working}
      />
      <div className="sm-lb-actions">
        <button type="button" className="xp-button sm-small" onClick={() => void lookUp()} disabled={!!working}>
          Look up
        </button>
        {working && (
          <button
            type="button"
            className="xp-button sm-small"
            onClick={() => {
              run.current += 1
              setWorking('')
            }}
          >
            Stop
          </button>
        )}
      </div>
      <p>
        <small>About 11 seconds apart, so a long list takes a few minutes. Keep this page open until it finishes.</small>
      </p>
      {message && <p className="sm-error">{message}</p>}
      {lines.length > 0 && (
        <>
          <ul className="sm-codes">
            {lines.map(({ code, answer }) => (
              <li key={code}>
                <code>{code}</code>
                <span className={answer.outcome === 'found' ? undefined : 'sm-error'}>{describe(answer)}</span>
              </li>
            ))}
          </ul>
          <p role="status">
            <b>{summary(lines)}</b>
          </p>
        </>
      )}
      {working && <Spinner label={working} />}
    </div>
  )
}
