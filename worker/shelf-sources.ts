import { LIMITS, type CoverSource } from './shelf-validate'
import { sniffImage, type ImageType } from './wishlist-validate'

/*
 * Where box art comes from. Films: TMDB (a free account gives a "read access token"). Games: IGDB, which is run
 * by Twitch (a free Twitch developer app gives a client id and secret).
 *
 * Only Trent's Shelf Manager calls this. The page never sends a web address, only a picture reference that
 * shelf-validate.ts has checked against a strict pattern; the address is built here, always on these two
 * services' own picture hosts. A picture is copied into R2 when an item is saved, so the site shows its own
 * copy and keeps working if either service changes or goes away.
 *
 * TMDB's pictures are posters (the film's key art), the closest thing it has to a cover: it often has several,
 * so Trent can pick. IGDB's are box art. Neither is the exact scan of a particular steelbook, so the manager can
 * also take Trent's own picture.
 *
 * For tests, SHELF_MOCK_BASE points everything at a local stand-in server. It is ignored unless
 * TURNSTILE_TEST_MODE is "true", which is never set in production.
 */

/** Something the person using the Shelf Manager should be told, as it is. */
export class SourceError extends Error {
  constructor(
    message: string,
    readonly status = 502,
  ) {
    super(message)
  }
}

export interface Candidate {
  source: CoverSource
  /** The service's own id for it (used to ask for more pictures). */
  id: string
  title: string
  year: number | null
  genre: string
  /** A line of extra detail, like the platforms a game came out on. */
  note: string
  /** The picture it comes with, as a reference, or null if it has none. */
  cover: string | null
  /** A small picture to show in the results. */
  thumb: string | null
}

export interface Picture {
  ref: string
  thumb: string
}

const REAL = {
  tmdb: 'https://api.themoviedb.org/3',
  tmdbImg: 'https://image.tmdb.org/t/p',
  igdb: 'https://api.igdb.com/v4',
  twitch: 'https://id.twitch.tv/oauth2/token',
  igdbImg: 'https://images.igdb.com/igdb/image/upload',
  upc: 'https://api.upcitemdb.com/prod/trial',
}

function bases(env: Env): typeof REAL {
  const mock = env.TURNSTILE_TEST_MODE === 'true' ? env.SHELF_MOCK_BASE : ''
  if (!mock) return REAL
  return {
    upc: `${mock}/upc/prod/trial`,
    tmdb: `${mock}/tmdb/3`,
    tmdbImg: `${mock}/tmdb-img/t/p`,
    igdb: `${mock}/igdb/v4`,
    twitch: `${mock}/twitch/oauth2/token`,
    igdbImg: `${mock}/igdb-img/igdb/image/upload`,
  }
}

/** What to tell Trent when a service turns the key away. Each says which key to look at, since "the key" alone doesn't help. */
const TMDB_REFUSED =
  'TMDB didn’t accept the key. In your TMDB account (Settings, then API) copy the “API Read Access Token” (a very long text starting eyJ), or the shorter “API Key”, and set TMDB_TOKEN again with nothing else around it.'
const TWITCH_REFUSED = 'Twitch didn’t accept the client id and secret. In the Twitch developer console, open the app’s Manage page, copy the Client ID, make a New Secret, and set IGDB_CLIENT_ID and IGDB_CLIENT_SECRET again.'

async function getJson<T>(url: string, init: RequestInit, refused: string, alsoRefused: number[] = []): Promise<T> {
  let res: Response
  try {
    res = await fetch(url, { ...init, signal: AbortSignal.timeout(8000) })
  } catch {
    throw new SourceError('Couldn’t reach the lookup service. Try again in a moment.')
  }
  if (res.status === 401 || res.status === 403 || alsoRefused.includes(res.status)) throw new SourceError(refused)
  if (!res.ok) throw new SourceError(`The lookup service answered with an error (${res.status}).`)
  try {
    return (await res.json()) as T
  } catch {
    throw new SourceError('The lookup service sent something unexpected.')
  }
}

