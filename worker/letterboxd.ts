import { json, readJson } from './http'
import { filmId, findFilm, indexFilms, LB_LIMITS, parseFeed, parseImport, parseSetLine, scoreOf, type LbFilm, type Match } from './letterboxd-match'

/*
 * Trent's Letterboxd scores and reviews for the films on the Shelf.
 *
 * Letterboxd's terms don't allow a site to read its pages, and its API isn't open to personal projects, so there are
 * two sources, both meant for this: the account export Trent downloads and uploads in the Shelf Manager (everything he
 * has ever logged), and his public diary feed (RSS, only the latest entries), read now and then so new reviews arrive
 * by themselves. Don't add page scraping here.
 */

const LETTERBOXD_USER = 'tgibs97'
/** How old the last look at the feed may be before the Shelf asks for another. */
const STALE_MS = 6 * 3600 * 1000

/** The feed's address. (The lookup stand-in used for testing serves it too; never set in production.) */
const feedUrl = (env: Env) => {
  const mock = env.TURNSTILE_TEST_MODE === 'true' ? env.SHELF_MOCK_BASE : ''
  return `${mock ? `${mock}/letterboxd` : 'https://letterboxd.com'}/${LETTERBOXD_USER}/rss/`
}

interface Row {
  source: string
  name: string
  year: number | null
  rating: number | null
  review: string
  spoilers: number
  url: string
  watched: string
}

/** Everything held. `words: false` leaves the reviews' text behind, when only the scores are wanted. */
async function allFilms(env: Env, words = true): Promise<LbFilm[]> {
  const review = words ? 'review' : "'' AS review"
  const { results } = await env.DB.prepare(`SELECT source, name, year, rating, ${review}, spoilers, url, watched FROM letterboxd_films`).all<Row>()
  return results.map((r) => ({ ...r, source: r.source === 'feed' ? 'feed' : 'export', spoilers: r.spoilers === 1 }))
}

async function save(env: Env, films: LbFilm[]) {
  if (films.length === 0) return
  const insert = env.DB.prepare(
    `INSERT OR REPLACE INTO letterboxd_films (film, source, name, year, rating, review, spoilers, url, watched) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)`,
  )
  await env.DB.batch(films.map((f) => insert.bind(filmId(f.name, f.year), f.source, f.name, f.year, f.rating, f.review, f.spoilers ? 1 : 0, f.url, f.watched)))
}

async function setState(env: Env, column: 'checked_at' | 'feed_ok' | 'imported_at', value: number) {
  // (The column name is one of the three above, never anything from a request.)
  await env.DB.prepare(`INSERT INTO letterboxd_state (id, ${column}) VALUES (1, ?1) ON CONFLICT (id) DO UPDATE SET ${column} = ?1`).bind(value).run()
}

const state = (env: Env) =>
  env.DB.prepare('SELECT checked_at, feed_ok, imported_at FROM letterboxd_state WHERE id = 1').first<{ checked_at: number; feed_ok: number; imported_at: number }>()

/** Reads the diary feed and keeps what it says. Returns how many films it held, or null if it couldn't be read. */
async function readFeed(env: Env): Promise<number | null> {
  // Noted first, so that several visitors arriving together don't all go and read it.
  await setState(env, 'checked_at', Date.now())
  let films: LbFilm[] | null = null
  try {
    const res = await fetch(feedUrl(env), {
      headers: { 'User-Agent': "tgOS media shelf (reads its owner's own diary feed)", Accept: 'application/rss+xml' },
      signal: AbortSignal.timeout(10_000),
    })
    // If Letterboxd turns it away (a bot check, say), that is that: the export still works.
    if (res.ok) {
      const xml = await res.text()
      if (xml.length <= LB_LIMITS.feedBytes && xml.includes('<rss')) films = parseFeed(xml)
    } else console.log(JSON.stringify({ message: 'letterboxd: the feed was refused', status: res.status }))
  } catch (err) {
    console.log(JSON.stringify({ message: 'letterboxd: the feed could not be reached', error: String(err).slice(0, 200) }))
  }
  if (films) await save(env, films)
  await setState(env, 'feed_ok', films ? 1 : 0)
  return films ? films.length : null
}

