import { readListing } from './barcode-title'
import { lookupBarcode, type BarcodeAnswer } from './shelf-sources'

/*
 * What a barcode is, for the Shelf Manager: which items already carry it, and what the release is. Answers are kept
 * (barcode_titles) so the lookup service, whose free allowance is small and shared, is asked once per barcode.
 */

/** How long "not known" is believed before asking again: the service adds products all the time. */
const UNKNOWN_KEPT_MS = 30 * 24 * 3600 * 1000

interface Owned {
  id: string
  title: string
  platform: string
  edition: string
}

export async function aboutBarcode(env: Env, code: string) {
  const { results: owned } = await env.DB.prepare('SELECT id, title, platform, edition FROM shelf_items WHERE barcode = ? ORDER BY title COLLATE NOCASE LIMIT 10')
    .bind(code)
    .all<Owned>()

  const kept = await env.DB.prepare('SELECT title, brand, looked_at FROM barcode_titles WHERE barcode = ?').bind(code).first<{ title: string; brand: string; looked_at: number }>()
  const remembered = !!kept && (kept.title !== '' || Date.now() - kept.looked_at < UNKNOWN_KEPT_MS)

  let answer: BarcodeAnswer
  if (kept && remembered) {
    answer = kept.title ? { outcome: 'found', title: kept.title, brand: kept.brand, left: null } : { outcome: 'unknown', left: null }
  } else {
    answer = await lookupBarcode(env, code)
    // So the logs show which way lookups go, and how often the site is turned away.
    console.log(JSON.stringify({ message: 'shelf: barcode lookup', outcome: answer.outcome, left: answer.left, via: answer.via, homeStatus: answer.homeStatus }))
    // Only a real answer is kept: being turned away, or a fault, says nothing about the barcode.
    if (answer.outcome === 'found' || answer.outcome === 'unknown') {
      await env.DB.prepare('INSERT OR REPLACE INTO barcode_titles (barcode, title, brand, looked_at) VALUES (?1, ?2, ?3, ?4)')
        .bind(code, answer.outcome === 'found' ? answer.title : '', answer.outcome === 'found' ? answer.brand : '', Date.now())
        .run()
    }
  }

  return { code, ...answer, remembered, owned, read: answer.outcome === 'found' ? readListing(answer.title, answer.brand) : null }
}