const yearOf = (date: unknown): number | null => {
  const y = typeof date === 'string' ? Number(date.slice(0, 4)) : NaN
  return Number.isInteger(y) && y >= LIMITS.year.min && y <= LIMITS.year.max ? y : null
}

// ---------- Films and TV: TMDB ----------

interface TmdbMovie {
  id: number
  title?: string
  release_date?: string
  poster_path?: string | null
  genre_ids?: number[]
}

interface TmdbShow {
  id: number
  name?: string
  first_air_date?: string
  poster_path?: string | null
  genre_ids?: number[]
}

interface TmdbSeason {
  poster_path?: string | null
  air_date?: string
}

/** Films and TV shows have their own lists of genres, fetched once each. */
const genreLists: { movie?: Map<number, string>; tv?: Map<number, string> } = {}

/**
 * A secret as it was probably meant: without spaces or a line break at either end, without quotes around it (easy to
 * paste in by accident), and without a leading "Bearer".
 */
const cleanKey = (value: string | undefined) => (value ?? '').trim().replace(/^["']+|["']+$/g, '').replace(/^Bearer\s+/i, '').trim()

/**
 * A request to TMDB. Its account page offers two keys: the long "API Read Access Token" (sent as a bearer token) and the
 * short 32-character "API Key" (sent in the address). Either works here, so pasting the wrong one doesn't matter.
 */
function tmdbRequest(env: Env, path: string): [url: string, init: RequestInit] {
  const key = cleanKey(env.TMDB_TOKEN)
  if (!key) throw new SourceError('Film lookup isn’t set up yet (it needs a TMDB token). You can still type a film in and upload its picture.', 503)
  const base = bases(env).tmdb
  if (/^[0-9a-f]{32}$/i.test(key)) return [`${base}${path}${path.includes('?') ? '&' : '?'}api_key=${key}`, { headers: { Accept: 'application/json' } }]
  return [`${base}${path}`, { headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' } }]
}

async function genreNames(env: Env, type: 'movie' | 'tv'): Promise<Map<number, string>> {
  const known = genreLists[type]
  if (known) return known
  const data = await getJson<{ genres?: { id: number; name: string }[] }>(...tmdbRequest(env, `/genre/${type}/list?language=en`), TMDB_REFUSED)
  return (genreLists[type] = new Map((data.genres ?? []).map((g) => [g.id, g.name])))
}

const POSTER_PATH = /^\/[A-Za-z0-9]{8,64}\.(jpg|png)$/
const posterOf = (path: unknown): string | null => (typeof path === 'string' && POSTER_PATH.test(path) ? path : null)

/**
 * "Loki Season 1", "Loki, Series 1" and "Loki S1" mean season 1 of Loki. (A bare "s" must be joined to its number, so
 * "Ocean's 11" is left alone.)
 */
export function splitSeason(query: string): { title: string; season: number | null } {
  const m = /^(.+?)[\s,:-]+(?:season|series)\s*0*(\d{1,2})$/i.exec(query.trim()) ?? /^(.+?)\s+s0*(\d{1,2})$/i.exec(query.trim())
  return m && Number(m[2]) > 0 ? { title: m[1].trim(), season: Number(m[2]) } : { title: query.trim(), season: null }
}

/** "Spider-Man trilogy" or "Alien box set": the words at the end say it is a set, which TMDB's collection names don't use. */
const withoutSetWords = (query: string) => query.replace(/[\s:,-]*\b(collection|trilogy|quadrilogy|box ?set|anthology|saga)\s*$/i, '').trim() || query

/**
 * Films and TV on TMDB. A film is found by its title. A show is found by its title too, and if the words end in a season
 * ("Loki Season 1") the result is that season, with its own poster, which is what a box set looks like. TMDB's film
 * collections ("Spider-Man Collection") are included too, for box sets; `boxset` puts them first.
 */
export async function searchFilms(env: Env, query: string, boxset = false): Promise<Candidate[]> {
  const b = bases(env)
  const { title, season } = splitSeason(query)
  const [movies, shows, sets, movieGenres, tvGenres] = await Promise.all([
    getJson<{ results?: TmdbMovie[] }>(...tmdbRequest(env, `/search/movie?query=${encodeURIComponent(query)}&include_adult=false&language=en-US&page=1`), TMDB_REFUSED),
    getJson<{ results?: TmdbShow[] }>(...tmdbRequest(env, `/search/tv?query=${encodeURIComponent(title)}&include_adult=false&language=en-US&page=1`), TMDB_REFUSED),
    season === null
      ? getJson<{ results?: { id: number; name?: string; poster_path?: string | null }[] }>(...tmdbRequest(env, `/search/collection?query=${encodeURIComponent(withoutSetWords(query))}&language=en-US&page=1`), TMDB_REFUSED)
      : Promise.resolve({ results: [] }),
    genreNames(env, 'movie'),
    genreNames(env, 'tv'),
  ])

  const setCandidates = (sets.results ?? []).slice(0, boxset ? 5 : 3).flatMap((c): Candidate[] => {
    if (typeof c.id !== 'number' || !c.name) return []
    const poster = posterOf(c.poster_path)
    return [{ source: 'tmdb', id: `col:${c.id}`, title: c.name, year: null, genre: '', note: 'Collection', cover: poster, thumb: poster ? `${b.tmdbImg}/w185${poster}` : null }]
  })

  const filmCandidates = (movies.results ?? []).flatMap((m): Candidate[] => {
    if (typeof m.id !== 'number' || !m.title) return []
    const poster = posterOf(m.poster_path)
    return [
      {
        source: 'tmdb',
        id: String(m.id),
        title: m.title,
        year: yearOf(m.release_date),
        genre: (m.genre_ids ?? []).flatMap((g) => movieGenres.get(g) ?? []).slice(0, 3).join(', '),
        note: '',
        cover: poster,
        thumb: poster ? `${b.tmdbImg}/w185${poster}` : null,
      },
    ]
  })

  // For a named season, ask each of the first few shows for that season (it has its own poster and date).
  const found = (shows.results ?? []).filter((s) => typeof s.id === 'number' && s.name).slice(0, season === null ? 5 : 3)
  const seasons = season === null ? [] : await Promise.all(found.map((s) => getJson<TmdbSeason>(...tmdbRequest(env, `/tv/${s.id}/season/${season}?language=en-US`), TMDB_REFUSED).catch(() => null)))
  const showCandidates = found.flatMap((s, i): Candidate[] => {
    const detail = seasons[i]
    if (season !== null && !detail) return [] // that show has no such season
    const poster = posterOf(detail?.poster_path) ?? posterOf(s.poster_path)
    return [
      {
        source: 'tmdb',
        id: season === null ? `tv:${s.id}` : `tv:${s.id}:${season}`,
        title: season === null ? s.name! : `${s.name} Season ${season}`,
        year: yearOf(detail?.air_date ?? s.first_air_date),
        genre: (s.genre_ids ?? []).flatMap((g) => tvGenres.get(g) ?? []).slice(0, 3).join(', '),
        note: season === null ? 'TV series' : 'TV season',
        cover: poster,
        thumb: poster ? `${b.tmdbImg}/w185${poster}` : null,
      },
    ]
  })

  // Asked for a season, the seasons come first; otherwise films do. Collections lead for a box set, and follow otherwise.
  const rest = (season === null ? [...filmCandidates.slice(0, 7), ...showCandidates] : [...showCandidates, ...filmCandidates.slice(0, 4)]).slice(0, 12 - setCandidates.length)
  return boxset ? [...setCandidates, ...rest] : [...rest, ...setCandidates]
}

export interface CollectionDetail {
  title: string
  /** The year of the first film. */
  year: number | null
  /** The genres the films share most. */
  genre: string
  /** The films, oldest first. */
  contents: string[]
}

/** What is in one TMDB collection (the films that are out), for filling in a box set. */
export async function filmCollection(env: Env, id: string): Promise<CollectionDetail> {
  const m = /^col:(\d{1,10})$/.exec(id)
  if (!m) throw new SourceError('That is not a collection id.', 400)
  const [data, genres] = await Promise.all([
    getJson<{ name?: string; parts?: { title?: string; release_date?: string; genre_ids?: number[] }[] }>(...tmdbRequest(env, `/collection/${m[1]}?language=en-US`), TMDB_REFUSED),
    genreNames(env, 'movie'),
  ])
  const today = new Date().toISOString().slice(0, 10)
  const parts = (data.parts ?? [])
    .filter((p) => p.title && p.release_date && p.release_date <= today)
    .sort((a, b) => a.release_date!.localeCompare(b.release_date!))
    .slice(0, LIMITS.contents)
  const counts = new Map<string, number>()
  for (const p of parts) for (const g of p.genre_ids ?? []) if (genres.has(g)) counts.set(genres.get(g)!, (counts.get(genres.get(g)!) ?? 0) + 1)
  const genre = [...counts]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([name]) => name)
    .join(', ')
  return {
    title: (data.name ?? '').slice(0, LIMITS.title),
    year: yearOf(parts[0]?.release_date),
    genre: genre.slice(0, LIMITS.genre),
    contents: parts.map((p) => p.title!.slice(0, LIMITS.title)),
  }
}

/** Every poster TMDB has for a film, a show, one season or a collection, best first, so Trent can pick the one that looks most like his case. */
export async function filmPosters(env: Env, id: string): Promise<Picture[]> {
  const m = /^(?:(\d{1,10})|tv:(\d{1,10})(?::(\d{1,2}))?|col:(\d{1,10}))$/.exec(id)
  if (!m) throw new SourceError('That is not a film, show or collection id.', 400)
  const path = m[1] ? `/movie/${m[1]}/images` : m[4] ? `/collection/${m[4]}/images` : m[3] ? `/tv/${m[2]}/season/${m[3]}/images` : `/tv/${m[2]}/images`
  const b = bases(env)
  const data = await getJson<{ posters?: { file_path?: string }[] }>(...tmdbRequest(env, `${path}?include_image_language=en,null`), TMDB_REFUSED)
  return (data.posters ?? [])
    .flatMap((p) => posterOf(p.file_path) ?? [])
    .slice(0, 18)
    .map((ref) => ({ ref, thumb: `${b.tmdbImg}/w185${ref}` }))
}

// ---------- Games: IGDB ----------

interface IgdbGame {
  id: number
  name?: string
  first_release_date?: number
  genres?: { name?: string }[]
  platforms?: { abbreviation?: string; name?: string }[]
  cover?: { image_id?: string }
}

let igdbToken: { value: string; expires: number } | null = null

const igdbId = (env: Env) => cleanKey(env.IGDB_CLIENT_ID)

async function igdbAccess(env: Env, fresh = false): Promise<string> {
  if (!igdbId(env) || !cleanKey(env.IGDB_CLIENT_SECRET)) {
    throw new SourceError('Game lookup isn’t set up yet (it needs an IGDB client id and secret). You can still type a game in and upload its picture.', 503)
  }
  if (!fresh && igdbToken && igdbToken.expires > Date.now() + 60_000) return igdbToken.value
  const url = `${bases(env).twitch}?client_id=${encodeURIComponent(igdbId(env))}&client_secret=${encodeURIComponent(cleanKey(env.IGDB_CLIENT_SECRET))}&grant_type=client_credentials`
  // Twitch answers a wrong client id with 400 and a wrong secret with 403.
  const data = await getJson<{ access_token?: string; expires_in?: number }>(url, { method: 'POST' }, TWITCH_REFUSED, [400])
  if (!data.access_token) throw new SourceError('The game lookup service did not give back a login.')
  igdbToken = { value: data.access_token, expires: Date.now() + (data.expires_in ?? 3600) * 1000 }
  return igdbToken.value
}

export async function searchGames(env: Env, query: string): Promise<Candidate[]> {
  const b = bases(env)
  const body = `search "${query.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"; where cover != null; fields name,first_release_date,genres.name,platforms.abbreviation,platforms.name,cover.image_id; limit 15;`
  const ask = async (fresh: boolean) =>
    fetch(`${b.igdb}/games`, {
      method: 'POST',
      headers: { 'Client-ID': igdbId(env), Authorization: `Bearer ${await igdbAccess(env, fresh)}`, Accept: 'application/json', 'Content-Type': 'text/plain' },
      body,
      signal: AbortSignal.timeout(8000),
    })
  let res: Response
  try {
    res = await ask(false)
    if (res.status === 401) res = await ask(true) // the login ran out early: get a new one once
  } catch (err) {
    if (err instanceof SourceError) throw err
    throw new SourceError('Couldn’t reach the lookup service. Try again in a moment.')
  }
  if (res.status === 401 || res.status === 403) throw new SourceError('IGDB didn’t accept the login Twitch gave. Check that IGDB_CLIENT_ID and IGDB_CLIENT_SECRET come from the same Twitch app.')
  if (!res.ok) throw new SourceError(`The lookup service answered with an error (${res.status}).`)
  const games = (await res.json().catch(() => [])) as IgdbGame[]
  return (Array.isArray(games) ? games : []).flatMap((g): Candidate[] => {
    const image = g.cover?.image_id
    if (typeof g.id !== 'number' || !g.name || !image || !/^[a-z0-9]{6,40}$/.test(image)) return []
    const year = typeof g.first_release_date === 'number' ? new Date(g.first_release_date * 1000).getUTCFullYear() : null
    return [
      {
        source: 'igdb',
        id: String(g.id),
        title: g.name,
        year: year !== null && year >= LIMITS.year.min && year <= LIMITS.year.max ? year : null,
        genre: (g.genres ?? []).flatMap((x) => x.name ?? []).slice(0, 3).join(', '),
        note: (g.platforms ?? []).flatMap((p) => p.abbreviation ?? p.name ?? []).slice(0, 6).join(', '),
        cover: image,
        thumb: `${b.igdbImg}/t_cover_big/${image}.jpg`,
      },
    ]
  })
}

// ---------- The pictures themselves ----------

/** The addresses to try for a picture, largest first. Built here from a reference that has already been checked. */
function pictureUrls(env: Env, source: CoverSource, ref: string): string[] {
  const b = bases(env)
  return source === 'tmdb' ? [`${b.tmdbImg}/w500${ref}`] : [`${b.igdbImg}/t_cover_big_2x/${ref}.jpg`, `${b.igdbImg}/t_cover_big/${ref}.jpg`]
}

/** Downloads a cover picture: only from the services' own hosts, only a real image, and not too big. */
export async function fetchCover(env: Env, source: CoverSource, ref: string): Promise<{ bytes: Uint8Array; type: ImageType }> {
  for (const url of pictureUrls(env, source, ref)) {
    try {
      // "manual", because Workers have no "error" mode: a redirect then comes back as a 3xx, which is not ok and so is skipped.
      const res = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(10_000) })
      if (!res.ok || Number(res.headers.get('Content-Length') ?? 0) > LIMITS.coverBytes) continue
      const bytes = new Uint8Array(await res.arrayBuffer())
      const type = bytes.length <= LIMITS.coverBytes ? sniffImage(bytes) : null
      if (type) return { bytes, type }
    } catch {
      // Try the next size.
    }
  }
  throw new SourceError('Couldn’t download that picture. Try another, or upload your own.')
}

// ---------- Barcodes: UPCitemdb ----------

/*
 * What the barcode on a box stands for, from UPCitemdb's free lookup (no key needed). It only lets its own website call
 * it from a browser, so the Worker asks. The free allowance (100 a day, 6 a minute) is counted per internet address,
 * and the Worker's addresses are shared with other people's Workers, so asked directly it can be turned away through
 * no doing of ours. So the question goes to a relay on the home server when there is one (relay/upc-relay.yaml), which
 * asks from the home address. The answer says which way it went.
 */
export type BarcodeAnswer = (
  | { outcome: 'found'; title: string; brand: string }
  | { outcome: 'unknown' }
  /** Turned away: asked again too soon ('fast'), or the day's allowance is used up ('spent'). */
  | { outcome: 'fast' | 'spent' }
  | { outcome: 'error'; status: number }
) & {
  /** How many lookups the service says are left today for the address that asked, if it says. */
  left: number | null
  /** Which way it was asked: the home relay, directly (no relay is set up), or directly because the relay failed. Absent when remembered. */
  via?: 'home' | 'direct' | 'home-failed'
  /** With 'home-failed', what the way to the relay answered: an HTTP status, or 0 for nothing at all. */
  homeStatus?: number
}

/** The relay, if it is set up: its address, and the Access service token that is the only way in. */
function homeRelay(env: Env): { url: string; headers: Record<string, string> } | null {
  const { UPC_RELAY_URL: url, UPC_ACCESS_CLIENT_ID: id, UPC_ACCESS_CLIENT_SECRET: secret } = env
  if (!url || !id || !secret) return null
  // The token only ever travels encrypted (a test's stand-in on this computer excepted).
  if (!url.startsWith('https://') && !(env.TURNSTILE_TEST_MODE === 'true' && url.startsWith('http://127.0.0.1:'))) return null
  return { url: url.replace(/\/+$/, ''), headers: { 'CF-Access-Client-Id': id, 'CF-Access-Client-Secret': secret } }
}

const UPC_HEADERS = { Accept: 'application/json', 'User-Agent': 'media-shelf' }

/** The response, or null if there was none in time. Redirects aren't followed: the token must not travel elsewhere. */
async function tryFetch(url: string, headers: Record<string, string>): Promise<Response | null> {
  try {
    return await fetch(url, { headers, redirect: 'manual', signal: AbortSignal.timeout(8000) })
  } catch {
    return null
  }
}

export async function lookupBarcode(env: Env, code: string): Promise<BarcodeAnswer> {
  const direct = async () => readBarcodeAnswer(await tryFetch(`${bases(env).upc}/lookup?upc=${code}`, UPC_HEADERS))
  const relay = homeRelay(env)
  if (!relay) return { ...(await direct()), via: 'direct' }

  const res = await tryFetch(`${relay.url}/lookup?upc=${code}`, { ...UPC_HEADERS, ...relay.headers })
  // Whatever the service said through the relay stands. Being turned away there is no reason to try another way round.
  if (res?.headers.get('x-relay') === 'upc') return { ...(await readBarcodeAnswer(res)), via: 'home' }
  // The server is off, or the tunnel or token is wrong: ask directly, so scanning still works.
  return { ...(await direct()), via: 'home-failed', homeStatus: res?.status ?? 0 }
}

async function readBarcodeAnswer(res: Response | null): Promise<BarcodeAnswer> {
  if (!res) return { outcome: 'error', status: 0, left: null }
  const header = res.headers.get('x-ratelimit-remaining')
  const left = header !== null && /^\d+$/.test(header) ? Number(header) : null
  const body = (await res.json().catch(() => null)) as { code?: unknown; items?: { title?: unknown; brand?: unknown }[] } | null

  if (res.status === 429) return { outcome: body?.code === 'TOO_FAST' ? 'fast' : 'spent', left }
  if (res.status === 404 && body?.code === 'NOT_FOUND') return { outcome: 'unknown', left }
  if (!res.ok || !Array.isArray(body?.items)) return { outcome: 'error', status: res.status, left }

  const text = (value: unknown) => (typeof value === 'string' ? value.trim().slice(0, 300) : '')
  const title = text(body.items[0]?.title)
  return title ? { outcome: 'found', title, brand: text(body.items[0]?.brand), left } : { outcome: 'unknown', left }
}
