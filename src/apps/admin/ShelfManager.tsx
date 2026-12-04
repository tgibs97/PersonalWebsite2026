import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { shrinkPicture } from '../../os/shrinkPicture'
import { Spinner } from '../../os/Spinner'
import { Case, coverUrl, editionsFor, isCriterion, modelFor, platformsFor, sideColorFor, type Fit, type Kind } from '../shelf/cases'
import { fetchReviews, Stars, type Reviews } from '../shelf/review'
import { BarcodeField, type ListingRead } from './BarcodeField'
import { LetterboxdPanel } from './LetterboxdPanel'
import css from '../../styles/shelf-manager.css?inline'

/*
 * Shelf Manager (Trent only): add, change and remove the games and films on the Shelf. Box art can be looked up
 * (films from TMDB, games from IGDB) or Trent's own picture uploaded; either way the Worker keeps its own copy.
 * A new item can start from the barcode on its box (BarcodeField.tsx).
 * The Worker side is worker/shelf.ts (/api/shelf-admin).
 */

interface Item {
  id: string
  kind: Kind
  title: string
  platform: string
  edition: string
  year: number | null
  genre: string
  notes: string
  cover: string | null
  art: Art
  fit: Fit
  posX: number
  posY: number
  zoom: number
  boxset: boolean
  contents: string[]
  sideColor: string
  letterboxdUrl: string
  barcode: string
}

/** What is inside one TMDB collection, for filling in a box set. */
interface CollectionDetail {
  title: string
  year: number | null
  genre: string
  contents: string[]
}

const MAX_CONTENTS = 50
const titlesIn = (text: string) => text.split('\n').map((t) => t.trim()).filter(Boolean)

/** Whether the picture is the case's whole front (strip and all) or just artwork. */
type Art = 'box' | 'poster'

/** One search result from TMDB or IGDB. */
interface Candidate {
  source: 'tmdb' | 'igdb'
  id: string
  title: string
  year: number | null
  genre: string
  note: string
  cover: string | null
  thumb: string | null
}

/** A picture waiting to be saved with the item: one from TMDB/IGDB (named, fetched by the Worker) or one of Trent's own files. */
type Pending = { source: 'tmdb' | 'igdb'; ref: string; preview: string } | { file: Blob; preview: string }

type Called = { ok: boolean; status: number; data: Record<string, unknown> }

const COVER_EDGE = 1000

async function call(method: string, path: string, body?: unknown): Promise<Called> {
  try {
    const headers: Record<string, string> = {}
    let payload: BodyInit | undefined
    if (body instanceof Blob) {
      headers['Content-Type'] = body.type
      payload = body
    } else if (body !== undefined) {
      headers['Content-Type'] = 'application/json'
      payload = JSON.stringify(body)
    }
    const res = await fetch(`/api/shelf-admin${path}`, { method, headers, body: payload, credentials: 'same-origin' })
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>
    return { ok: res.ok, status: res.status, data }
  } catch {
    return { ok: false, status: 0, data: {} }
  }
}

const errorOf = (r: Called, fallback: string) => (typeof r.data.error === 'string' ? r.data.error : fallback)

/** An item's id, 'new' for a new one, 'letterboxd' for the Letterboxd page, or nothing. */
type Selection = string | 'new' | 'letterboxd' | null

/** What a new item starts with: the same kind, platform and edition as the one before, so a run of similar items is quick to enter. */
interface Preset {
  kind: Kind
  platform: string
  edition: string
}

