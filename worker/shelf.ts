import { aboutBarcode } from './barcode'
import { json, readJson, readLimited } from './http'
import { letterboxdAdmin, refreshFeedIfStale, reviewsFor, scoresFor } from './letterboxd'
import { fetchCover, filmCollection, filmPosters, searchFilms, searchGames, SourceError } from './shelf-sources'
import { cleanBarcode, cleanQuery, isKind, LIMITS, parseShelfItem, type CoverSource } from './shelf-validate'
import { isAdmin, type UserId } from './users'
import { isUuid, sniffImage } from './wishlist-validate'

/*
 * The Shelf: the video games and films Trent owns. Items are rows in D1; cover pictures are files in R2
 * (shelf/<id>, in the same bucket as the Wishlist's pictures).
 *
 *   /api/shelf              what everyone who is logged on can see (Guests too): the list, and the cover pictures.
 *     GET /                   every item
 *     GET /covers/<id>        a cover picture
 *     GET /reviews/<id>       Trent's Letterboxd score and review for one item (letterboxd.ts)
 *
 *   /api/shelf-admin        the Shelf Manager, for Trent only. (A separate prefix, so the Control Panel can switch
 *                           the Shelf and the Manager off independently.)
 *     GET    /items                       every item
 *     POST   /items                       add one          { kind, title, platform, edition, year, genre, notes, cover?, barcode? }
 *     PUT    /items/<id>                  change one       (the same; leave "cover" out to keep the picture)
 *     DELETE /items/<id>                  remove one, and its picture
 *     POST   /items/<id>/cover            put the raw picture file on it (the person's own picture)
 *     GET    /lookup?kind=film|game&q=    search TMDB (films) or IGDB (games) for box art
 *     GET    /lookup/posters?id=          the posters TMDB has for one film, show, season or collection
 *     GET    /lookup/collection?id=       what is in one TMDB collection (for a box set)
 *     GET    /lookup/barcode?code=        what a barcode stands for, and which items already have it (barcode.ts)
 *     GET    /letterboxd                  how many reviews are held, and when they last came in
 *     POST   /letterboxd/import           part of Trent's Letterboxd export   { replace, films }
 *     POST   /letterboxd/feed             read the diary feed now
 *
 * "cover" is never a web address: it names a picture on TMDB or IGDB ({ source, ref }), and the Worker builds the
 * address itself (see shelf-sources.ts), downloads the picture and keeps its own copy in R2.
 *
 * Only reached with a valid session (see worker/index.ts).
 */

/** How long a browser may keep a cover, and how long Cloudflare's cache may. */
const COVER_CACHE_S = 7 * 24 * 3600
const EDGE_COVER_S = 30 * 24 * 3600

/** For pictures: if one were ever opened as a page it would be inert, and no other site may embed it. */
const INERT = {
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
  'Cross-Origin-Resource-Policy': 'same-origin',
}

interface Row {
  id: string
  kind: string
  title: string
  platform: string
  edition: string
  year: number | null
  genre: string
  notes: string
  cover: string | null
  art: string
  fit: string
  pos_x: number
  pos_y: number
  boxset: number
  contents: string
  side_color: string
  zoom: number
  created_at: number
  letterboxd_url: string
  barcode: string
}

/** The stored list of what is in a box set. */
function titlesOf(stored: string): string[] {
  try {
    const list: unknown = JSON.parse(stored)
    return Array.isArray(list) ? list.filter((t): t is string => typeof t === 'string') : []
  } catch {
    return []
  }
}

const toItem = (r: Row) => ({
  id: r.id,
  kind: r.kind,
  title: r.title,
  platform: r.platform,
  edition: r.edition,
  year: r.year,
  genre: r.genre,
  notes: r.notes,
  cover: r.cover,
  art: r.art,
  fit: r.fit,
  posX: r.pos_x,
  posY: r.pos_y,
  boxset: r.boxset === 1,
  contents: titlesOf(r.contents),
  sideColor: r.side_color,
  zoom: r.zoom,
  letterboxdUrl: r.letterboxd_url,
  added: r.created_at,
})

const gone = () => json({ ok: false }, 404)

export async function shelf(request: Request, env: Env, ctx: ExecutionContext, user: UserId): Promise<Response> {
  const response = await route(request, env, ctx, user)
  return request.method === 'HEAD' ? new Response(null, response) : response
}

