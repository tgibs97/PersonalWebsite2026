import { cleanText } from './wishlist-validate'

/*
 * The pure parts of Trent's Letterboxd scores and reviews: reading the diary feed, checking what the Shelf Manager
 * uploads, and finding which film an item on the shelf is. No Cloudflare imports, so they can be tested alone.
 */

export interface LbFilm {
  source: 'export' | 'feed'
  name: string
  year: number | null
  /** 0.5 to 5 in halves, or null if never rated. */
  rating: number | null
  review: string
  spoilers: boolean
  /** The review or film page on Letterboxd, or ''. */
  url: string
  /** When it was watched, YYYY-MM-DD, or ''. */
  watched: string
}

/** What is shown for one film, put together from the export and the feed. */
export type Match = Omit<LbFilm, 'source'>

export const LB_LIMITS = {
  name: 300,
  review: 20_000,
  /** Films in one upload request, and in all. */
  batch: 200,
  films: 20_000,
  jsonBytes: 1_000_000,
  feedBytes: 2_000_000,
  url: 200,
} as const

/** A film's name folded for matching: no accents, case or punctuation, and "&" read as "and". */
export const foldName = (name: string) =>
  name
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/['’‘]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()

export const filmId = (name: string, year: number | null) => `${foldName(name)}|${year ?? ''}`

/**
 * A Letterboxd link to a film or a review of one (or a boxd.it short link), tidied. '' for none, null for anything else:
 * this is shown as a link on the site, so nothing but those two sites may get through.
 */
export function cleanLetterboxdUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null
  let text = value.trim()
  if (!text) return ''
  if (text.length > LB_LIMITS.url) return null
  if (/^(www\.)?(letterboxd\.com|boxd\.it)\//i.test(text)) text = `https://${text}`
  let url: URL
  try {
    url = new URL(text)
  } catch {
    return null
  }
  if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.username || url.password || url.port) return null
  const host = url.hostname.replace(/^www\./, '')
  if (host === 'boxd.it') return /^\/[A-Za-z0-9]{2,12}\/?$/.test(url.pathname) ? `https://boxd.it${url.pathname.replace(/\/$/, '')}` : null
  if (host !== 'letterboxd.com') return null
  const path = url.pathname.replace(/\/?$/, '/')
  return /^\/([A-Za-z0-9_]{1,40}\/)?film\/[a-z0-9-]{1,150}\/(\d{1,3}\/)?$/.test(path) ? `https://letterboxd.com${path}` : null
}

const slugOfUrl = (url: string) => /\/film\/([a-z0-9-]+)\//.exec(url)?.[1] ?? ''

// ---------- Matching a shelf item to a film ----------

