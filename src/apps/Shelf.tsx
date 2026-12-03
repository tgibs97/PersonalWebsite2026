import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { Spinner } from '../os/Spinner'
import { useCurrentUser } from '../os/session'
import { useWindows } from '../os/windows'
import { Case, coverUrl, depthRatio, isCriterion, modelFor, type Fit, type Kind } from './shelf/cases'
import { arrivingLink, forgetArrivingLink, parseShelfLink } from './shelf/link'
import { fetchReviews, Review, Stars, type Reviews } from './shelf/review'
import { Spine, spineWidth } from './shelf/spines'
import '../styles/shelf.css'

/*
 * The Shelf: the video games and films Trent owns, standing on wooden shelves, each in a model of its own case
 * (see ./shelf/cases.tsx), seen either from the front or spine out (./shelf/spines.tsx). Anyone logged on can browse and search it. The Worker (worker/shelf.ts) sends the whole
 * list in one go, so searching and filtering happen here, instantly. Trent adds and edits items in the Shelf Manager.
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
  /** 'box': the picture is the case's whole front. 'poster': just artwork, so the case draws its own strip. */
  art: 'box' | 'poster'
  /** How the picture sits in the case, and where a filled one is held (percentages across and down). */
  fit: Fit
  posX: number
  posY: number
  zoom: number
  /** A box set: drawn as a thick box, with the titles inside it listed. */
  boxset: boolean
  contents: string[]
  sideColor: string
  /** When it was added, in ms. */
  added: number
  /** Trent's Letterboxd score, 0.5 to 5 (a box set's is the average of its rated titles), or null. */
  score: number | null
}

type Load = { state: 'loading' } | { state: 'error' } | { state: 'ready'; items: Item[] }
type Sort = 'title' | 'newest' | 'oldest' | 'added' | 'best' | 'worst'
/** Fronts of the cases, or spines as they stand on a real shelf. */
type View = 'covers' | 'spines'

/** Which view was last chosen, on this device only. */
const VIEW_KEY = 'tgos.shelf.view'
const savedView = (): View => {
  try {
    return localStorage.getItem(VIEW_KEY) === 'spines' ? 'spines' : 'covers'
  } catch {
    return 'covers'
  }
}

const GAP = 12
/** Spines stand almost touching. */
const SPINE_GAP = 2
/** The shelf's inner padding on each side, and the height of a case, which is smaller on a narrow window. */
const SIDE = 14
const caseHeight = (width: number) => (width > 0 && width < 480 ? 118 : 150)
/** Spines stand taller than fronts, so their lettering can be read. */
const spineShelf = (width: number) => (width > 0 && width < 480 ? 185 : 215)

/** "The Matrix" sorts under M. */
const sortKey = (title: string) => title.toLowerCase().replace(/^(the|a|an)\s+/, '')

const genresOf = (item: Item) => item.genre.split(',').map((g) => g.trim()).filter(Boolean)

const matches = (item: Item, words: string[]) => {
  const haystack = [
    item.title,
    item.platform,
    item.edition,
    item.genre,
    item.notes,
    item.year ?? '',
    item.kind === 'game' ? 'game video game' : 'film movie tv show series season',
    // A box set is found by anything inside it.
    ...item.contents,
    item.boxset ? 'box set collection' : '',
  ]
    .join(' ')
    .toLowerCase()
  return words.every((w) => haystack.includes(w))
}

/** "4.5 stars", or for a box set "average 3.8 stars". */
const scoreLabel = (item: Item) => (item.score === null ? '' : `${item.boxset ? 'average ' : ''}${Math.round(item.score * 10) / 10} stars`)

/** "box set of 5", or nothing for an ordinary item. */
const setLabel = (item: Item) => (!item.boxset ? '' : item.contents.length > 1 ? `box set of ${item.contents.length}` : 'box set')

const modelOf = (item: Item) => modelFor(item.platform, item.edition, item.boxset)

/** What a box set adds to its case or spine. */
const boxOf = (item: Item) => (item.boxset ? { count: item.contents.length, color: item.sideColor, title: item.title, criterion: isCriterion(item.edition) } : undefined)