export function ShelfManager() {
  const [state, setState] = useState<{ phase: 'loading' } | { phase: 'error' } | { phase: 'ready'; items: Item[] }>({ phase: 'loading' })
  const [selected, setSelected] = useState<Selection>(null)
  const [pending, setPending] = useState<Selection | undefined>(undefined)
  const [filter, setFilter] = useState('')
  const [preset, setPreset] = useState<Preset>({ kind: 'game', platform: 'PS5', edition: 'Standard' })
  const dirty = useRef(false)

  const reload = useCallback(async () => {
    const r = await call('GET', '/items')
    if (r.ok && Array.isArray(r.data.items)) setState({ phase: 'ready', items: r.data.items as Item[] })
    else setState((s) => (s.phase === 'ready' ? s : { phase: 'error' }))
  }, [])

  useEffect(() => {
    void reload()
  }, [reload])

  const items = state.phase === 'ready' ? state.items : []
  const words = filter.toLowerCase().split(/\s+/).filter(Boolean)
  const shown = useMemo(
    () => items.filter((i) => words.every((w) => `${i.title} ${i.platform} ${i.edition} ${i.genre} ${i.kind} ${i.barcode}`.toLowerCase().includes(w))),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [items, filter],
  )
  const current = selected && selected !== 'new' ? items.find((i) => i.id === selected) ?? null : null
  // If the selected item vanished (deleted elsewhere), fall back to nothing.
  const effective: Selection = selected === 'new' || selected === 'letterboxd' ? selected : current ? current.id : null

  function choose(next: Selection) {
    if (next === effective && next !== 'new') return
    if (dirty.current) setPending(next)
    else setSelected(next)
  }

  return (
    <div className="sm">
      <style>{css}</style>
      {state.phase === 'loading' && <Spinner block label="Loading…" />}
      {state.phase === 'error' && (
        <div className="sm-note">
          <p>The shelf can’t be reached right now.</p>
          <button className="xp-button sm-small" onClick={() => void reload()}>
            Try again
          </button>
        </div>
      )}
      {state.phase === 'ready' && (
        <>
          {pending !== undefined && (
            <p className="sm-banner">
              <span>You have changes that aren’t saved.</span>
              <button
                className="xp-button sm-small"
                onClick={() => {
                  dirty.current = false
                  setSelected(pending)
                  setPending(undefined)
                }}
              >
                Discard and switch
              </button>
              <button className="xp-button sm-small" onClick={() => setPending(undefined)}>
                Keep editing
              </button>
            </p>
          )}
          <div className="sm-main">
            <div className="sm-side">
              <div className="sm-side-bar">
                <button className="xp-button sm-small" onClick={() => choose('new')}>
                  + Add an item
                </button>
                <input type="search" className="sm-filter" value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filter the list" aria-label="Filter the list" />
              </div>
              <div className="sm-list" role="list">
                {items.length === 0 && <p className="sm-note">Nothing on the shelf yet. Press “Add an item”.</p>}
                {items.length > 0 && shown.length === 0 && <p className="sm-note">No matches.</p>}
                {shown.map((item) => (
                  <button key={item.id} role="listitem" className={`sm-row${effective === item.id ? ' selected' : ''}`} onClick={() => choose(item.id)}>
                    <b>{item.title}</b>
                    <small>
                      {[item.kind === 'game' ? 'Game' : 'Film', item.platform, item.edition && item.edition !== 'Standard' ? item.edition : '', item.year ?? ''].filter(Boolean).join(' · ')}
                      {item.cover ? '' : ' · no picture'}
                    </small>
                  </button>
                ))}
              </div>
              <div className="sm-count">
                <span>{filter.trim() ? `${shown.length} of ${items.length}` : items.length === 1 ? '1 item' : `${items.length} items`}</span>
                <button type="button" className="sm-link" onClick={() => choose('letterboxd')}>
                  Letterboxd reviews…
                </button>
              </div>
            </div>

            {effective === null ? (
              <div className="sm-editor">
                <p className="sm-note">Pick an item to change it, or add a new one.</p>
              </div>
            ) : effective === 'letterboxd' ? (
              <LetterboxdPanel />
            ) : (
              <Editor
                key={effective === 'new' ? `new-${preset.kind}-${preset.platform}-${preset.edition}-${items.length}` : effective}
                item={current}
                preset={preset}
                onDirtyChange={(isDirty) => {
                  dirty.current = isDirty
                }}
                onSaved={async (id, again, used) => {
                  dirty.current = false
                  if (used) setPreset(used)
                  await reload()
                  setSelected(again ? 'new' : id)
                }}
                onDeleted={async () => {
                  dirty.current = false
                  await reload()
                  setSelected(null)
                }}
              />
            )}
          </div>
        </>
      )}
    </div>
  )
}

