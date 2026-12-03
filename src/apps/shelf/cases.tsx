import { useRef, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react'
import { LoadingImage } from '../../os/Spinner'
import '../../styles/cases.css'

/*
 * The Shelf draws every item inside a model of its physical case, so a PS5 game looks like a PS5 case and a 4K film
 * like a 4K case. The model comes from the item's platform or format; the "Steelbook" edition swaps it for a metal
 * tin, and the "Criterion Collection" edition for a clear case with Criterion's logo and side tab. A real cover has the platform strip printed on it, so the case is just the plastic around the picture;
 * the strip is drawn by the case only when the picture is artwork without one (a film poster) or there is no picture. To add a case: give it a row in MODELS, name its look in src/styles/cases.css (.cs-<id>), and
 * list the platform or format it is for in PLATFORM_CASE (and in GAME_PLATFORMS or FILM_FORMATS so it can be picked).
 */

export type Kind = 'game' | 'film'

/** How a cover sits in its case: 'cover' fills it, cropping what overhangs; 'stretch' squeezes or stretches the whole picture to fit. */
export type Fit = 'cover' | 'stretch'

export interface CaseModel {
  id: string
  /** The words on the band across the top (capitals are added by the stylesheet). */
  label: string
  /** Width divided by height of the front of the case. */
  ratio: number
}

const MODELS = {
  ps5: { id: 'ps5', label: 'PS5', ratio: 0.79 },
  ps4: { id: 'ps4', label: 'PS4', ratio: 0.79 },
  ps3: { id: 'ps3', label: 'PS3', ratio: 0.79 },
  'xbox-series': { id: 'xbox-series', label: 'Xbox Series X', ratio: 0.79 },
  'xbox-one': { id: 'xbox-one', label: 'Xbox One', ratio: 0.79 },
  'xbox-360': { id: 'xbox-360', label: 'Xbox 360', ratio: 0.71 },
  switch: { id: 'switch', label: 'Switch', ratio: 0.62 },
  switch2: { id: 'switch2', label: 'Switch 2', ratio: 0.62 },
  'wii-u': { id: 'wii-u', label: 'Wii U', ratio: 0.79 },
  wii: { id: 'wii', label: 'Wii', ratio: 0.71 },
  '3ds': { id: '3ds', label: '3DS', ratio: 0.86 },
  pc: { id: 'pc', label: 'PC', ratio: 0.71 },
  bluray: { id: 'bluray', label: 'Blu-ray', ratio: 0.79 },
  uhd: { id: 'uhd', label: '4K Ultra HD', ratio: 0.79 },
  dvd: { id: 'dvd', label: 'DVD', ratio: 0.71 },
  steelbook: { id: 'steelbook', label: 'Steelbook', ratio: 0.79 },
  criterion: { id: 'criterion', label: 'The Criterion Collection', ratio: 0.79 },
  generic: { id: 'generic', label: '', ratio: 0.75 },
} satisfies Record<string, CaseModel>

/** What can be chosen in the Shelf Manager. */
export const GAME_PLATFORMS = ['PS5', 'PS4', 'PS3', 'Xbox Series X', 'Xbox One', 'Xbox 360', 'Switch 2', 'Switch', 'Wii U', 'Wii', '3DS', 'PC'] as const
export const FILM_FORMATS = ['4K UHD', 'Blu-ray', 'DVD'] as const
export const EDITIONS = ['Standard', 'Steelbook', 'Criterion Collection', 'Collector’s Edition', 'Limited Edition', 'Slipcover'] as const

export const isCriterion = (edition: string) => /criterion/i.test(edition)

/** The editions on offer: Criterion only releases films. */
export const editionsFor = (kind: Kind): readonly string[] => (kind === 'film' ? EDITIONS : EDITIONS.filter((e) => !isCriterion(e)))

export const platformsFor = (kind: Kind): readonly string[] => (kind === 'game' ? GAME_PLATFORMS : FILM_FORMATS)

/** Platform or format (as letters and digits only, lower case) to its case. Spelled-out names work too. */
const PLATFORM_CASE: Record<string, keyof typeof MODELS> = {
  ps5: 'ps5',
  playstation5: 'ps5',
  ps4: 'ps4',
  playstation4: 'ps4',
  ps3: 'ps3',
  playstation3: 'ps3',
  xboxseriesx: 'xbox-series',
  xboxseriess: 'xbox-series',
  xboxseries: 'xbox-series',
  xboxone: 'xbox-one',
  xbox360: 'xbox-360',
  switch: 'switch',
  nintendoswitch: 'switch',
  switch2: 'switch2',
  nintendoswitch2: 'switch2',
  wiiu: 'wii-u',
  wii: 'wii',
  '3ds': '3ds',
  nintendo3ds: '3ds',
  pc: 'pc',
  '4kuhd': 'uhd',
  '4k': 'uhd',
  uhd: 'uhd',
  '4kultrahd': 'uhd',
  ultrahd: 'uhd',
  bluray: 'bluray',
  bd: 'bluray',
  dvd: 'dvd',
}

/** The case for an item. Anything unrecognised gets a plain case, so a new platform never breaks the shelf. */
export function caseOf(platform: string, edition: string): CaseModel {
  if (/steel/i.test(edition)) return MODELS.steelbook
  const key = platform.toLowerCase().replace(/[^a-z0-9]/g, '')
  const usual = MODELS[PLATFORM_CASE[key] ?? 'generic']
  if (!isCriterion(edition)) return usual
  // Criterion's DVDs are in DVD-shaped cases; everything else is the Blu-ray shape.
  return usual.id === 'dvd' ? { ...MODELS.criterion, ratio: usual.ratio } : MODELS.criterion
}

export const coverUrl = (coverId: string) => `/api/shelf/covers/${coverId}`

export const hueOf = (text: string) => [...text].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7) % 360