async function route(request: Request, env: Env, ctx: ExecutionContext, user: UserId): Promise<Response> {
  const url = new URL(request.url)
  const method = request.method === 'HEAD' ? 'GET' : request.method
  const admin = url.pathname === '/api/shelf-admin' || url.pathname.startsWith('/api/shelf-admin/')
  const parts = url.pathname.split('/').slice(3).filter((p, i, all) => !(p === '' && i === all.length - 1)) // after /api/shelf or /api/shelf-admin

  if (!env.DB || !env.IMAGES) {
    console.error(JSON.stringify({ message: 'shelf unavailable: the DB or IMAGES binding is missing' }))
    return json({ ok: false, reason: 'unavailable' }, 503)
  }

  try {
    if (!admin) {
      if (method !== 'GET') return json({ ok: false }, 405)
      if (parts.length === 0) {
        // Someone is looking at the shelf: a good moment to see, in the background, whether there are new reviews.
        ctx.waitUntil(refreshFeedIfStale(env))
        return await list(env, true)
      }
      if (parts[0] === 'covers' && parts.length === 2) return await serveCover(request, env, ctx, parts[1])
      if (parts[0] === 'reviews' && parts.length === 2 && isUuid(parts[1])) return (await reviewsFor(env, parts[1])) ?? gone()
      return gone()
    }

    if (!isAdmin(user)) return json({ ok: false }, 403)
    // Only this site's own pages use the API. Every write must also say, with an Origin header, that it came from here.
    if (request.headers.get('Sec-Fetch-Site') === 'cross-site') return json({ ok: false }, 403)
    if (method !== 'GET' && request.headers.get('Origin') !== url.origin) return json({ ok: false }, 403)

    const [a, id, b] = parts
    if (a === 'items' && id === undefined) {
      if (method === 'GET') return await list(env)
      if (method === 'POST') return await createItem(request, env)
    }
    if (a === 'items' && isUuid(id) && b === undefined) {
      if (method === 'PUT') return await updateItem(request, env, id)
      if (method === 'DELETE') return await deleteItem(env, id)
    }
    if (a === 'items' && isUuid(id) && b === 'cover' && parts.length === 3 && method === 'POST') return await uploadCover(request, env, id)
    if (a === 'letterboxd' && b === undefined) return (await letterboxdAdmin(request, env, method, id)) ?? gone()
    if (a === 'lookup' && id === undefined && method === 'GET') return await lookup(env, url)
    if (a === 'lookup' && id === 'posters' && parts.length === 2 && method === 'GET') return await posters(env, url)
    if (a === 'lookup' && id === 'collection' && parts.length === 2 && method === 'GET') return await collection(env, url)
    if (a === 'lookup' && id === 'barcode' && parts.length === 2 && method === 'GET') return await barcode(env, url)
    return gone()
  } catch (err) {
    if (err instanceof SourceError) return json({ ok: false, error: err.message }, err.status)
    // Only the error itself is logged, never what a request contained.
    console.error(JSON.stringify({ message: 'shelf: request failed', error: String(err).slice(0, 300) }))
    return json({ ok: false, reason: 'error' }, 500)
  }
}

// ---------- Reading ----------

/** Every item. The Shelf also gets each one's Letterboxd score, to sort by; only the manager gets the barcodes. */
async function list(env: Env, scored = false): Promise<Response> {
  const { results } = await env.DB.prepare('SELECT * FROM shelf_items ORDER BY title COLLATE NOCASE').all<Row>()
  const items = results.map(toItem)
  if (!scored) return json({ ok: true, items: results.map((r) => ({ ...toItem(r), barcode: r.barcode })) })
  const scores = await scoresFor(env, items)
  return json({ ok: true, items: items.map((item) => ({ ...item, score: scores.get(item.id) ?? null })) })
}

/**
 * A cover picture, from Cloudflare's cache when it can be, so storage (R2, whose free tier counts reads) is only asked
 * the first time. A cover's id changes whenever its picture does, so a kept copy is never out of date; one that has
 * been removed lingers there, at its unguessable address, until it expires. The cache is only looked in after the
 * visitor has been checked (worker/index.ts), and its key is not an address that serves anything.
 */
