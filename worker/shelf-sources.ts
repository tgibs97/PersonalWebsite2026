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
}

function bases(env: Env): typeof REAL {
  const mock = env.TURNSTILE_TEST_MODE === 'true' ? env.SHELF_MOCK_BASE : ''
  if (!mock) return REAL
  return {
    tmdb: `${mock}/tmdb/3`,
    tmdbImg: `${mock}/tmdb-img/t/p`,
    igdb: `${mock}/igdb/v4`,
    twitch: `${mock}/twitch/oauth2/token`,
    igdbImg: `${mock}/igdb-img/igdb/image/upload`,
  }
}

async function getJson<T>(url: string, init: RequestInit): Promise<T> {
  let res: Response
  try {
    res = await fetch(url, { ...init, signal: AbortSignal.timeout(8000) })
  } catch {
    throw new SourceError('Couldn’t reach the lookup service. Try again in a moment.')
  }
  if (res.status === 401 || res.status === 403) throw new SourceError('The lookup service didn’t accept the key it was given. Check that it is set correctly.')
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

// ---------- Films: TMDB ----------

interface TmdbMovie {
  id: number
  title?: string
  release_date?: string
  poster_path?: string | null
  genre_ids?: number[]
}

let filmGenres: Map<number, string> | null = null

function tmdbHeaders(env: Env): HeadersInit {
  if (!env.TMDB_TOKEN) throw new SourceError('Film lookup isn’t set up yet (it needs a TMDB token). You can still type a film in and upload its picture.', 503)
  return { Authorization: `Bearer ${env.TMDB_TOKEN}`, Accept: 'application/json' }
}

async function genreNames(env: Env): Promise<Map<number, string>> {
  if (filmGenres) return filmGenres
  const data = await getJson<{ genres?: { id: number; name: string }[] }>(`${bases(env).tmdb}/genre/movie/list?language=en`, { headers: tmdbHeaders(env) })
  filmGenres = new Map((data.genres ?? []).map((g) => [g.id, g.name]))
  return filmGenres
}

export async function searchFilms(env: Env, query: string): Promise<Candidate[]> {
  const b = bases(env)
  const headers = tmdbHeaders(env)
  const [data, genres] = await Promise.all([
    getJson<{ results?: TmdbMovie[] }>(`${b.tmdb}/search/movie?query=${encodeURIComponent(query)}&include_adult=false&language=en-US&page=1`, { headers }),
    genreNames(env),
  ])
  return (data.results ?? []).slice(0, 12).flatMap((m): Candidate[] => {
    if (typeof m.id !== 'number' || !m.title) return []
    const poster = m.poster_path && /^\/[A-Za-z0-9]{8,64}\.(jpg|png)$/.test(m.poster_path) ? m.poster_path : null
    return [
      {
        source: 'tmdb',
        id: String(m.id),
        title: m.title,
        year: yearOf(m.release_date),
        genre: (m.genre_ids ?? []).flatMap((g) => genres.get(g) ?? []).slice(0, 3).join(', '),
        note: '',
        cover: poster,
        thumb: poster ? `${b.tmdbImg}/w185${poster}` : null,
      },
    ]
  })
}

/** Every poster TMDB has for a film, best first, so Trent can pick the one that looks most like his case. */
export async function filmPosters(env: Env, id: string): Promise<Picture[]> {
  if (!/^\d{1,10}$/.test(id)) throw new SourceError('That is not a film id.', 400)
  const b = bases(env)
  const data = await getJson<{ posters?: { file_path?: string }[] }>(`${b.tmdb}/movie/${id}/images?include_image_language=en,null`, { headers: tmdbHeaders(env) })
  return (data.posters ?? [])
    .flatMap((p) => (p.file_path && /^\/[A-Za-z0-9]{8,64}\.(jpg|png)$/.test(p.file_path) ? [p.file_path] : []))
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

async function igdbAccess(env: Env, fresh = false): Promise<string> {
  if (!env.IGDB_CLIENT_ID || !env.IGDB_CLIENT_SECRET) {
    throw new SourceError('Game lookup isn’t set up yet (it needs an IGDB client id and secret). You can still type a game in and upload its picture.', 503)
  }
  if (!fresh && igdbToken && igdbToken.expires > Date.now() + 60_000) return igdbToken.value
  const url = `${bases(env).twitch}?client_id=${encodeURIComponent(env.IGDB_CLIENT_ID)}&client_secret=${encodeURIComponent(env.IGDB_CLIENT_SECRET)}&grant_type=client_credentials`
  const data = await getJson<{ access_token?: string; expires_in?: number }>(url, { method: 'POST' })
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
      headers: { 'Client-ID': env.IGDB_CLIENT_ID, Authorization: `Bearer ${await igdbAccess(env, fresh)}`, Accept: 'application/json', 'Content-Type': 'text/plain' },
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
  if (res.status === 401 || res.status === 403) throw new SourceError('The lookup service didn’t accept the key it was given. Check that it is set correctly.')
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