/** What a box set adds to a case: how many films it holds (thicker for more) and its side. */
export interface Box {
  count: number
  /** The side's colour as #rrggbb, or '' to choose one from the format. */
  color: string
  title: string
  /** A Criterion set: it carries their logo. (A box keeps its format's model, so this has to be said.) */
  criterion?: boolean
}

/** How thick a box set is, counted in single cases: two titles (or fewer) make it 1.5, and each one after adds a quarter. */
export const thickness = (count: number) => 1.5 + 0.25 * Math.max(0, count - 2)

/** A box set's side as a share of its height. (A single case's spine is 0.128 of its height.) */
export const depthRatio = (count: number) => 0.128 * thickness(count)

/** Longer names than this run down the side in two columns, as they do on real boxes. */
const LONG_TITLE = 22

/**
 * The side's lettering, as a share of the height: full size for a short name, smaller the longer it is, so the whole
 * name fits down the side. (Only a very long one is cut off.)
 */
const sideTitleSize = (title: string) =>
  title.length > LONG_TITLE ? Math.max(0.036, Math.min(0.056, 1.9 / title.length)) : Math.max(0.048, Math.min(0.072, 1.05 / Math.max(title.length, 1)))

/** Criterion's "C": a thick ring with a wedge missing on the right. */
export function CriterionC({ x, y, r }: { x: number; y: number; r: number }) {
  const around = 2 * Math.PI * r
  return <circle cx={x} cy={y} r={r} fill="none" stroke="currentColor" strokeWidth={r * 0.9} strokeDasharray={`${(around * 295) / 360} ${(around * 65) / 360}`} transform={`rotate(40 ${x} ${y})`} />
}

/**
 * What a Criterion front cover carries, for a picture that is only artwork: the "C" at the top left, and a tab on the
 * left edge with the film's year above the collection's name. Measured off real covers, on a front 75 wide and 100 high.
 */
function CriterionMarks({ year }: { year?: number | null }) {
  return (
    <svg className="cs-crit" viewBox="0 0 75 100" preserveAspectRatio="xMinYMin meet">
      <g className="cs-crit-logo">
        <CriterionC x={8.9} y={9.5} r={2.9} />
      </g>
      <g className="cs-crit-tab">
        {year ? (
          <>
            <rect x="0" y="54.8" width="5.4" height="5.5" />
            <text transform="translate(2.7 57.55) rotate(90)" textLength="4.4" lengthAdjust="spacingAndGlyphs" fontSize="2.3">
              {year}
            </text>
          </>
        ) : null}
        <rect x="0" y="61.4" width="5.4" height="30.8" />
        <text transform="translate(2.7 76.8) rotate(90)" textLength="28" lengthAdjust="spacingAndGlyphs" fontSize="2.7">
          THE CRITERION COLLECTION
        </text>
      </g>
    </svg>
  )
}

/** The model an item is drawn in. A box set takes its format's colours whatever its edition says. */
export const modelFor = (platform: string, edition: string, boxset: boolean) => caseOf(platform, boxset ? '' : edition)

const SIDE_COLORS: Record<string, string> = {
  uhd: '#111114',
  bluray: '#0a3d86',
  dvd: '#1c1c20',
  ps5: '#0a55b5',
  ps4: '#0b3f8c',
  switch: '#c20010',
  switch2: '#b50d22',
  'xbox-series': '#0f6d0f',
  'xbox-one': '#0f6d0f',
  'xbox-360': '#4c9a2c',
}

export const sideColorFor = (model: CaseModel, chosen: string) => (/^#[0-9a-f]{6}$/i.test(chosen) ? chosen : (SIDE_COLORS[model.id] ?? '#2b2b30'))

/** White or black lettering, whichever reads on that colour. */
export const inkOn = (color: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16))
  return 0.299 * r + 0.587 * g + 0.114 * b > 150 ? '#111' : '#fff'
}