/** An edition note on a shelf title ("… - Extended Edition"), which the film's name on Letterboxd doesn't have. */
const EDITION = /\s*[-–—:(]\s*(?:[\p{L}'’]+\s+){0,3}(?:edition|cut|version)\)?\s*$/iu

export interface Wanted {
  title: string
  year: number | null
  /** A link that says exactly which film. */
  url?: string
  /** With no year of its own (a title inside a box set), the year to lean towards if two films share the name. */
  near?: number | null
}

/** A line of a box set's list, which may say its year to tell two films apart: "Dune (2021)". */
export function parseSetLine(line: string): { title: string; year: number | null } {
  const dated = /^(.*\S)\s*\(((?:18|19|20)\d\d)\)$/.exec(line.trim())
  return dated ? { title: dated[1], year: Number(dated[2]) } : { title: line.trim(), year: null }
}

/** One film from what the export and the feed each say: the later viewing leads (the feed on a tie), the other fills gaps. */
function combine(entries: LbFilm[]): Match {
  const order = [...entries].sort((a, b) => b.watched.localeCompare(a.watched) || (a.source === 'feed' ? -1 : 1))
  const [lead] = order
  const written = order.find((f) => f.review) ?? lead
  return {
    name: lead.name,
    year: lead.year,
    rating: order.find((f) => f.rating !== null)?.rating ?? null,
    review: written.review,
    spoilers: entries.some((f) => f.spoilers),
    url: written.url || order.find((f) => f.url)?.url || '',
    watched: lead.watched,
  }
}

/** The entries arranged for looking up, so that matching a whole shelf folds each name only once. */
export interface FilmIndex {
  byName: Map<string, LbFilm[]>
  /** By the address of an entry, and by the addresses its name would make. */
  bySlug: Map<string, LbFilm[]>
  byId: Map<string, LbFilm[]>
}

export function indexFilms(films: LbFilm[]): FilmIndex {
  const index: FilmIndex = { byName: new Map(), bySlug: new Map(), byId: new Map() }
  const add = (map: Map<string, LbFilm[]>, key: string, film: LbFilm) => {
    if (!key) return
    const list = map.get(key)
    if (!list) map.set(key, [film])
    else if (!list.includes(film)) list.push(film)
  }
  for (const film of films) {
    const name = foldName(film.name)
    // As Letterboxd writes it in an address: "Alien: Romulus" is "alien-romulus", sometimes with the year after.
    const slug = name.replace(/ /g, '-')
    add(index.byName, name, film)
    add(index.byId, `${name}|${film.year ?? ''}`, film)
    add(index.bySlug, slugOfUrl(film.url), film)
    add(index.bySlug, slug, film)
    if (slug && film.year !== null) add(index.bySlug, `${slug}-${film.year}`, film)
  }
  return index
}

export function findFilm(index: FilmIndex, wanted: Wanted): Match | null {
  const slug = wanted.url ? slugOfUrl(wanted.url) : ''
  // The link, if there is one: the same address, or the name that address is made from.
  let found = (slug && index.bySlug.get(slug)) || []
  if (found.length === 0) {
    for (const title of [wanted.title, wanted.title.replace(EDITION, '')]) {
      const name = foldName(title)
      if (!name) continue
      // A year either side is allowed: sources disagree about films released around the new year.
      found = (index.byName.get(name) ?? []).filter((f) => wanted.year === null || f.year === null || Math.abs(f.year - wanted.year) <= 1)
      if (found.length > 0) break
    }
  }
  if (found.length === 0) return null
  const aim = wanted.year ?? wanted.near ?? null
  const off = (f: LbFilm) => (aim === null || f.year === null ? 0 : Math.abs(f.year - aim))
  const [best] = [...found].sort((a, b) => off(a) - off(b) || (b.year ?? 0) - (a.year ?? 0))
  return combine(index.byId.get(filmId(best.name, best.year)) ?? [best])
}

/**
 * The score a shelf item sorts by: the film's own, or for a box set the average of the titles in it that have one.
 * Null for a game, or when there is no score at all.
 */
export function scoreOf(index: FilmIndex, item: { kind: string; title: string; year: number | null; boxset: boolean; contents: string[]; letterboxdUrl: string }): number | null {
  if (item.kind !== 'film') return null
  if (!item.boxset) return findFilm(index, { title: item.title, year: item.year, url: item.letterboxdUrl })?.rating ?? null
  const scores = item.contents.map((line) => findFilm(index, { ...parseSetLine(line), near: item.year })?.rating ?? null).filter((n): n is number => n !== null)
  return scores.length ? Math.round((scores.reduce((a, b) => a + b, 0) / scores.length) * 100) / 100 : null
}

// ---------- The diary feed ----------

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }
const decode = (text: string) =>
  text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, code: string) => {
    if (code[0] !== '#') return ENTITIES[code.toLowerCase()] ?? all
    const point = code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : Number(code.slice(1))
    return point <= 0x10ffff ? String.fromCodePoint(point) : all
  })

const tag = (item: string, name: string) => {
  const from = item.indexOf(`<${name}>`)
  const to = item.indexOf(`</${name}>`)
  return from < 0 || to < 0 ? '' : item.slice(from + name.length + 2, to)
}

const ratingOf = (n: number) => (n >= 0.5 && n <= 5 && Number.isInteger(n * 2) ? n : null)
const dateOf = (text: string) => (/^\d{4}-\d{2}-\d{2}$/.test(text) ? text : '')