interface Draft {
  kind: Kind
  title: string
  platform: string
  edition: string
  year: string
  genre: string
  notes: string
  art: Art
  /** How the picture fills the case, and where a filled one is held. */
  fit: Fit
  posX: number
  posY: number
  zoom: number
  boxset: boolean
  /** One title per line, as typed. */
  contents: string
  /** '' = the usual colour for the format. */
  sideColor: string
  /** The film on Letterboxd, or '' to match by title and year. */
  letterboxdUrl: string
  barcode: string
}

const draftOf = (item: Item | null, preset: Preset): Draft =>
  item
    ? { kind: item.kind, title: item.title, platform: item.platform, edition: item.edition || 'Standard', year: item.year === null ? '' : String(item.year), genre: item.genre, notes: item.notes, art: item.art, fit: item.fit, posX: item.posX, posY: item.posY, zoom: item.zoom, boxset: item.boxset, contents: item.contents.join('\n'), sideColor: item.sideColor, letterboxdUrl: item.letterboxdUrl, barcode: item.barcode }
    : { kind: preset.kind, title: '', platform: preset.platform, edition: preset.edition, year: '', genre: '', notes: '', art: 'box', fit: 'cover', posX: 50, posY: 0, zoom: 100, boxset: false, contents: '', sideColor: '', letterboxdUrl: '', barcode: '' }

