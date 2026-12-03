/*
 * Reads Trent's Letterboxd account export (on letterboxd.com: Settings, Data, Export your data) in the browser: the
 * .zip itself, or the reviews.csv and ratings.csv from inside it. Nothing else in the export is opened, and only the
 * films' names, years, scores, reviews, links and watch dates are sent to the site.
 */

export interface ExportFilm {
  name: string
  year: number | null
  rating: number | null
  review: string
  url: string
  watched: string
}

export interface Export {
  films: ExportFilm[]
  /** Both files were there, so this is everything and may replace what the site holds. */
  complete: boolean
}

const WANTED = ['reviews.csv', 'ratings.csv']
const MAX_BYTES = 50 * 1024 * 1024

/** The named files from the top level of a zip. ("deleted/reviews.csv" is not "reviews.csv".) */
async function unzip(buffer: ArrayBuffer): Promise<Map<string, string>> {
  const view = new DataView(buffer)
  const broken = () => new Error('That zip file couldn’t be read.')
  // The directory at the end of a zip says where everything in it is.
  let end = -1
  for (let i = buffer.byteLength - 22; i >= Math.max(0, buffer.byteLength - 22 - 0xffff); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      end = i
      break
    }
  }
  if (end < 0) throw broken()
  const found = new Map<string, string>()
  let at = view.getUint32(end + 16, true)
  for (let n = view.getUint16(end + 10, true); n > 0; n--) {
    if (view.getUint32(at, true) !== 0x02014b50) throw broken()
    const method = view.getUint16(at + 10, true)
    const size = view.getUint32(at + 20, true)
    const nameLength = view.getUint16(at + 28, true)
    const local = view.getUint32(at + 42, true)
    const name = new TextDecoder().decode(new Uint8Array(buffer, at + 46, nameLength))
    at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true)
    if (!WANTED.includes(name)) continue

    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true)
    const data = new Uint8Array(buffer, start, size)
    if (method === 0) found.set(name, new TextDecoder().decode(data))
    else if (method === 8) found.set(name, await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text())
    else throw broken()
  }
  return found
}

/** A CSV file as one object per row, keyed by the column names in its first line. Quoted cells may hold commas and line breaks. */
function readCsv(text: string): Record<string, string>[] {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  for (let i = text.charCodeAt(0) === 0xfeff ? 1 : 0; i < text.length; i++) {
    const c = text[i]
    if (quoted) {
      if (c !== '"') cell += c
      else if (text[i + 1] === '"') {
        cell += '"'
        i++
      } else quoted = false
    } else if (c === '"') quoted = true
    else if (c === ',') {
      row.push(cell)
      cell = ''
    } else if (c === '\n') {
      row.push(cell.replace(/\r$/, ''))
      rows.push(row)
      row = []
      cell = ''
    } else cell += c
  }
  if (cell || row.length > 0) rows.push([...row, cell])
  const [head = [], ...body] = rows
  return body.map((cells) => Object.fromEntries(head.map((column, i) => [column, cells[i] ?? ''])))
}

const yearOf = (text: string) => (/^\d{4}$/.test(text) ? Number(text) : null)
const ratingOf = (text: string) => {
  const n = Number(text)
  return n >= 0.5 && n <= 5 && Number.isInteger(n * 2) ? n : null
}
const keyOf = (row: Record<string, string>) => `${row.Name.toLowerCase()}|${row.Year}`

/** One entry per film: the latest review (an earlier one if the latest has no words), and the score as it stands now. */
function filmsFrom(reviews: Record<string, string>[], ratings: Record<string, string>[]): ExportFilm[] {
  const films = new Map<string, ExportFilm>()
  const when = (r: Record<string, string>) => r['Watched Date'] || r.Date || ''
  for (const row of [...reviews].sort((a, b) => when(a).localeCompare(when(b)))) {
    if (!row.Name) continue
    const had = films.get(keyOf(row))
    const words = (row.Review ?? '').trim()
    films.set(keyOf(row), {
      name: row.Name,
      year: yearOf(row.Year),
      rating: ratingOf(row.Rating) ?? had?.rating ?? null,
      review: words || had?.review || '',
      url: words || !had ? (row['Letterboxd URI'] ?? '') : had.url,
      watched: when(row),
    })
  }
  for (const row of ratings) {
    if (!row.Name) continue
    const had = films.get(keyOf(row))
    const rating = ratingOf(row.Rating)
    if (had) had.rating = rating ?? had.rating
    else films.set(keyOf(row), { name: row.Name, year: yearOf(row.Year), rating, review: '', url: row['Letterboxd URI'] ?? '', watched: '' })
  }
  return [...films.values()]
}

export async function readExport(files: File[]): Promise<Export> {
  const texts = new Map<string, string>()
  for (const file of files) {
    if (file.size > MAX_BYTES) throw new Error('That file is far bigger than an export should be.')
    if (/\.zip$/i.test(file.name)) {
      for (const [name, text] of await unzip(await file.arrayBuffer())) texts.set(name, text)
    } else if (/\.csv$/i.test(file.name)) {
      // Told apart by their columns, so a renamed copy still works.
      const text = await file.text()
      const head = text.slice(0, 300).split('\n')[0]
      if (/\bReview\b/.test(head)) texts.set('reviews.csv', text)
      else if (/\bRating\b/.test(head) && !/Watched Date/.test(head)) texts.set('ratings.csv', text)
    }
  }
  if (texts.size === 0) throw new Error('Choose the .zip Letterboxd gave you (or the reviews.csv and ratings.csv inside it).')
  const films = filmsFrom(readCsv(texts.get('reviews.csv') ?? ''), readCsv(texts.get('ratings.csv') ?? ''))
  if (films.length === 0) throw new Error('No films were found in that.')
  return { films, complete: texts.has('reviews.csv') && texts.has('ratings.csv') }
}

/** The films in parcels small enough to send one at a time. */
export function parcels(films: ExportFilm[]): ExportFilm[][] {
  const out: ExportFilm[][] = [[]]
  let size = 0
  for (const film of films) {
    const weight = film.review.length + film.name.length + 120
    // (Counted in characters, kept well under the site's limit in bytes.)
    if (out[out.length - 1].length >= 150 || (size > 0 && size + weight > 200_000)) {
      out.push([])
      size = 0
    }
    out[out.length - 1].push(film)
    size += weight
  }
  return out
}