async function serveCover(request: Request, env: Env, ctx: ExecutionContext, coverId: string): Promise<Response> {
  if (!isUuid(coverId)) return gone()
  const key = new Request(new URL(`/__shelf-cover/${coverId}`, request.url).toString())
  let kept = await caches.default.match(key)
  if (!kept) {
    const object = await env.IMAGES.get(`shelf/${coverId}`)
    if (!object) return gone()
    const type = object.httpMetadata?.contentType
    if (type !== 'image/jpeg' && type !== 'image/png' && type !== 'image/webp') return gone()
    kept = new Response(object.body, { headers: { 'Content-Type': type, 'Cache-Control': `public, max-age=${EDGE_COVER_S}`, ETag: object.httpEtag } })
    ctx.waitUntil(caches.default.put(key, kept.clone()))
  }
  // Built afresh: the visitor's browser may keep it, but no shared cache may.
  const etag = kept.headers.get('ETag') ?? ''
  const headers = new Headers({ ...INERT, 'Content-Type': kept.headers.get('Content-Type') ?? '', 'Cache-Control': `private, max-age=${COVER_CACHE_S}, immutable`, ETag: etag })
  if (etag && request.headers.get('If-None-Match') === etag) return new Response(null, { status: 304, headers })
  return new Response(kept.body, { status: 200, headers })
}

// ---------- Trent: editing ----------

/** Downloads a picture from TMDB or IGDB and keeps it in R2. Returns its new id. */
async function storeCover(env: Env, source: CoverSource, ref: string): Promise<string> {
  const { bytes, type } = await fetchCover(env, source, ref)
  const id = crypto.randomUUID()
  await env.IMAGES.put(`shelf/${id}`, bytes, { httpMetadata: { contentType: type } })
  return id
}

const dropCover = (env: Env, coverId: string | null | undefined) => (coverId && isUuid(coverId) ? env.IMAGES.delete(`shelf/${coverId}`) : Promise.resolve())

async function createItem(request: Request, env: Env): Promise<Response> {
  const parsed = parseShelfItem(await readJson(request, LIMITS.jsonBytes))
  if (!parsed.ok) return json({ ok: false, error: parsed.error }, 400)
  const count = await env.DB.prepare('SELECT COUNT(*) AS n FROM shelf_items').first<{ n: number }>()
  if ((count?.n ?? 0) >= LIMITS.items) return json({ ok: false, error: `The shelf is full (${LIMITS.items} items).` }, 409)

  const i = parsed.value
  const cover = i.cover ? await storeCover(env, i.cover.source, i.cover.ref) : null
  // A film poster is artwork only; a game's box art or a picture of Trent's own is usually the whole box front.
  const art = i.art ?? (i.cover?.source === 'tmdb' ? 'poster' : 'box')
  const id = crypto.randomUUID()
  const now = Date.now()
  try {
    await env.DB.prepare(
      `INSERT INTO shelf_items (id, kind, title, platform, edition, year, genre, notes, cover, art, fit, pos_x, pos_y, boxset, contents, side_color, zoom, letterboxd_url, barcode, created_at, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?10, ?10)`,
    )
      .bind(id, i.kind, i.title, i.platform, i.edition, i.year, i.genre, i.notes, cover, now, art, i.fit ?? 'cover', i.posX ?? 50, i.posY ?? 0, i.boxset ? 1 : 0, JSON.stringify(i.contents ?? []), i.sideColor ?? '', i.zoom ?? 100, i.letterboxdUrl ?? '', i.barcode ?? '')
      .run()
  } catch (err) {
    await dropCover(env, cover)
    throw err
  }
  return json({ ok: true, id }, 201)
}

async function updateItem(request: Request, env: Env, id: string): Promise<Response> {
  const parsed = parseShelfItem(await readJson(request, LIMITS.jsonBytes))
  if (!parsed.ok) return json({ ok: false, error: parsed.error }, 400)
  const existing = await env.DB.prepare('SELECT cover, art, fit, pos_x, pos_y, boxset, contents, side_color, zoom, letterboxd_url, barcode FROM shelf_items WHERE id = ?')
    .bind(id)
    .first<{ cover: string | null; art: string; fit: string; pos_x: number; pos_y: number; boxset: number; contents: string; side_color: string; zoom: number; letterboxd_url: string; barcode: string }>()
  if (!existing) return gone()

  const i = parsed.value
  // undefined: keep the picture. null: take it off. Otherwise a new one replaces it.
  const cover = i.cover === undefined ? existing.cover : i.cover === null ? null : await storeCover(env, i.cover.source, i.cover.ref)
  // Without an "art" in the request, a new picture from TMDB is a poster and one from elsewhere a box front; otherwise it stays as it was.
  const art = i.art ?? (i.cover ? (i.cover.source === 'tmdb' ? 'poster' : 'box') : existing.art)
  // How the picture sits stays as it was too, except that a new picture starts out filling the case and held at the top.
  const fresh = i.cover !== undefined && i.cover !== null
  const fit = i.fit ?? (fresh ? 'cover' : existing.fit)
  const posX = i.posX ?? (fresh ? 50 : existing.pos_x)
  const posY = i.posY ?? (fresh ? 0 : existing.pos_y)
  const zoom = i.zoom ?? (fresh ? 100 : existing.zoom)
  const boxset = i.boxset === undefined ? existing.boxset : i.boxset ? 1 : 0
  const contents = i.contents === undefined ? existing.contents : JSON.stringify(i.contents)
  const sideColor = i.sideColor ?? existing.side_color
  const letterboxdUrl = i.letterboxdUrl ?? existing.letterboxd_url
  const barcode = i.barcode ?? existing.barcode
  try {
    await env.DB.prepare(
      `UPDATE shelf_items SET kind = ?2, title = ?3, platform = ?4, edition = ?5, year = ?6, genre = ?7, notes = ?8, cover = ?9, art = ?11, fit = ?12, pos_x = ?13, pos_y = ?14, boxset = ?15, contents = ?16, side_color = ?17, zoom = ?18, letterboxd_url = ?19, barcode = ?20, updated_at = ?10 WHERE id = ?1`,
    )
      .bind(id, i.kind, i.title, i.platform, i.edition, i.year, i.genre, i.notes, cover, Date.now(), art, fit, posX, posY, boxset, contents, sideColor, zoom, letterboxdUrl, barcode)
      .run()
  } catch (err) {
    if (cover !== existing.cover) await dropCover(env, cover)
    throw err
  }
  if (cover !== existing.cover) await dropCover(env, existing.cover)
  return json({ ok: true, cover, art, fit, posX, posY, zoom, boxset: boxset === 1, contents: titlesOf(contents), sideColor, letterboxdUrl, barcode })
}

