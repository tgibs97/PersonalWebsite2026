import { useRef, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react'
import { LoadingImage } from '../../os/Spinner'
import '../../styles/cases.css'

/*
 * The Shelf draws every item inside a model of its physical case, so a PS5 game looks like a PS5 case and a 4K film
 * like a 4K case. The model comes from the item's platform or format, and the "Steelbook" edition swaps it for a
 * metal tin. A real cover has the platform strip printed on it, so the case is just the plastic around the picture;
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
  generic: { id: 'generic', label: '', ratio: 0.75 },
} satisfies Record<string, CaseModel>

/** What can be chosen in the Shelf Manager. */
export const GAME_PLATFORMS = ['PS5', 'PS4', 'PS3', 'Xbox Series X', 'Xbox One', 'Xbox 360', 'Switch 2', 'Switch', 'Wii U', 'Wii', '3DS', 'PC'] as const
export const FILM_FORMATS = ['4K UHD', 'Blu-ray', 'DVD'] as const
export const EDITIONS = ['Standard', 'Steelbook', 'Collector’s Edition', 'Limited Edition', 'Slipcover'] as const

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
  return MODELS[PLATFORM_CASE[key] ?? 'generic']
}

export const coverUrl = (coverId: string) => `/api/shelf/covers/${coverId}`

const hueOf = (text: string) => [...text].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7) % 360

interface CaseProps {
  model: CaseModel
  title: string
  /** The picture's address. Without one the case shows the title on a coloured background. */
  cover?: string | null
  /** Draw the platform strip across the top: for a picture that is only artwork. (With no picture it is drawn anyway.) */
  band?: boolean
  /** How the picture sits in the case. 'cover' (the default) fills it and crops the overhang; 'stretch' squeezes or stretches the whole picture to fit. */
  fit?: Fit
  /** Where a filled picture is held, as percentages across and down (50, 0: centred across, top edge showing). */
  pos?: { x: number; y: number }
  /** Given, the picture can be dragged to move it, and this is told where it ended up. (Only the manager does.) */
  onPosition?: (x: number, y: number) => void
  /** Height in px. Left out, it takes --case-h from whatever it sits in (the shelf sets that). */
  height?: number
}

const clamp = (value: number) => Math.min(100, Math.max(0, value))

/** One case, drawn with the item's cover inside it. */
export function Case({ model, title, cover, band = false, fit = 'cover', pos = { x: 50, y: 0 }, onPosition, height }: CaseProps) {
  const style = { '--ratio': model.ratio, ...(height ? { '--case-h': `${height}px` } : {}) } as CSSProperties
  const showBand = model.label !== '' && (band || !cover)
  const art = useRef<HTMLSpanElement>(null)
  const pannable = !!onPosition && !!cover && fit === 'cover'

  /** Drag the picture: it follows the pointer, which means moving where it is held by a share of how far it overhangs. */
  function startPan(e: ReactPointerEvent<HTMLSpanElement>) {
    const box = art.current
    const img = box?.querySelector('img')
    if (!pannable || !box || !img || !img.naturalWidth || e.button !== 0) return
    e.preventDefault()
    box.setPointerCapture(e.pointerId)
    const scale = Math.max(box.clientWidth / img.naturalWidth, box.clientHeight / img.naturalHeight)
    // How far the picture overhangs the box, across and down (0 or less). Where it is held is a percentage of that.
    const overX = box.clientWidth - img.naturalWidth * scale
    const overY = box.clientHeight - img.naturalHeight * scale
    const from = { x: e.clientX, y: e.clientY, px: pos.x, py: pos.y }
    const move = (ev: PointerEvent) => {
      const x = overX < -1 ? from.px + ((ev.clientX - from.x) / overX) * 100 : from.px
      const y = overY < -1 ? from.py + ((ev.clientY - from.y) / overY) * 100 : from.py
      onPosition?.(Math.round(clamp(x)), Math.round(clamp(y)))
    }
    const end = () => {
      box.removeEventListener('pointermove', move)
      box.removeEventListener('pointerup', end)
      box.removeEventListener('pointercancel', end)
    }
    box.addEventListener('pointermove', move)
    box.addEventListener('pointerup', end)
    box.addEventListener('pointercancel', end)
  }
  return (
    <span className={`cs cs-${model.id}`} style={style} aria-hidden="true">
      <span className="cs-spine" />
      <span className="cs-face">
        {showBand && (
          <span className="cs-band">
            <span>{model.label}</span>
          </span>
        )}
        <span className={`cs-art${pannable ? ' pan' : ''}`} ref={art} onPointerDown={startPan} title={pannable ? 'Drag to move the picture' : undefined}>
          {cover ? (
            <LoadingImage src={cover} alt="" loading="lazy" decoding="async" draggable={false} style={{ objectFit: fit === 'stretch' ? 'fill' : 'cover', objectPosition: `${pos.x}% ${pos.y}%` }} />
          ) : (
            <span className="cs-noart" style={{ '--hue': hueOf(title) } as CSSProperties}>
              {title}
            </span>
          )}
        </span>
        <span className="cs-gloss" />
      </span>
    </span>
  )
}