/** The words of a review from an entry's HTML, as plain text with its paragraphs. Never shown as HTML. */
function reviewText(html: string): string {
  const stripped = html
    .replace(/<p>\s*<img[^>]*>\s*<\/p>/gi, '')
    .replace(/<p>\s*<em>\s*This review may contain spoilers\.?\s*<\/em>\s*<\/p>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|blockquote)>/gi, '\n\n')
    .replace(/<[^>]*>/g, '')
  const text = decode(stripped)
    .split('\n')
    .map((line) => line.trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  // An entry with nothing written says only when it was watched.
  return /^Watched on \w+ \w+ \d{1,2}, \d{4}\.$/.test(text) ? '' : text.slice(0, LB_LIMITS.review)
}

/** The films in the diary feed (lists, which it also carries, are skipped). One entry per film, the latest viewing. */
export function parseFeed(xml: string): LbFilm[] {
  const films = new Map<string, LbFilm>()
  for (const chunk of xml.split('<item>').slice(1)) {
    const item = chunk.split('</item>')[0]
    const name = decode(tag(item, 'letterboxd:filmTitle')).trim().slice(0, LB_LIMITS.name)
    if (!name) continue
    const year = Number(tag(item, 'letterboxd:filmYear')) || null
    const description = tag(item, 'description')
      .replace(/^\s*<!\[CDATA\[/, '')
      .replace(/\]\]>\s*$/, '')
    const entry: LbFilm = {
      source: 'feed',
      name,
      year,
      rating: ratingOf(Number(tag(item, 'letterboxd:memberRating'))),
      review: reviewText(description),
      spoilers: /\(contains spoilers\)/i.test(tag(item, 'title')) || /may contain spoilers/i.test(description),
      url: cleanLetterboxdUrl(decode(tag(item, 'link'))) || '',
      watched: dateOf(tag(item, 'letterboxd:watchedDate')),
    }
    const id = filmId(name, year)
    const had = films.get(id)
    if (!had) films.set(id, entry)
    else {
      const [newer, older] = entry.watched > had.watched ? [entry, had] : [had, entry]
      // A rewatch logged without words keeps what was written before.
      films.set(id, newer.review ? newer : { ...newer, review: older.review, spoilers: older.spoilers, url: older.review ? older.url : newer.url })
    }
  }
  return [...films.values()]
}

// ---------- The export, as the Shelf Manager sends it ----------

export type ParsedImport = { ok: true; replace: boolean; films: LbFilm[] } | { ok: false; error: string }

export function parseImport(body: unknown): ParsedImport {
  const fail = (error: string): ParsedImport => ({ ok: false, error })
  if (!body || typeof body !== 'object' || Array.isArray(body)) return fail('Send an object.')
  const b = body as Record<string, unknown>
  if (typeof b.replace !== 'boolean') return fail('Say whether this replaces what is there.')
  if (!Array.isArray(b.films) || b.films.length > LB_LIMITS.batch) return fail(`Send up to ${LB_LIMITS.batch} films at a time.`)

  const films: LbFilm[] = []
  for (const raw of b.films) {
    if (!raw || typeof raw !== 'object') return fail('Each film is an object.')
    const f = raw as Record<string, unknown>
    const name = cleanText(f.name, LB_LIMITS.name)
    if (!name) return fail('Each film needs a name.')
    const year = f.year ?? null
    if (year !== null && (typeof year !== 'number' || !Number.isInteger(year) || year < 1870 || year > 2100)) return fail(`The year of “${name}” isn’t one.`)
    const rating = f.rating ?? null
    if (rating !== null && (typeof rating !== 'number' || ratingOf(rating) === null)) return fail(`The score of “${name}” isn’t half a star to five.`)
    const review = cleanText(f.review ?? '', LB_LIMITS.review, { multiline: true })
    if (review === null) return fail(`The review of “${name}” is too long.`)
    const watched = typeof f.watched === 'string' ? dateOf(f.watched) : ''
    films.push({ source: 'export', name, year, rating, review, spoilers: false, url: cleanLetterboxdUrl(f.url ?? '') || '', watched })
  }
  return { ok: true, replace: b.replace, films }
}