interface CaseProps {
  model: CaseModel
  title: string
  /** The picture's address. Without one the case shows the title on a coloured background. */
  cover?: string | null
  /** Draw the platform strip across the top: for a picture that is only artwork. (With no picture it is drawn anyway.) */
  band?: boolean
  /** How the picture sits in the case. 'cover' (the default) fills it and crops the overhang; 'stretch' squeezes or stretches the whole picture to fit. */
  fit?: Fit
  /** Where a cropped or zoomed picture is held, as percentages across and down (50, 0: centred across, top edge showing). */
  pos?: { x: number; y: number }
  /** How far the picture is zoomed in, percent (100 = not at all). */
  zoom?: number
  /** Given, it is drawn as a box set: a thick box with a side. */
  box?: Box
  /** The release year, which a Criterion cover shows on its tab. */
  year?: number | null
  /** Given, the picture can be dragged to move it, and this is told where it ended up. (Only the manager does.) */
  onPosition?: (x: number, y: number) => void
  /** Height in px. Left out, it takes --case-h from whatever it sits in (the shelf sets that). */
  height?: number
}

const clamp = (value: number) => Math.min(100, Math.max(0, value))

/** One case (or box set), drawn with the item's cover inside it. */
export function Case({ model, title, cover, band = false, fit = 'cover', pos = { x: 50, y: 0 }, zoom = 100, box, year, onPosition, height }: CaseProps) {
  const style = { '--ratio': model.ratio, ...(height ? { '--case-h': `${height}px` } : {}) } as CSSProperties
  const showBand = model.label !== '' && (band || !cover)
  const criterion = model.id === 'criterion' || !!box?.criterion
  const art = useRef<HTMLSpanElement>(null)
  const scaled = zoom / 100
  const pannable = !!onPosition && !!cover && (fit === 'cover' || zoom > 100)

  /** Drag the picture: it follows the pointer, which means moving where it is held by a share of how far it overhangs. */
  function startPan(e: ReactPointerEvent<HTMLSpanElement>) {
    const frame = art.current
    const img = frame?.querySelector('img')
    if (!pannable || !frame || !img || !img.naturalWidth || e.button !== 0) return
    e.preventDefault()
    frame.setPointerCapture(e.pointerId)
    // The picture's size as drawn: filling the frame (or stretched to it), then zoomed.
    const fill = Math.max(frame.clientWidth / img.naturalWidth, frame.clientHeight / img.naturalHeight)
    const drawnW = (fit === 'stretch' ? frame.clientWidth : img.naturalWidth * fill) * scaled
    const drawnH = (fit === 'stretch' ? frame.clientHeight : img.naturalHeight * fill) * scaled
    // How far it overhangs, across and down (0 or less). Where it is held is a percentage of that.
    const overX = frame.clientWidth - drawnW
    const overY = frame.clientHeight - drawnH
    const from = { x: e.clientX, y: e.clientY, px: pos.x, py: pos.y }
    const move = (ev: PointerEvent) => {
      const x = overX < -1 ? from.px + ((ev.clientX - from.x) / overX) * 100 : from.px
      const y = overY < -1 ? from.py + ((ev.clientY - from.y) / overY) * 100 : from.py
      onPosition?.(Math.round(clamp(x)), Math.round(clamp(y)))
    }
    const end = () => {
      frame.removeEventListener('pointermove', move)
      frame.removeEventListener('pointerup', end)
      frame.removeEventListener('pointercancel', end)
    }
    frame.addEventListener('pointermove', move)
    frame.addEventListener('pointerup', end)
    frame.addEventListener('pointercancel', end)
  }

  const held = `${pos.x}% ${pos.y}%`
  const face = (
    <span className="cs-face">
      {showBand && !criterion && (
        <span className="cs-band">
          <span>{model.label}</span>
        </span>
      )}
      <span className={`cs-art${pannable ? ' pan' : ''}`} ref={art} onPointerDown={startPan} title={pannable ? 'Drag to move the picture' : undefined}>
        {cover ? (
          <LoadingImage
            src={cover}
            alt=""
            loading="lazy"
            decoding="async"
            draggable={false}
            style={{ objectFit: fit === 'stretch' ? 'fill' : 'cover', objectPosition: held, ...(zoom > 100 ? { transform: `scale(${scaled})`, transformOrigin: held } : {}) }}
          />
        ) : (
          <span className="cs-noart" style={{ '--hue': hueOf(title) } as CSSProperties}>
            {title}
          </span>
        )}
        {showBand && criterion && <CriterionMarks year={year} />}
      </span>
      <span className="cs-gloss" />
    </span>
  )

  if (box) {
    const color = sideColorFor(model, box.color)
    return (
      <span className="cs-boxset" style={{ ...style, '--depth': depthRatio(box.count), '--side': color, '--ink': inkOn(color), '--title': sideTitleSize(box.title) } as CSSProperties} aria-hidden="true">
        <span className="cs-side">
          {criterion && (
            <svg className="cs-side-logo" viewBox="0 0 10 10">
              <CriterionC x={5} y={5} r={3.3} />
            </svg>
          )}
          <span className={`cs-side-title${box.title.length > LONG_TITLE ? ' long' : ''}`}>{box.title}</span>
          {model.label && <span className="cs-side-format">{model.label}</span>}
        </span>
        <span className={`cs cs-${model.id} cs-front`}>{face}</span>
      </span>
    )
  }

  return (
    <span className={`cs cs-${model.id}`} style={style} aria-hidden="true">
      <span className="cs-spine" />
      {face}
    </span>
  )
}