function Editor({
  item,
  preset,
  onDirtyChange,
  onSaved,
  onDeleted,
}: {
  item: Item | null
  preset: Preset
  onDirtyChange: (dirty: boolean) => void
  onSaved: (id: string, addAnother: boolean, used?: Preset) => Promise<void>
  onDeleted: () => Promise<void>
}) {
  const [draft, setDraft] = useState<Draft>(() => draftOf(item, preset))
  const [cover, setCover] = useState<Pending | null>(null)
  const [dropCover, setDropCover] = useState(false)
  const [finding, setFinding] = useState(false)
  /** The title search a barcode asked for. A new number starts the search afresh. */
  const [scanned, setScanned] = useState({ n: 0, also: [] as string[], reveal: false })
  /** The details showing came from a barcode (and the title hasn't since been retyped). */
  const fromScan = useRef(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [askDelete, setAskDelete] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)

  const dirty = JSON.stringify(draft) !== JSON.stringify(draftOf(item, preset)) || cover !== null || dropCover || (!item && draft.title.trim() !== '')
  const report = useRef(onDirtyChange)
  report.current = onDirtyChange
  useEffect(() => {
    report.current(dirty)
  }, [dirty])
  useEffect(() => () => report.current(false), [])

  // A picture picked from the computer shows from an object address, which has to be let go of afterwards.
  useEffect(() => {
    const preview = cover?.preview
    return () => {
      if (preview?.startsWith('blob:')) URL.revokeObjectURL(preview)
    }
  }, [cover])

  const set = (patch: Partial<Draft>) => {
    setDraft((d) => ({ ...d, ...patch }))
    setMessage('')
  }

  /** Changing between game and film swaps the list of platforms or formats, so a choice that no longer fits is cleared. */
  function setKind(kind: Kind) {
    if (kind === draft.kind) return
    set({
      kind,
      platform: platformsFor(kind).includes(draft.platform) ? draft.platform : platformsFor(kind)[0],
      // An edition only the other kind has goes back to Standard.
      edition: kind === 'game' && isCriterion(draft.edition) ? 'Standard' : draft.edition,
    })
    setCover(null)
  }

  const shownCover = cover ? cover.preview : item?.cover && !dropCover ? coverUrl(item.cover) : null
  const model = modelFor(draft.platform, draft.edition, draft.boxset)
  const titles = titlesIn(draft.contents)

  async function save(addAnother: boolean) {
    const title = draft.title.trim()
    const year = draft.year.trim()
    if (!title) return setMessage('Give it a title.')
    if (year !== '' && !/^\d{4}$/.test(year)) return setMessage('The year is four digits, like 1999.')
    if (draft.boxset && titles.length > MAX_CONTENTS) return setMessage(`A set can list up to ${MAX_CONTENTS} titles.`)
    setBusy(true)
    setMessage('')
    const body = {
      kind: draft.kind,
      title,
      platform: draft.platform,
      edition: draft.edition === 'Standard' ? '' : draft.edition,
      year: year === '' ? null : Number(year),
      genre: draft.genre.trim(),
      notes: draft.notes.trim(),
      art: draft.art,
      fit: draft.fit,
      posX: draft.posX,
      posY: draft.posY,
      zoom: draft.zoom,
      boxset: draft.boxset,
      contents: titles.slice(0, MAX_CONTENTS),
      sideColor: draft.sideColor,
      // A box set's titles are matched one by one, and games aren't on Letterboxd.
      letterboxdUrl: draft.kind === 'film' && !draft.boxset ? draft.letterboxdUrl.trim() : '',
      barcode: draft.barcode.trim(),
      ...(cover && 'source' in cover ? { cover: { source: cover.source, ref: cover.ref } } : dropCover ? { cover: null } : {}),
    }
    const r = item ? await call('PUT', `/items/${item.id}`, body) : await call('POST', '/items', body)
    if (!r.ok) {
      setBusy(false)
      return setMessage(errorOf(r, 'That did not save. Try again.'))
    }
    const id = item ? item.id : String(r.data.id)
    // The site tidies a link and a barcode: show them as they were kept, so they don’t look unsaved.
    const { letterboxdUrl, barcode } = r.data
    if (typeof letterboxdUrl === 'string' && typeof barcode === 'string') setDraft((d) => ({ ...d, letterboxdUrl, barcode }))
    // The person's own picture goes up once the item exists.
    if (cover && 'file' in cover) {
      const up = await call('POST', `/items/${id}/cover`, cover.file)
      if (!up.ok) {
        setBusy(false)
        await onSaved(id, false)
        return
      }
    }
    setBusy(false)
    await onSaved(id, addAnother, { kind: draft.kind, platform: draft.platform, edition: draft.edition })
  }

  async function chooseFile(files: FileList | null) {
    const file = files?.[0]
    if (fileInput.current) fileInput.current.value = ''
    if (!file) return
    setBusy(true)
    setMessage('Getting the picture ready…')
    try {
      const blob = await shrinkPicture(file, COVER_EDGE)
      setCover({ file: blob, preview: URL.createObjectURL(blob) })
      // A picture of his own is usually a photo or scan of the whole box front, and starts out filling the case.
      setDraft((d) => ({ ...d, art: 'box', fit: 'cover', posX: 50, posY: 0, zoom: 100 }))
      setDropCover(false)
      setMessage('')
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'That file could not be used.')
    }
    setBusy(false)
  }

  async function remove() {
    if (!item) return
    setBusy(true)
    const r = await call('DELETE', `/items/${item.id}`)
    setBusy(false)
    if (!r.ok) return setMessage('That did not delete. Try again.')
    await onDeleted()
  }

  /** A result was chosen (it names the item: its title, year and genre are used) or one of its other pictures was (only the picture changes). */
  function picked(c: Candidate, pickedCover: { ref: string; thumb: string } | null, fill: boolean, set?: CollectionDetail) {
    if (fill) setDraft((d) => ({ ...d, title: c.title, year: c.year === null ? d.year : String(c.year), genre: c.genre || d.genre }))
    // A collection makes it a box set, with the films in it.
    if (set) {
      setDraft((d) => ({ ...d, boxset: true, title: set.title || c.title, year: set.year === null ? d.year : String(set.year), genre: set.genre || d.genre, contents: set.contents.join('\n') }))
    }
    if (pickedCover) {
      setCover({ source: c.source, ref: pickedCover.ref, preview: pickedCover.thumb })
      // TMDB's pictures are posters (no strip); IGDB's are box fronts. The tick box below can correct either.
      setDraft((d) => ({ ...d, art: c.source === 'tmdb' ? 'poster' : 'box', fit: 'cover', posX: 50, posY: 0, zoom: 100 }))
      setDropCover(false)
    }
    setMessage('')
  }

  /** A new item filled in from its barcode, with the title searched for straight away. */
  function fromBarcode(read: ListingRead, warned: boolean) {
    setDraft((d) => {
      const kind = read.kind ?? d.kind
      const platforms = platformsFor(kind)
      const platform = platforms.includes(read.platform) ? read.platform : platforms.includes(d.platform) ? d.platform : platforms[0]
      const edition = read.edition || 'Standard'
      // Whatever was filled in for an earlier number goes with it.
      return { ...d, kind, platform, edition, boxset: read.boxset, contents: '', title: read.title, year: read.year ? String(read.year) : '', genre: '', letterboxdUrl: '' }
    })
    fromScan.current = true
    setCover(null)
    setScanned((s) => ({ n: s.n + 1, also: read.also, reveal: !warned }))
    setFinding(true)
    setMessage('')
  }

  /** Nothing known about the new number: an earlier box's details mustn't be left under it. */
  function clearScanned() {
    if (!fromScan.current) return
    fromScan.current = false
    setDraft((d) => ({ ...draftOf(null, preset), barcode: d.barcode }))
    setCover(null)
    setFinding(false)
  }

  return (
    <div className="sm-editor">
      <BarcodeField
        value={draft.barcode}
        itemId={item?.id ?? null}
        autoFocus={!item}
        onChange={(barcode) => set({ barcode })}
        onFound={item ? undefined : fromBarcode}
        onMissed={item ? undefined : clearScanned}
      />

      <div className="sm-kinds" role="group" aria-label="Type">
        <button className="sm-kind" aria-pressed={draft.kind === 'game'} onClick={() => setKind('game')} type="button">
          Video game
        </button>
        <button className="sm-kind" aria-pressed={draft.kind === 'film'} onClick={() => setKind('film')} type="button">
          Film / TV
        </button>
      </div>

      <label className="sm-field">
        <span>Title</span>
        <input
          type="text"
          value={draft.title}
          maxLength={150}
          onChange={(e) => {
            fromScan.current = false
            set({ title: e.target.value })
          }}
        />
      </label>

      <div className="sm-two">
        <label className="sm-field">
          <span>{draft.kind === 'game' ? 'Platform' : 'Format'}</span>
          <select value={draft.platform} onChange={(e) => set({ platform: e.target.value })}>
            {!platformsFor(draft.kind).includes(draft.platform) && <option value={draft.platform}>{draft.platform || 'Choose…'}</option>}
            {platformsFor(draft.kind).map((p) => (
              <option key={p}>{p}</option>
            ))}
          </select>
        </label>
        <label className="sm-field">
          <span>Edition</span>
          <select value={draft.edition || 'Standard'} onChange={(e) => set({ edition: e.target.value })}>
            {draft.edition && !editionsFor(draft.kind).includes(draft.edition) && <option>{draft.edition}</option>}
            {editionsFor(draft.kind).map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
        </label>
      </div>

      <label className="sm-boxset">
        <input type="checkbox" className="xp-check" checked={draft.boxset} onChange={(e) => set({ boxset: e.target.checked })} />
        <span>This is a box set or collection (drawn as a thick box)</span>
      </label>
      {draft.boxset && (
        <>
          <label className="sm-field">
            <span>What’s inside, one title per line{titles.length > 0 ? ` (${titles.length})` : ''}</span>
            <textarea value={draft.contents} onChange={(e) => set({ contents: e.target.value })} placeholder={'Spider-Man\nSpider-Man 2\nSpider-Man 3'} />
          </label>
          <div className="sm-side-color">
            <span>Side colour</span>
            <input type="color" value={sideColorFor(model, draft.sideColor)} onChange={(e) => set({ sideColor: e.target.value })} aria-label="Colour of the box’s side" />
            {draft.sideColor && (
              <button type="button" className="xp-button sm-small" onClick={() => set({ sideColor: '' })}>
                Use the usual one
              </button>
            )}
          </div>
        </>
      )}

      <div className="sm-two">
        <label className="sm-field">
          <span>Year</span>
          <input type="text" inputMode="numeric" value={draft.year} maxLength={4} onChange={(e) => set({ year: e.target.value.replace(/\D/g, '') })} placeholder="1999" />
        </label>
        <label className="sm-field">
          <span>Genre</span>
          <input type="text" value={draft.genre} maxLength={80} onChange={(e) => set({ genre: e.target.value })} placeholder="Action, Science Fiction" />
        </label>
      </div>

      {draft.kind === 'film' &&
        (draft.boxset ? (
          <p className="sm-lb-hint">
            Each title in the set shows your own Letterboxd score on its card, matched by name. If two films share a name, add the year in brackets,
            like Dune (2021).
          </p>
        ) : (
          <div className="sm-section">
            <label className="sm-field">
              <span>Letterboxd link</span>
              <input
                type="text"
                inputMode="url"
                value={draft.letterboxdUrl}
                maxLength={200}
                onChange={(e) => set({ letterboxdUrl: e.target.value })}
                placeholder="https://letterboxd.com/tgibs97/film/godzilla-minus-one/"
                spellCheck={false}
              />
            </label>
            <LetterboxdMatch item={item} dirty={dirty} />
          </div>
        ))}

      <label className="sm-field">
        <span>Notes</span>
        <textarea value={draft.notes} maxLength={1000} onChange={(e) => set({ notes: e.target.value })} placeholder="Anything worth remembering" />
      </label>

      <div className="sm-section">
        <span>Cover</span>
        <div className="sm-cover">
          <Case
            model={model}
            title={draft.title || 'Untitled'}
            cover={shownCover}
            band={draft.art === 'poster'}
            fit={draft.fit}
            pos={{ x: draft.posX, y: draft.posY }}
            zoom={draft.zoom}
            box={draft.boxset ? { count: titles.length, color: draft.sideColor, title: draft.title || 'Untitled', criterion: isCriterion(draft.edition) } : undefined}
            year={Number(draft.year) || null}
            onPosition={(x, y) => set({ posX: x, posY: y })}
            height={170}
          />
          <div className="sm-cover-side">
            <button className="xp-button sm-small" type="button" onClick={() => setFinding((f) => !f)} disabled={busy}>
              {finding ? 'Hide box art search' : 'Find box art…'}
            </button>
            <label className={`xp-button sm-small sm-upload${busy ? ' off' : ''}`}>
              Use my own picture…
              <input ref={fileInput} type="file" accept="image/*" disabled={busy} onChange={(e) => void chooseFile(e.target.files)} />
            </label>
            {(cover || (item?.cover && !dropCover)) && (
              <button
                className="xp-button sm-small"
                type="button"
                disabled={busy}
                onClick={() => {
                  if (cover) setCover(null)
                  else setDropCover(true)
                }}
              >
                {cover ? 'Undo the new picture' : 'Remove the picture'}
              </button>
            )}
            {shownCover && (
              <>
                <div className="sm-fit" role="group" aria-label="How the picture fits the case">
                  <button type="button" className={`xp-button sm-small${draft.fit === 'cover' ? ' selected' : ''}`} aria-pressed={draft.fit === 'cover'} onClick={() => set({ fit: 'cover' })}>
                    Crop to fill the case
                  </button>
                  <button type="button" className={`xp-button sm-small${draft.fit === 'stretch' ? ' selected' : ''}`} aria-pressed={draft.fit === 'stretch'} onClick={() => set({ fit: 'stretch' })}>
                    Squeeze or stretch to fit
                  </button>
                </div>
                <label className="sm-zoom">
                  <span>Zoom</span>
                  <input type="range" min={100} max={300} step={5} value={draft.zoom} onChange={(e) => set({ zoom: Number(e.target.value) })} aria-label="Zoom into the picture" />
                  <span className="sm-zoom-value">{draft.zoom}%</span>
                </label>
                {(draft.fit === 'cover' || draft.zoom > 100) && (
                  <small>
                    Drag the picture to move it.{' '}
                    {(draft.posX !== 50 || draft.posY !== 0 || draft.zoom !== 100) && (
                      <button type="button" className="sm-link" onClick={() => set({ posX: 50, posY: 0, zoom: 100 })}>
                        Put it back
                      </button>
                    )}
                  </small>
                )}
              </>
            )}
            {shownCover && (
              <label className="sm-check">
                <input type="checkbox" className="xp-check" checked={draft.art === 'box'} onChange={(e) => set({ art: e.target.checked ? 'box' : 'poster' })} />
                <span>{isCriterion(draft.edition) ? 'The picture already has the Criterion logo and side tab' : 'The picture already shows the case’s top strip (the platform logo)'}</span>
              </label>
            )}
            <small>{cover ? 'The new picture is saved with the item.' : 'The case changes with the platform or format and the edition.'}</small>
          </div>
        </div>
        {finding && <Finder key={scanned.n} kind={draft.kind} initial={draft.title.slice(0, 80)} also={scanned.also} reveal={scanned.reveal} boxset={draft.boxset} onPick={picked} />}
      </div>

      {busy ? <Spinner label={message || 'Working…'} /> : message && <p className="sm-error">{message}</p>}

      <div className="sm-actions">
        <button className="xp-button sm-small" onClick={() => void save(false)} disabled={busy || (!!item && !dirty)}>
          {item ? 'Save changes' : 'Add to the shelf'}
        </button>
        {!item && (
          <button className="xp-button sm-small" onClick={() => void save(true)} disabled={busy}>
            Add and start the next
          </button>
        )}
        <span className="sm-spacer" />
        {item &&
          (askDelete ? (
            <span className="sm-confirm">
              <span>Remove it from the shelf?</span>
              <button className="xp-button sm-small" onClick={() => void remove()} disabled={busy}>
                Remove
              </button>
              <button className="xp-button sm-small" onClick={() => setAskDelete(false)}>
                Cancel
              </button>
            </span>
          ) : (
            <button className="xp-button sm-small" onClick={() => setAskDelete(true)} disabled={busy}>
              Delete…
            </button>
          ))}
      </div>
    </div>
  )
}

