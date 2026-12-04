import { cleanLetterboxdUrl } from './letterboxd-match'
import { cleanText } from './wishlist-validate'

/*
 * What the Shelf accepts. Kept apart from shelf.ts (no Cloudflare imports) so it can be tested alone.
 * Everything is checked here whatever the page already checked: anyone can send the API whatever they like.
 */

export const LIMITS = {
  items: 3000,
  title: 150,
  platform: 30,
  edition: 30,
  genre: 80,
  notes: 1000,
  query: 80,
  coverBytes: 4 * 1024 * 1024,
  jsonBytes: 16 * 1024,
  /** How many titles a box set can list, and how far a picture can be zoomed (percent). */
  contents: 50,
  zoom: { min: 100, max: 300 },
  year: { min: 1888, max: 2100 },
} as const

export type Kind = 'game' | 'film'
export const isKind = (value: unknown): value is Kind => value === 'game' || value === 'film'

/** Where a cover picture can be fetched from. The page sends one of these, never a web address. */
export type CoverSource = 'tmdb' | 'igdb'

/** A picture on TMDB (a path like "/abc123.jpg") or IGDB (an image id like "co1abc"). Strict, so nothing else can be asked for. */
const REF: Record<CoverSource, RegExp> = {
  tmdb: /^\/[A-Za-z0-9]{8,64}\.(jpg|png)$/,
  igdb: /^[a-z0-9]{6,40}$/,
}

export const isCoverRef = (source: unknown, ref: unknown): source is CoverSource =>
  (source === 'tmdb' || source === 'igdb') && typeof ref === 'string' && REF[source].test(ref)

/** Whether a cover picture already shows the case's top strip (the platform logo): the whole front of a box, or just artwork. */
export type Art = 'box' | 'poster'
export const isArt = (value: unknown): value is Art => value === 'box' || value === 'poster'

/** How a cover sits in its case: 'cover' fills it, cropping what overhangs; 'stretch' squeezes or stretches the whole picture to fit. */
export type Fit = 'cover' | 'stretch'
export const isFit = (value: unknown): value is Fit => value === 'cover' || value === 'stretch'

export interface ShelfInput {
  kind: Kind
  title: string
  platform: string
  edition: string
  year: number | null
  genre: string
  notes: string
  /** undefined = leave the cover as it is, null = remove it, an object = fetch that picture. */
  cover: { source: CoverSource; ref: string } | null | undefined
  /** undefined = work it out from where the picture came from (a film poster is "poster", anything else "box"), or keep it. */
  art: Art | undefined
  /** undefined = keep it as it was (or the default, for a new picture). */
  fit: Fit | undefined
  /** Where a cropped picture is held, as a percentage across and down (0 = left / top edge). undefined = keep (or the default). */
  posX: number | undefined
  posY: number | undefined
  /** A box set is drawn as a thick box with a side showing. undefined = keep. */
  boxset: boolean | undefined
  /** What is inside a box set. undefined = keep. */
  contents: string[] | undefined
  /** The colour of a box set's side, as #rrggbb, or '' to choose one from the format. undefined = keep. */
  sideColor: string | undefined
  /** How far the picture is zoomed in, percent. undefined = keep (or not at all, for a new picture). */
  zoom: number | undefined
  /** The film on Letterboxd, as a link, or '' to match it by title and year. undefined = keep. */
  letterboxdUrl: string | undefined
  /** The barcode on the box, as digits, or '' for none. undefined = keep. */
  barcode: string | undefined
}

type Parsed<T> = { ok: true; value: T } | { ok: false; error: string }
const fail = (error: string): { ok: false; error: string } => ({ ok: false, error })