/** For the Shelf to call in the background: reads the feed if it hasn't been looked at for a while. */
export async function refreshFeedIfStale(env: Env): Promise<void> {
  try {
    const last = await state(env)
    if (Date.now() - (last?.checked_at ?? 0) > STALE_MS) await readFeed(env)
  } catch (err) {
    console.error(JSON.stringify({ message: 'letterboxd: refreshing failed', error: String(err).slice(0, 200) }))
  }
}

// ---------- Sorting the shelf by score ----------

/** The score of each item that has one, by item id. (If this fails the shelf still loads, just without scores.) */
export async function scoresFor(env: Env, items: (Parameters<typeof scoreOf>[1] & { id: string })[]): Promise<Map<string, number>> {
  const scores = new Map<string, number>()
  try {
    const index = indexFilms(await allFilms(env, false))
    for (const item of items) {
      const score = scoreOf(index, item)
      if (score !== null) scores.set(item.id, score)
    }
  } catch (err) {
    console.error(JSON.stringify({ message: 'letterboxd: scoring the shelf failed', error: String(err).slice(0, 200) }))
  }
  return scores
}

// ---------- What a film's card shows ----------

const shown = (m: Match | null) => m && { name: m.name, year: m.year, rating: m.rating, review: m.review, spoilers: m.spoilers, url: m.url }

/** The score and review for one shelf item: for a box set, one for each title listed. Null if there is no such item. */
export async function reviewsFor(env: Env, itemId: string): Promise<Response | null> {
  const item = await env.DB.prepare('SELECT kind, title, year, boxset, contents, letterboxd_url FROM shelf_items WHERE id = ?')
    .bind(itemId)
    .first<{ kind: string; title: string; year: number | null; boxset: number; contents: string; letterboxd_url: string }>()
  if (!item) return null
  if (item.kind !== 'film') return json({ ok: true, link: '', film: null, contents: [] })

  const films = indexFilms(await allFilms(env))
  if (item.boxset === 1) {
    let lines: unknown
    try {
      lines = JSON.parse(item.contents)
    } catch {
      lines = []
    }
    const contents = (Array.isArray(lines) ? lines : []).map((line) => shown(findFilm(films, { ...parseSetLine(String(line)), near: item.year })))
    return json({ ok: true, link: '', film: null, contents })
  }
  const film = shown(findFilm(films, { title: item.title, year: item.year, url: item.letterboxd_url }))
  return json({ ok: true, link: item.letterboxd_url || film?.url || '', film, contents: [] })
}

// ---------- Trent: the Shelf Manager ----------

async function status(env: Env) {
  const counts = await env.DB.prepare("SELECT COUNT(DISTINCT film) AS films, COUNT(DISTINCT CASE WHEN review <> '' THEN film END) AS reviews FROM letterboxd_films").first<{
    films: number
    reviews: number
  }>()
  const last = await state(env)
  return {
    films: counts?.films ?? 0,
    reviews: counts?.reviews ?? 0,
    checkedAt: last?.checked_at ?? 0,
    feedOk: last?.feed_ok === 1,
    importedAt: last?.imported_at ?? 0,
  }
}

/** /api/shelf-admin/letterboxd… The caller (shelf.ts) has already made sure it is Trent, from this site. */
export async function letterboxdAdmin(request: Request, env: Env, method: string, action: string | undefined): Promise<Response | null> {
  if (action === undefined && method === 'GET') return json({ ok: true, ...(await status(env)) })
  if (action === 'feed' && method === 'POST') {
    // The page sends no body, but drop any that was sent: an unread body breaks the next request under the dev server.
    await request.arrayBuffer()
    const found = await readFeed(env)
    return json({ ok: true, read: found !== null, found: found ?? 0, ...(await status(env)) })
  }
  if (action === 'import' && method === 'POST') {
    const parsed = parseImport(await readJson(request, LB_LIMITS.jsonBytes))
    if (!parsed.ok) return json({ ok: false, error: parsed.error }, 400)
    // A whole export is the whole truth, so it starts afresh (the feed is read again after the upload).
    if (parsed.replace) await env.DB.prepare('DELETE FROM letterboxd_films').run()
    const held = await env.DB.prepare('SELECT COUNT(*) AS n FROM letterboxd_films').first<{ n: number }>()
    if ((held?.n ?? 0) + parsed.films.length > LB_LIMITS.films) return json({ ok: false, error: 'That is more films than can be kept.' }, 409)
    await save(env, parsed.films)
    await setState(env, 'imported_at', Date.now())
    return json({ ok: true, ...(await status(env)) })
  }
  return null
}