/** How wide an item stands, for fitting a row: a box set has its side as well. */
const widthOf = (item: Item, height: number) => Math.round(height * modelOf(item).ratio) + (item.boxset ? Math.round(height * depthRatio(item.contents.length)) : 0)

/** An item in its case or box, the same on the shelf and in the close-up. */
function ItemCase({ item, height }: { item: Item; height?: number }) {
  return (
    <Case
      model={modelOf(item)}
      title={item.title}
      cover={item.cover ? coverUrl(item.cover) : null}
      band={item.art === 'poster'}
      fit={item.fit}
      pos={{ x: item.posX, y: item.posY }}
      zoom={item.zoom}
      box={boxOf(item)}
      year={item.year}
      height={height}
    />
  )
}

export function Shelf() {
  const [load, setLoad] = useState<Load>({ state: 'loading' })
  const [query, setQuery] = useState('')
  // A link such as /shelf#FilmsTV#Spines says how to start (see ./shelf/link.ts).
  const [kind, setKind] = useState<'all' | Kind>(() => arrivingLink().kind ?? 'all')
  const [platform, setPlatform] = useState('')
  const [genre, setGenre] = useState('')
  const [steel, setSteel] = useState(false)
  const [sort, setSort] = useState<Sort>('title')
  const [open, setOpen] = useState<Item | null>(null)
  // A view that came from a link is not saved: the visitor's own choice is only changed by their buttons.
  const [view, setView] = useState<View>(() => arrivingLink().view ?? savedView())
  // On a touch screen a spine is kept wide enough to tap.
  const [spineMin] = useState(() => (window.matchMedia('(pointer: coarse)').matches ? 30 : 0))
  const user = useCurrentUser()
  const { open: openWindow } = useWindows()

  const fetchItems = useCallback(async () => {
    setLoad({ state: 'loading' })
    try {
      const res = await fetch('/api/shelf', { credentials: 'same-origin' })
      const data = (await res.json()) as { ok?: boolean; items?: Item[] }
      setLoad(res.ok && data.ok && Array.isArray(data.items) ? { state: 'ready', items: data.items } : { state: 'error' })
    } catch {
      setLoad({ state: 'error' })
    }
  }, [])

  useEffect(() => {
    void fetchItems()
  }, [fetchItems])

  useEffect(() => {
    forgetArrivingLink()
    // Changing only the part after the # in the address bar doesn't reload the page, so it is listened for.
    const follow = () => {
      const link = parseShelfLink(window.location.hash)
      if (link.kind) setKind(link.kind)
      if (link.view) setView(link.view)
    }
    window.addEventListener('hashchange', follow)
    return () => window.removeEventListener('hashchange', follow)
  }, [])

  const items = load.state === 'ready' ? load.items : []

  // What can be picked in the drop-downs: only what the shelf (of the chosen kind) really has.
  const ofKind = useMemo(() => items.filter((i) => kind === 'all' || i.kind === kind), [items, kind])
  const platforms = useMemo(() => [...new Set(ofKind.map((i) => i.platform).filter(Boolean))].sort((a, b) => a.localeCompare(b)), [ofKind])
  const genres = useMemo(() => [...new Set(ofKind.flatMap(genresOf))].sort((a, b) => a.localeCompare(b)), [ofKind])
  // A choice that the kind just changed away from is ignored rather than leaving an empty shelf with no explanation.
  const platformNow = platforms.includes(platform) ? platform : ''
  const genreNow = genres.includes(genre) ? genre : ''

  // Sorting by score shows only what has one.
  const byScore = sort === 'best' || sort === 'worst'

  const shown = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean)
    const list = ofKind.filter(
      (i) =>
        (!platformNow || i.platform === platformNow) &&
        (!genreNow || genresOf(i).includes(genreNow)) &&
        (!steel || /steel/i.test(i.edition)) &&
        (!byScore || i.score !== null) &&
        matches(i, words),
    )
    const byTitle = (a: Item, b: Item) => sortKey(a.title).localeCompare(sortKey(b.title))
    if (byScore) {
      const way = sort === 'best' ? -1 : 1
      return list.sort((a, b) => way * ((a.score ?? 0) - (b.score ?? 0)) || byTitle(a, b))
    }
    return list.sort(
      sort === 'newest' ? (a, b) => (b.year ?? 0) - (a.year ?? 0) || byTitle(a, b) : sort === 'oldest' ? (a, b) => (a.year ?? 9999) - (b.year ?? 9999) || byTitle(a, b) : sort === 'added' ? (a, b) => b.added - a.added : byTitle,
    )
  }, [ofKind, query, platformNow, genreNow, steel, sort, byScore])

  const filtering = query.trim() !== '' || kind !== 'all' || platformNow !== '' || genreNow !== '' || steel

  // The shelves hold as many cases as fit across, so how wide the window is decides where each row ends.
  // (The cabinet goes away when nothing matches and comes back as a new element, so it is watched each time it appears.)
  const [cabinet, setCabinet] = useState<HTMLDivElement | null>(null)
  const [width, setWidth] = useState(0)
  useLayoutEffect(() => {
    if (!cabinet) return
    // A width of nothing (taken off the page, or hidden) says nothing about how many cases fit.
    const measure = (w: number) => w > 0 && setWidth(Math.floor(w))
    const observer = new ResizeObserver(([entry]) => measure(entry.contentRect.width))
    observer.observe(cabinet)
    measure(cabinet.clientWidth)
    return () => observer.disconnect()
  }, [cabinet])

  const spines = view === 'spines'
  const height = spines ? spineShelf(width) : caseHeight(width)
  // No spine is wider than the shelf (once its width is known).
  const spineMax = width > SIDE * 2 ? width - SIDE * 2 : undefined
  const chooseView = (next: View) => {
    setView(next)
    try {
      localStorage.setItem(VIEW_KEY, next)
    } catch {
      // Private windows may refuse; the choice just isn't remembered.
    }
  }
  const rows = useMemo(() => {
    const gap = spines ? SPINE_GAP : GAP
    const room = Math.max(width - SIDE * 2, 1)
    const packed: Item[][] = []
    let row: Item[] = []
    let used = 0
    for (const item of shown) {
      const w = spines ? spineWidth(modelOf(item), height, boxOf(item), spineMin, spineMax) : widthOf(item, height)
      if (row.length > 0 && used + gap + w > room) {
        packed.push(row)
        row = []
        used = 0
      }
      used += (row.length > 0 ? gap : 0) + w
      row.push(item)
    }
    if (row.length > 0) packed.push(row)
    return packed
  }, [shown, width, height, spines, spineMin, spineMax])

  return (
    <div className="sh">
      {load.state === 'loading' && <Spinner block label="Loading the shelf…" />}
      {load.state === 'error' && (
        <div className="sh-note">
          <p>The shelf can’t be reached right now.</p>
          <button className="xp-button sh-small" onClick={() => void fetchItems()}>
            Try again
          </button>
        </div>
      )}

      {load.state === 'ready' && (
        <>
          <div className="sh-bar">
            <input
              className="sh-search"
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search the shelf"
              aria-label="Search the shelf"
              autoComplete="off"
              spellCheck={false}
            />
            <div className="sh-kinds" role="group" aria-label="Show">
              {(['all', 'game', 'film'] as const).map((k) => (
                <button key={k} className="sh-kind" aria-pressed={kind === k} onClick={() => setKind(k)}>
                  {k === 'all' ? 'All' : k === 'game' ? 'Games' : 'Films & TV'}
                </button>
              ))}
            </div>
            <div className="sh-kinds sh-view" role="group" aria-label="View">
              {(['covers', 'spines'] as const).map((v) => (
                <button key={v} className="sh-kind" aria-pressed={view === v} onClick={() => chooseView(v)}>
                  {v === 'covers' ? 'Covers' : 'Spines'}
                </button>
              ))}
            </div>
          </div>
          <div className="sh-bar sh-filters">
            <label>
              <span className="sh-lbl">{kind === 'film' ? 'Format' : kind === 'game' ? 'Platform' : 'Platform or format'}</span>
              <select value={platformNow} onChange={(e) => setPlatform(e.target.value)} aria-label={kind === 'film' ? 'Format' : kind === 'game' ? 'Platform' : 'Platform or format'}>
                <option value="">{kind === 'film' ? 'Any format' : kind === 'game' ? 'Any platform' : 'Any platform or format'}</option>
                {platforms.map((p) => (
                  <option key={p}>{p}</option>
                ))}
              </select>
            </label>
            <label>
              <span className="sh-lbl">Genre</span>
              <select value={genreNow} onChange={(e) => setGenre(e.target.value)} aria-label="Genre">
                <option value="">Any genre</option>
                {genres.map((g) => (
                  <option key={g}>{g}</option>
                ))}
              </select>
            </label>
            <label className="sh-check">
              <input type="checkbox" className="xp-check" checked={steel} onChange={(e) => setSteel(e.target.checked)} />
              <span>Steelbooks only</span>
            </label>
            <label className="sh-sort">
              <span className="sh-lbl">Sort</span>
              <select value={sort} onChange={(e) => setSort(e.target.value as Sort)} aria-label="Sort">
                <option value="title">Title, A to Z</option>
                <option value="newest">Year, newest first</option>
                <option value="oldest">Year, oldest first</option>
                <option value="added">Recently added</option>
                <option value="best">Letterboxd, high to low</option>
                <option value="worst">Letterboxd, low to high</option>
              </select>
            </label>
          </div>

          <div className="sh-scroll">
            {items.length === 0 ? (
              <p className="sh-note">
                The shelf is empty for now.
                {user?.admin && (
                  <>
                    {' '}
                    <button className="xp-button sh-small" onClick={() => openWindow('shelf-manager')}>
                      Open the Shelf Manager
                    </button>
                  </>
                )}
              </p>
            ) : shown.length === 0 ? (
              <p className="sh-note">
                {byScore ? 'Nothing here with a Letterboxd score matches that. Try another sort, or clear a filter.' : 'Nothing on the shelf matches that. Try different words, or clear a filter.'}
              </p>
            ) : (
              <div className={`sh-cabinet${spines ? ' spines' : ''}`} ref={setCabinet} style={{ '--case-h': `${height}px` } as CSSProperties}>
                {rows.map((row, r) => (
                  <div className="sh-row" key={r}>
                    <div className="sh-books">
                      {row.map((item) => (
                        <button
                          key={item.id}
                          className="sh-item"
                          onClick={() => setOpen(item)}
                          title={[item.title, item.platform, setLabel(item), byScore ? scoreLabel(item) : ''].filter(Boolean).join(' · ')}
                          aria-label={[item.title, item.platform, item.edition && item.edition !== 'Standard' ? item.edition : '', setLabel(item), byScore ? scoreLabel(item) : ''].filter(Boolean).join(', ')}
                        >
                          {spines ? (
                            <Spine model={modelOf(item)} platform={item.platform} title={item.title} cover={item.cover ? coverUrl(item.cover) : null} shelf={height} box={boxOf(item)} min={spineMin} max={spineMax} />
                          ) : (
                            <ItemCase item={item} />
                          )}
                        </button>
                      ))}
                    </div>
                    <div className="sh-board" />
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="sh-status" role="status">
            <span>
              {filtering || byScore ? `${shown.length} of ${items.length} items` : items.length === 1 ? '1 item' : `${items.length} items`}
              {byScore && ' (only those with a Letterboxd score)'}
            </span>
            {user?.admin && (
              <button className="xp-button sh-small" onClick={() => openWindow('shelf-manager')}>
                Edit the shelf…
              </button>
            )}
          </div>
        </>
      )}

      {open && <Details item={open} onClose={() => setOpen(null)} />}
    </div>
  )
}

/** A closer look at one item: its case, larger, and everything known about it. */
function Details({ item, onClose }: { item: Item; onClose: () => void }) {
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => root.current?.focus(), [])
  // A thick box set is shown a little smaller if that is what it takes to fit across the card.
  const across = Math.min(window.innerWidth, 520) - 56
  const caseTall = item.boxset ? Math.min(230, Math.floor(across / (modelOf(item).ratio + depthRatio(item.contents.length)))) : 230

  // Trent's Letterboxd score and review (films only). In a box set, each title has its own; one at a time is opened.
  const isFilm = item.kind === 'film'
  const [reviews, setReviews] = useState<Reviews | 'loading' | 'error' | null>(isFilm ? 'loading' : null)
  const [picked, setPicked] = useState<number | null>(null)
  const load = useCallback(async () => {
    setReviews('loading')
    setReviews((await fetchReviews(item.id)) ?? 'error')
  }, [item.id])
  useEffect(() => {
    if (isFilm) void load()
  }, [isFilm, load])
  const got = typeof reviews === 'object' ? reviews : null
  const single = got && !item.boxset ? got : null
  const chosen = got && item.boxset && picked !== null ? got.contents[picked] : null
  const facts: [string, string][] = [
    ['Type', item.kind === 'game' ? 'Video game' : 'Film'],
    [item.kind === 'game' ? 'Platform' : 'Format', item.platform],
    ['Edition', item.edition],
    ['Box set', item.boxset ? (item.contents.length === 1 ? '1 title' : item.contents.length > 1 ? `${item.contents.length} titles` : 'Yes') : ''],
    ['Year', item.year === null ? '' : String(item.year)],
    ['Genre', item.genre],
  ]
  return (
    <div className="sh-backdrop" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        className="window active sh-props"
        ref={root}
        tabIndex={-1}
        role="dialog"
        aria-label={item.title}
        onKeyDown={(e) => {
          if (e.key === 'Escape') onClose()
        }}
      >
        <div className="titlebar">
          <span className="titlebar-text">{item.title}</span>
          <div className="titlebar-buttons">
            <button className="tb-btn tb-close" aria-label="Close" onClick={onClose} type="button">
              <svg width="21" height="21" viewBox="0 0 21 21" aria-hidden="true" stroke="#fff" strokeWidth="2.4" strokeLinecap="round">
                <path d="M6 6l9 9M15 6l-9 9" />
              </svg>
            </button>
          </div>
        </div>
        <div className="sh-props-body">
          <ItemCase item={item} height={caseTall} />
          <div className="sh-facts">
            <h2>{item.title}</h2>
            <dl>
              {facts
                .filter(([, value]) => value)
                .map(([label, value]) => (
                  <div key={label}>
                    <dt>{label}</dt>
                    <dd>{value}</dd>
                  </div>
                ))}
            </dl>
            {item.boxset && item.contents.length > 0 && (
              <div className="sh-set">
                <b>In this set</b>
                <ol>
                  {item.contents.map((name, i) => {
                    const mine = got?.contents[i]
                    return (
                      <li key={i}>
                        {mine ? (
                          <button type="button" className="sh-title" aria-expanded={picked === i} onClick={() => setPicked(picked === i ? null : i)}>
                            <span>{name}</span> <Stars rating={mine.rating} />
                          </button>
                        ) : (
                          name
                        )}
                      </li>
                    )
                  })}
                </ol>
              </div>
            )}
            {item.notes && <p className="sh-notes">{item.notes}</p>}
          </div>
          {reviews === 'loading' && (
            <div className="sh-review">
              <Spinner label="Looking for Trent’s review…" />
            </div>
          )}
          {reviews === 'error' && (
            <p className="sh-review">
              Trent’s review couldn’t be loaded.{' '}
              <button type="button" className="xp-button sh-small" onClick={() => void load()}>
                Try again
              </button>
            </p>
          )}
          {single && (single.film || single.link) && <Review film={single.film} link={single.link} />}
          {chosen && <Review key={picked} film={chosen} link={chosen.url} heading={`Trent on ${chosen.name}`} />}
          <div className="sh-actions">
            <button className="xp-button sh-small sh-close" onClick={onClose}>
              Close
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