export function parseShelfItem(body: unknown): Parsed<ShelfInput> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return fail('Send an object.')
  const b = body as Record<string, unknown>

  if (!isKind(b.kind)) return fail('Say whether it is a game or a film.')
  const title = cleanText(b.title, LIMITS.title)
  if (!title) return fail(`Give it a title (up to ${LIMITS.title} characters).`)
  const platform = cleanText(b.platform ?? '', LIMITS.platform)
  const edition = cleanText(b.edition ?? '', LIMITS.edition)
  const genre = cleanText(b.genre ?? '', LIMITS.genre)
  const notes = cleanText(b.notes ?? '', LIMITS.notes, { multiline: true })
  if (platform === null) return fail(`The platform or format can be up to ${LIMITS.platform} characters.`)
  if (edition === null) return fail(`The edition can be up to ${LIMITS.edition} characters.`)
  if (genre === null) return fail(`The genre can be up to ${LIMITS.genre} characters.`)
  if (notes === null) return fail(`Notes can be up to ${LIMITS.notes} characters.`)

  let year: number | null = null
  if (b.year !== null && b.year !== undefined && b.year !== '') {
    if (typeof b.year !== 'number' || !Number.isInteger(b.year) || b.year < LIMITS.year.min || b.year > LIMITS.year.max) {
      return fail(`The year must be between ${LIMITS.year.min} and ${LIMITS.year.max}.`)
    }
    year = b.year
  }

  let cover: ShelfInput['cover'] = undefined
  if (b.cover === null) cover = null
  else if (b.cover !== undefined) {
    const c = b.cover as Record<string, unknown>
    if (typeof b.cover !== 'object' || !isCoverRef(c.source, c.ref)) return fail('That cover picture is not one that can be fetched.')
    cover = { source: c.source as CoverSource, ref: c.ref as string }
  }

  if (b.art !== undefined && !isArt(b.art)) return fail('The picture is either a whole box front or just artwork.')

  if (b.fit !== undefined && !isFit(b.fit)) return fail('The picture either fills the case (cropped) or is stretched to fit it.')
  const percent = (v: unknown) => (v === undefined ? undefined : typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 100 ? v : null)
  const posX = percent(b.posX)
  const posY = percent(b.posY)
  if (posX === null || posY === null) return fail('The picture\u2019s position is a whole number from 0 to 100.')

  if (b.boxset !== undefined && typeof b.boxset !== 'boolean') return fail('A box set is either yes or no.')

  let contents: string[] | undefined
  if (b.contents !== undefined) {
    if (!Array.isArray(b.contents) || b.contents.length > LIMITS.contents) return fail(`A set can list up to ${LIMITS.contents} titles.`)
    contents = []
    for (const entry of b.contents) {
      const name = cleanText(entry, LIMITS.title)
      if (!name) return fail(`Each title in a set needs some words, up to ${LIMITS.title} characters.`)
      contents.push(name)
    }
  }

  if (b.sideColor !== undefined && (typeof b.sideColor !== 'string' || !/^(#[0-9a-f]{6})?$/i.test(b.sideColor))) return fail('The side colour looks like #aa3322, or is left empty.')
  const sideColor = typeof b.sideColor === 'string' ? b.sideColor.toLowerCase() : undefined

  const zoom = b.zoom
  if (zoom !== undefined && (typeof zoom !== 'number' || !Number.isInteger(zoom) || zoom < LIMITS.zoom.min || zoom > LIMITS.zoom.max)) {
    return fail(`Zoom is a whole number from ${LIMITS.zoom.min} to ${LIMITS.zoom.max}.`)
  }

  let letterboxdUrl: string | undefined
  if (b.letterboxdUrl !== undefined) {
    const link = cleanLetterboxdUrl(b.letterboxdUrl)
    if (link === null) return fail('That isn\u2019t a Letterboxd film link. One looks like https://letterboxd.com/film/godzilla-minus-one/')
    // Only films are on Letterboxd.
    letterboxdUrl = b.kind === 'film' ? link : ''
  }

  let barcode: string | undefined
  if (b.barcode !== undefined) {
    const code = b.barcode === '' ? '' : cleanBarcode(b.barcode)
    if (code === null) return fail('That isn’t a barcode number. It is the 12 or 13 digits under the bars; or leave it empty.')
    barcode = code
  }

  return { ok: true, value: { kind: b.kind, title, platform, edition, year, genre, notes, cover, art: b.art, fit: b.fit, posX, posY, boxset: b.boxset, contents, sideColor, zoom, letterboxdUrl, barcode } }
}

/** What a search for box art may ask for: a short piece of text. */
export function cleanQuery(value: unknown): string | null {
  const text = cleanText(value, LIMITS.query)
  return text ? text : null
}

/**
 * The 12 digits of an American barcode or the 13 of a European one, with a check digit that agrees; else null.
 * (A 13-digit number starting with 0 is the same barcode as the 12 that follow, which is how it is printed and kept.)
 */
export function cleanBarcode(value: unknown): string | null {
  const code = typeof value === 'string' ? value.replace(/[\s-]/g, '') : ''
  if (!/^\d{12,13}$/.test(code)) return null
  // From the right, every other digit counts three times, and the total ends in 0.
  const sum = [...code].reverse().reduce((total, digit, i) => total + Number(digit) * (i % 2 ? 3 : 1), 0)
  if (sum % 10 !== 0) return null
  return code.length === 13 && code.startsWith('0') ? code.slice(1) : code
}
