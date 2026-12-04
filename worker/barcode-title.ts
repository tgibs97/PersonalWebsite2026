/*
 * What a barcode lookup's listing title says about a release. A listing is written to sell the thing, for example
 * "Back to the Future 40th Anniversary (Steelbook) (4K Ultra HD + Blu-ray + Digital Copy)  Comedy  Universal", so this
 * pulls out the format or platform, the edition and whether it is a set, and leaves a title fit to search with.
 * Everything it says is a starting point that Trent checks. Kept free of Cloudflare imports so it can be tested alone.
 */

export interface ListingRead {
  /** null when the listing doesn't say enough to tell. */
  kind: 'game' | 'film' | null
  /** One of the manager's platforms or formats (see src/apps/shelf/cases.tsx), or '' if the listing doesn't say. */
  platform: string
  /** One of the manager's editions, or '' for none mentioned. */
  edition: string
  boxset: boolean
  title: string
  /** Shorter forms of the title, to search with if the whole of it finds nothing. */
  also: string[]
  year: number | null
}

const CONSOLES: [RegExp, string][] = [
  [/\bswitch 2\b/i, 'Switch 2'],
  [/\bnintendo switch\b|[-–([]\s*switch\b/i, 'Switch'],
  [/\bplaystation ?5\b|\bps5\b/i, 'PS5'],
  [/\bplaystation ?4\b|\bps4\b/i, 'PS4'],
  [/\bplaystation ?3\b|\bps3\b/i, 'PS3'],
  [/\bxbox series\b/i, 'Xbox Series X'],
  [/\bxbox one\b/i, 'Xbox One'],
  [/\bxbox ?360\b/i, 'Xbox 360'],
  [/\bwii ?u\b/i, 'Wii U'],
  [/\bwii\b/i, 'Wii'],
  [/\b3ds\b/i, '3DS'],
  [/\bpc[- ]dvd\b|[-–([]\s*pc\b/i, 'PC'],
]

/** A bracket holding any of these is about the release, not part of the name. ("(500) Days of Summer" is kept.) */
const ABOUT_RELEASE =
  /4k|uhd|ultra ?hd|blu-?ray|\bdvd\b|digital|steel ?book|edition|anniversary|gift ?set|combo|criterion|playstation|\bps[345]\b|xbox|switch|\bwii\b|\b3ds\b|\bpc\b|\bcode\b|wide ?screen|full ?screen|region|slip ?cover|collection|remaster|restored|unrated|import|\b(?:19|20)\d\d\b/i

/** A console named after the title, as in "Resident Evil 3 - PlayStation 5". */
const CONSOLE_TAIL =
  /(?<=[^\s\-–,|:])(?:\s*[-–,|:]\s*|\s+)(?:for\s+)?(?:nintendo switch(?: 2)?|switch 2|(?:sony )?playstation ?[345]|ps[345]|(?:microsoft )?xbox (?:series x(?:\s*[|/&]\s*s)?|series s|one|360)|nintendo 3ds|nintendo wii(?: ?u)?)(?![\w]).*$/i
/** The short names are also ordinary words ("Mario Kart Wii"), so they only go when set off by punctuation. */
const SHORT_CONSOLE_TAIL = /\s*[-–,|]\s*(?:switch|wii(?: ?u)?|3ds|pc(?:[- ]dvd)?)$/i
const FORMAT_TAIL = /(?<=\S)\s*[-–,|:+/]?\s*\b(?:4k(?:\s*ultra)?(?:\s*hd|\s*uhd)?|ultra[- ]?hd|uhd|blu-?ray|dvd|steel ?book|digital (?:copy|code|hd))\b.*$/i

const ORDINALS = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth']

const trim = (text: string) => text.replace(/\s+/g, ' ').replace(/^[\s\-–:,|+/]+|[\s\-–:,|+/]+$/g, '')

function titleOf(listing: string, film: boolean, boxset: boolean): string {
  let title = listing.replace(/\s+/g, ' ').trim()
  // Cut at the first bracket about the release: whatever follows it (more brackets, a genre, the studio) goes too.
  for (const bracket of title.matchAll(/[([]([^()[\]]*)[)\]]/g)) {
    if (!ABOUT_RELEASE.test(bracket[1])) continue
    const before = trim(title.slice(0, bracket.index))
    title = before || title.replace(/[([][^()[\]]*[)\]]/g, ' ')
    break
  }
  title = title
    .replace(CONSOLE_TAIL, '')
    .replace(SHORT_CONSOLE_TAIL, '')
    .replace(FORMAT_TAIL, '')
    // TV: "The Complete Second Season" is searched for as "Season 2".
    .replace(/[:\-–,]?\s*\b(?:the )?complete (first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth) season\b/i, (_, n: string) => ` Season ${ORDINALS.indexOf(n.toLowerCase()) + 1}`)
    .replace(/[:\-–,]?\s*\b(?:the )?complete series\b/i, '')
    .replace(/\b(?:the )?\d{1,3}(?:st|nd|rd|th)[- ]anniversary(?:\s+(?:limited|collector[’']?s|special|deluxe|ultimate))?(?:\s+edition)?\b/gi, '')
    .replace(/\b(?:limited|collector[’']?s|special|deluxe|anniversary|standard|launch|day ?(?:one|1)) edition\b/gi, '')
    .replace(/\b(?:the )?(?:ultimate |complete )?\d+[- ](?:movie|film)s? collection\b/gi, '')
    .replace(/\b(?:double|triple) feature\b|\bgift ?set\b|\bbox(?:ed)? ?set\b|\bsteel ?book\b/gi, '')
  title = trim(title)
  if (film) {
    // An author's name in front is not part of the film's title where it is searched for.
    title = title.replace(/^dr\.? seuss(?:[’']s?)?\s+/i, '')
    if (boxset) title = trim(title.replace(/\s+\d\s*(?:,\s*\d\s*)*(?:&|and)\s*\d$/i, '').replace(/\s+(?:trilogy|quadrilogy|anthology|collection)$/i, ''))
  }
  return (title || trim(listing)).slice(0, 150)
}

export function readListing(listing: string, brand = ''): ListingRead {
  const console = CONSOLES.find(([pattern]) => pattern.test(listing))?.[1] ?? ''
  const format = /\b4k\b|\buhd\b|ultra[- ]?hd/i.test(listing) ? '4K UHD' : /blu-?ray|\bbd\b/i.test(listing) ? 'Blu-ray' : /\bdvd\b/i.test(listing) ? 'DVD' : ''
  const everything = `${listing} ${brand}`
  const criterion = /criterion/i.test(everything)
  const kind = console ? 'game' : format || criterion || /steel ?book/i.test(listing) ? 'film' : null
  const film = kind !== 'game'

  const edition = /steel ?book/i.test(listing)
    ? 'Steelbook'
    : film && criterion
      ? 'Criterion Collection'
      : /collector[’']?s edition/i.test(listing)
        ? 'Collector’s Edition'
        : /limited edition/i.test(listing)
          ? 'Limited Edition'
          : /slip ?cover/i.test(listing)
            ? 'Slipcover'
            : ''

  // A game "collection" is one ordinary case, so only films are boxed.
  const boxset =
    film &&
    /\b(?:trilogy|quadrilogy|anthology|collection|box(?:ed)? ?set|gift ?set|double feature|triple feature|complete series)\b|\b\d+[- ](?:movie|film)s?\b|\b1\s*&\s*2\b|\b\d\s*,\s*\d\s*(?:,\s*\d\s*)*(?:&|and)\s*\d\b/i.test(
      listing.replace(/criterion collection/gi, ''),
    )

  const title = titleOf(listing, film, boxset)
  const also = [title.split(/\s*:\s*/)[0], title.replace(/\s+season \d+$/i, '')].filter((t, i, all) => t.length > 2 && t !== title && all.indexOf(t) === i)
  const year = Number(/[([]\s*((?:19|20)\d\d)\s*[)\]]/.exec(listing)?.[1] ?? 0)

  return { kind, platform: kind === 'game' ? console : format, edition, boxset, title, also, year: year || null }
}