/** Says which of Trent's Letterboxd entries a saved film is showing, so a wrong or missing match can be seen. */
function LetterboxdMatch({ item, dirty }: { item: Item | null; dirty: boolean }) {
  const [found, setFound] = useState<Reviews | 'loading' | 'error'>('loading')
  // Asked again whenever something the match goes by has been saved.
  const asked = item ? `${item.id}|${item.title}|${item.year}|${item.letterboxdUrl}` : ''
  const id = item?.id
  useEffect(() => {
    if (!id) return
    let stale = false
    setFound('loading')
    void fetchReviews(id).then((r) => !stale && setFound(r ?? 'error'))
    return () => {
      stale = true
    }
  }, [id, asked])

  const note = (text: ReactNode) => <small className="sm-lb-match">{text}</small>
  if (!item || item.kind !== 'film' || item.boxset) return note('Leave the link empty to match by title and year. You’ll see the match here once it’s saved.')
  if (dirty) return note('Save to check the match.')
  if (found === 'loading') return <Spinner label="Looking for your entry…" />
  if (found === 'error') return note('The match couldn’t be checked just now.')
  const film = found.film
  if (!film) return note('No Letterboxd entry of yours was found for this film.')
  return note(
    <>
      Found {film.name}
      {film.year ? ` (${film.year})` : ''} <Stars rating={film.rating} /> {film.review ? 'with your review.' : 'score only.'}
    </>,
  )
}