async function deleteItem(env: Env, id: string): Promise<Response> {
  const row = await env.DB.prepare('SELECT cover FROM shelf_items WHERE id = ?').bind(id).first<{ cover: string | null }>()
  if (!row) return gone()
  await env.DB.prepare('DELETE FROM shelf_items WHERE id = ?').bind(id).run()
  await dropCover(env, row.cover)
  return json({ ok: true })
}

/** Trent's own picture, as the raw file. */
async function uploadCover(request: Request, env: Env, id: string): Promise<Response> {
  const existing = await env.DB.prepare('SELECT cover FROM shelf_items WHERE id = ?').bind(id).first<{ cover: string | null }>()
  if (!existing) return gone()

  const claimed = (request.headers.get('Content-Type') ?? '').toLowerCase().split(';')[0].trim()
  if (claimed !== 'image/jpeg' && claimed !== 'image/png' && claimed !== 'image/webp') return json({ ok: false, error: 'Pictures must be JPEG, PNG or WebP.' }, 415)
  const bytes = await readLimited(request, LIMITS.coverBytes)
  if (!bytes) return json({ ok: false, error: 'That picture is too big (4 MB at most).' }, 413)
  // What the file really is, from its first bytes: the claimed type proves nothing.
  const type = sniffImage(bytes)
  if (!type) return json({ ok: false, error: 'That file is not a JPEG, PNG or WebP picture.' }, 415)

  const cover = crypto.randomUUID()
  await env.IMAGES.put(`shelf/${cover}`, bytes, { httpMetadata: { contentType: type } })
  const result = await env.DB.prepare('UPDATE shelf_items SET cover = ?2, updated_at = ?3 WHERE id = ?1').bind(id, cover, Date.now()).run()
  if (result.meta.changes === 0) {
    await dropCover(env, cover)
    return gone()
  }
  await dropCover(env, existing.cover)
  return json({ ok: true, cover }, 201)
}

// ---------- Trent: finding box art ----------

async function lookup(env: Env, url: URL): Promise<Response> {
  const kind = url.searchParams.get('kind')
  const query = cleanQuery(url.searchParams.get('q'))
  if (!isKind(kind) || !query) return json({ ok: false, error: 'Type a title to look for.' }, 400)
  const results = kind === 'film' ? await searchFilms(env, query, url.searchParams.get('set') === '1') : await searchGames(env, query)
  return json({ ok: true, results })
}

async function collection(env: Env, url: URL): Promise<Response> {
  return json({ ok: true, collection: await filmCollection(env, url.searchParams.get('id') ?? '') })
}

async function posters(env: Env, url: URL): Promise<Response> {
  return json({ ok: true, posters: await filmPosters(env, url.searchParams.get('id') ?? '') })
}

async function barcode(env: Env, url: URL): Promise<Response> {
  const code = cleanBarcode(url.searchParams.get('code'))
  if (!code) return json({ ok: false, error: 'That isn’t a barcode number. It should be the 12 or 13 digits under the bars.' }, 400)
  return json({ ok: true, ...(await aboutBarcode(env, code)) })
}
