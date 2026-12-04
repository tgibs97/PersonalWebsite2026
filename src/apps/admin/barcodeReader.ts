import wasmUrl from 'zxing-wasm/reader/zxing_reader.wasm?url'

/*
 * Reading the barcode in a camera picture, for BarcodeScanner.tsx. Android's Chrome can do this by itself
 * (BarcodeDetector). iPhones and desktop Windows can't, so for them the zxing-wasm library is fetched the first time
 * it is needed. Its .wasm file is served by this site: left alone, the library would fetch it from a public CDN.
 */

/** Looks at the picture the camera is showing now: the barcode's digits, or null if none can be read. */
export type Reader = (video: HTMLVideoElement) => Promise<string | null>

interface Detector {
  detect(source: CanvasImageSource): Promise<{ rawValue: string }[]>
}
interface DetectorClass {
  new (options: { formats: string[] }): Detector
  getSupportedFormats(): Promise<string[]>
}

/** The two kinds printed on game and film boxes: American (12 digits) and European (13). */
const BUILT_IN_FORMATS = ['ean_13', 'upc_a']

const isBarcode = (text: string) => /^\d{12,13}$/.test(text)

/** The browser's own reader, where it has one that knows both kinds. */
async function builtIn(): Promise<Reader | null> {
  const Native = (window as unknown as { BarcodeDetector?: DetectorClass }).BarcodeDetector
  if (!Native) return null
  try {
    const supported = await Native.getSupportedFormats()
    if (!BUILT_IN_FORMATS.every((format) => supported.includes(format))) return null
    const detector = new Native({ formats: BUILT_IN_FORMATS })
    return async (video) => (await detector.detect(video)).map((found) => found.rawValue).find(isBarcode) ?? null
  } catch {
    return null
  }
}

async function fromLibrary(): Promise<Reader> {
  const zxing = await import('zxing-wasm/reader')
  try {
    await zxing.prepareZXingModule({
      overrides: { locateFile: (path: string, prefix: string) => (path.endsWith('.wasm') ? wasmUrl : prefix + path) },
      fireImmediately: true,
    })
  } catch (err) {
    // Forget the failure, so the next try fetches it again.
    zxing.purgeZXingModule()
    throw err
  }
  const canvas = document.createElement('canvas')
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) throw new Error('No canvas to read from')
  return async (video) => {
    canvas.width = video.videoWidth
    canvas.height = video.videoHeight
    context.drawImage(video, 0, 0)
    const picture = context.getImageData(0, 0, canvas.width, canvas.height)
    const found = await zxing.readBarcodes(picture, { formats: ['EAN13', 'UPCA'], maxNumberOfSymbols: 1 })
    return found.map((result) => result.text).find(isBarcode) ?? null
  }
}

let loading: Promise<Reader> | null = null

export function loadReader(): Promise<Reader> {
  loading ??= builtIn()
    .then((reader) => reader ?? fromLibrary())
    .catch((err: unknown) => {
      loading = null
      throw err
    })
  return loading
}
