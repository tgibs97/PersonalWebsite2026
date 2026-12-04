import { useEffect, useRef, useState } from 'react'
import { Spinner } from '../../os/Spinner'
import { loadReader, type Reader } from './barcodeReader'

/*
 * The camera view under the Shelf Manager's barcode box: hold a box's barcode up to it and the number is read.
 * The camera is on only while this is on screen. Nothing it sees is sent or kept; the reading happens on the device.
 */

/** A breath between looks, so the page stays responsive. */
const BETWEEN_MS = 120
/** After this long with nothing read, say what tends to help. */
const HINT_AFTER_MS = 8000

function cameraProblem(err: unknown): string {
  const name = err instanceof Error ? err.name : ''
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'The camera wasn’t allowed. Allow it for this site in the browser’s settings, or type the number.'
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'No camera was found. Type the number instead.'
  if (name === 'NotReadableError') return 'The camera is busy, perhaps in another app. Close that and press Scan again.'
  return 'The camera couldn’t be started. Type the number instead.'
}

/** `onClose` is given the reason when the camera or the reader failed. */
export function BarcodeScanner({ onRead, onClose }: { onRead: (code: string) => void; onClose: (problem?: string) => void }) {
  const video = useRef<HTMLVideoElement>(null)
  const [looking, setLooking] = useState(false)
  const [stuck, setStuck] = useState(false)
  const latest = useRef({ onRead, onClose })
  useEffect(() => {
    latest.current = { onRead, onClose }
  })

  useEffect(() => {
    let over = false
    let stream: MediaStream | null = null
    let next = 0
    let hint = 0

    const stop = () => {
      over = true
      window.clearTimeout(next)
      window.clearTimeout(hint)
      stream?.getTracks().forEach((track) => track.stop())
    }
    const fail = (problem: string) => {
      if (over) return
      stop()
      latest.current.onClose(problem)
    }

    // Leaving for another app or tab puts the camera away.
    const onHidden = () => {
      if (document.visibilityState === 'hidden') latest.current.onClose()
    }
    document.addEventListener('visibilitychange', onHidden)

    async function start() {
      if (!navigator.mediaDevices?.getUserMedia) return fail(cameraProblem(null))
      // Fetched while the camera is starting.
      const reading: Promise<Reader | null> = loadReader().catch(() => null)
      try {
        // The back camera, with enough detail to make out thin bars.
        stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
        })
      } catch (err) {
        return fail(cameraProblem(err))
      }
      const view = video.current
      if (over || !view) return stream.getTracks().forEach((track) => track.stop())
      view.srcObject = stream
      view.play().catch(() => {})

      const reader = await reading
      if (over) return
      if (!reader) return fail('The barcode reader couldn’t be loaded. Check the connection and press Scan again.')
      setLooking(true)
      hint = window.setTimeout(() => setStuck(true), HINT_AFTER_MS)

      // A number counts once it has been read twice, which guards against a smudged picture being misread.
      let last = ''
      let failures = 0
      const look = async () => {
        if (over) return
        // The window was minimised: don't leave the camera running out of sight.
        if (view.getClientRects().length === 0) return latest.current.onClose()
        try {
          const code = view.videoWidth > 0 ? await reader(view) : null
          failures = 0
          if (over) return
          if (code && code === last) {
            stop()
            navigator.vibrate?.(80)
            return latest.current.onRead(code)
          }
          if (code) last = code
        } catch {
          // The odd bad frame is nothing; failing every time is.
          if (++failures >= 20) return fail('The barcode reader isn’t working on this device. Type the number instead.')
        }
        next = window.setTimeout(() => void look(), BETWEEN_MS)
      }
      void look()
    }
    void start()

    return () => {
      stop()
      document.removeEventListener('visibilitychange', onHidden)
    }
  }, [])

  return (
    <div className="sm-scanner">
      <div className="sm-viewfinder">
        <video ref={video} muted playsInline autoPlay aria-label="What the camera sees" />
        <i aria-hidden="true" />
      </div>
      <Spinner label={looking ? 'Looking for a barcode…' : 'Starting the camera…'} />
      <p className="sm-listing">
        {stuck
          ? 'Still looking. Hold the box flat, a little further off so the bars are sharp, and tilt it to lose any glare.'
          : 'Point the camera at the barcode on the box.'}
      </p>
    </div>
  )
}