/** Searches TMDB (films) or IGDB (games) for box art; picking a result also fills in the title, year and genre. */
function Finder({
  kind,
  initial,
  also,
  reveal,
  boxset,
  onPick,
}: {
  kind: Kind
  initial: string
  /** Shorter titles to try if the first search finds nothing. */
  also: string[]
  /** Scroll down to the matches, which are otherwise out of sight, once the first search is done. */
  reveal: boolean
  boxset: boolean
  onPick: (c: Candidate, cover: { ref: string; thumb: string } | null, fill: boolean, set?: CollectionDetail) => void
}) {
  const [query, setQuery] = useState(initial)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [results, setResults] = useState<Candidate[] | null>(null)
  const [chosen, setChosen] = useState<Candidate | null>(null)
  const [posters, setPosters] = useState<{ ref: string; thumb: string }[] | null>(null)
  const [pickedRef, setPickedRef] = useState<string | null>(null)

  async function search(instead: string[] = []) {
    const q = query.trim()
    if (!q) return
    setBusy(true)
    setError('')
    setChosen(null)
    setPosters(null)
    const ask = (words: string) => call('GET', `/lookup?kind=${kind}&q=${encodeURIComponent(words)}${boxset ? '&set=1' : ''}`)
    let r = await ask(q)
    for (const shorter of instead) {
      if (!r.ok || (r.data.results as Candidate[]).length > 0) break
      setQuery(shorter)
      r = await ask(shorter)
    }
    setBusy(false)
    if (!r.ok) return setError(errorOf(r, 'The search did not work. Try again.'))
    setResults(r.data.results as Candidate[])
  }

  const box = useRef<HTMLDivElement>(null)
  const toReveal = useRef(reveal)
  useEffect(() => {
    if (!toReveal.current || !results) return
    toReveal.current = false
    const editor = box.current?.closest('.sm-editor')
    if (!box.current || !editor) return
    // Only the editor is scrolled, and no further than brings the matches into view.
    const below = box.current.getBoundingClientRect().bottom - editor.getBoundingClientRect().bottom
    const spare = box.current.getBoundingClientRect().top - editor.getBoundingClientRect().top
    if (below > 0) editor.scrollTop += Math.min(below + 8, spare)
  }, [results])

  // Searches once as it opens, if there is a title to look for.
  const first = useRef(true)
  useEffect(() => {
    if (first.current && initial.trim()) void search(also)
    first.current = false
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function choose(c: Candidate) {
    setChosen(c)
    setPickedRef(c.cover)
    onPick(c, c.cover && c.thumb ? { ref: c.cover, thumb: c.thumb } : null, true)
    setPosters(null)
    setError('')
    // A collection also says which films are in it.
    if (c.id.startsWith('col:')) {
      setBusy(true)
      const r = await call('GET', `/lookup/collection?id=${c.id}`)
      setBusy(false)
      if (r.ok) onPick(c, null, false, r.data.collection as CollectionDetail)
      else setError(errorOf(r, 'The films in that collection could not be fetched.'))
    }
    if (c.source === 'tmdb') {
      const r = await call('GET', `/lookup/posters?id=${c.id}`)
      if (r.ok) setPosters(r.data.posters as { ref: string; thumb: string }[])
    }
  }

  return (
    <div className="sm-finder" ref={box}>
      <form
        className="sm-finder-bar"
        onSubmit={(e) => {
          e.preventDefault()
          void search()
        }}
      >
        <input type="text" value={query} maxLength={80} onChange={(e) => setQuery(e.target.value)} placeholder={kind === 'film' ? 'Film or show title (for a season, add “Season 1”)' : 'Game title'} aria-label="Title to look for" />
        <button className="xp-button sm-small" type="submit" disabled={busy || !query.trim()}>
          Search
        </button>
      </form>
      {busy && <Spinner label="Searching…" />}
      {error && <p className="sm-error">{error}</p>}
      {results && results.length === 0 && !busy && <p className="sm-note">Nothing found for that. Try fewer words, or use your own picture.</p>}
      {results && results.length > 0 && (
        <ul className="sm-results">
          {results.map((c) => (
            <li key={`${c.source}-${c.id}`}>
              <button className={`sm-result${chosen?.id === c.id ? ' selected' : ''}`} onClick={() => void choose(c)} type="button">
                {c.thumb ? <img src={c.thumb} alt="" loading="lazy" /> : <span className="sm-nothumb">no picture</span>}
                <span>
                  <b>{c.title}</b>
                  <small>{[c.year, c.genre, c.note].filter(Boolean).join(' · ')}</small>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {chosen && posters && posters.length > 1 && (
        <div className="sm-posters">
          <p>Other pictures for “{chosen.title}”. Pick the one that looks most like your case:</p>
          <div>
            {posters.map((p) => (
              <button
                key={p.ref}
                className={`sm-poster${pickedRef === p.ref ? ' selected' : ''}`}
                type="button"
                onClick={() => {
                  setPickedRef(p.ref)
                  onPick(chosen, p, false)
                }}
                aria-label="Use this picture"
              >
                <img src={p.thumb} alt="" loading="lazy" />
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
