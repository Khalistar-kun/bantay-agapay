"use client"

import { useEffect, useRef, useState } from "react"

interface FaceDetectionProps {
  onSuccess: (photoDataUrl: string) => void
  onError: (message: string) => void
}
interface Progress {
  phase: string
  ready: boolean
  message: string
  percent: number
}
interface ScannerSession {
  stop: () => void
  ready: Promise<void>
  isReady: () => boolean
}
interface CountdownSession {
  update: (valid: boolean) => void
  dispose: () => void
  cancel: () => void
}
interface ScannerApi {
  createCountdown: (callbacks: { isStillValid: () => boolean; onTick: (seconds: number) => void; onComplete: () => void }) => CountdownSession
  start: (
    video: HTMLVideoElement,
    options: { onProgress: (progress: Progress) => void; onError: (error: Error) => void }
  ) => ScannerSession
}
declare global {
  interface Window { BantayFaceScan?: ScannerApi }
}

let scannerScriptPromise: Promise<ScannerApi> | null = null
function loadScanner(): Promise<ScannerApi> {
  if (typeof window === "undefined") return Promise.reject(new Error("Camera requires a browser."))
  if (window.BantayFaceScan) return Promise.resolve(window.BantayFaceScan)
  if (!scannerScriptPromise) {
    scannerScriptPromise = new Promise<ScannerApi>((resolve, reject) => {
      const element = document.createElement("script")
      element.src = "/client-demo/face-scanner.js"
      element.async = true
      element.onload = () => window.BantayFaceScan
        ? resolve(window.BantayFaceScan)
        : reject(new Error("Face scanner was not initialized."))
      element.onerror = () => reject(new Error("Face scanner script could not load."))
      document.head.appendChild(element)
    }).catch((error) => { scannerScriptPromise = null; throw error })
  }
  return scannerScriptPromise
}

export function FaceDetection({ onSuccess, onError }: FaceDetectionProps) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const sessionRef = useRef<ScannerSession | null>(null)
  const countdownRef = useRef<CountdownSession | null>(null)
  const captureRef = useRef<(reviewOnly: boolean) => void>(() => {})
  const callbacksRef = useRef({ onSuccess, onError })
  callbacksRef.current = { onSuccess, onError }
  const [retryCount, setRetryCount] = useState(0)
  const [loading, setLoading] = useState(true)
  const [message, setMessage] = useState("Requesting camera permission…")
  const [ready, setReady] = useState(false)
  const [percent, setPercent] = useState(0)
  const [countdown, setCountdown] = useState(0)
  const [cameraAvailable, setCameraAvailable] = useState(false)
  const [capturedPhoto, setCapturedPhoto] = useState("")
  const [manualReview, setManualReview] = useState(false)
  const [scannerFailed, setScannerFailed] = useState(false)

  useEffect(() => {
    let disposed = false
    const onHidden = () => { if (document.hidden) countdownRef.current?.update(false) }
    document.addEventListener('visibilitychange', onHidden)
    const start = async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) {
          throw new Error("Camera is unavailable. Use the photo upload for manual security review.")
        }
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: "user", width: { ideal: 640 }, height: { ideal: 480 } }, audio: false,
        })
        if (disposed) { stream.getTracks().forEach((track) => track.stop()); return }
        streamRef.current = stream
        const video = videoRef.current
        if (!video) throw new Error("Video preview is unavailable.")
        video.srcObject = stream
        await video.play()
        if (disposed) return
        setCameraAvailable(true)
        // Bring the camera frame and the instruction under it fully into view (beta: prompt was missed).
        stageRef.current?.scrollIntoView({ behavior: "smooth", block: "center" })
        setMessage("Loading on-device face scanner…")
        const scanner = await loadScanner()
        if (disposed) return
        const countdownSession = scanner.createCountdown({
          isStillValid: () => !disposed && !document.hidden && !!sessionRef.current?.isReady(),
          onTick: (seconds) => { if (!disposed) setCountdown(seconds) },
          onComplete: () => {
            if (!disposed && !document.hidden && sessionRef.current?.isReady()) captureRef.current(false)
          },
        })
        countdownRef.current = countdownSession
        const session = scanner.start(video, {
          onProgress: (progress) => {
            if (!disposed) {
              setMessage(progress.message)
              setReady(progress.ready)
              setPercent(progress.percent)
              countdownRef.current?.update(progress.ready && !document.hidden)
            }
          },
          onError: (error) => {
            if (!disposed) {
              countdownRef.current?.update(false)
              setScannerFailed(true)
              setMessage(error.message)
            }
          },
        })
        sessionRef.current = session
        await session.ready
      } catch (error) {
        if (disposed) return
        const text = error instanceof Error ? error.message : "Could not start face scan."
        setScannerFailed(true)
        setMessage(text + " You can submit a photo for manual guard review.")
        callbacksRef.current.onError(text)
      } finally {
        if (!disposed) setLoading(false)
      }
    }
    void start()
    return () => {
      disposed = true
      document.removeEventListener('visibilitychange', onHidden)
      countdownRef.current?.dispose()
      countdownRef.current = null
      sessionRef.current?.stop()
      sessionRef.current = null
      streamRef.current?.getTracks().forEach((track) => track.stop())
      streamRef.current = null
    }
  }, [retryCount])

  const capture = (reviewOnly: boolean) => {
    const video = videoRef.current
    if (!video || !video.videoWidth || (!reviewOnly && !sessionRef.current?.isReady())) {
      setMessage("Finish the face-motion prompts before capturing, or choose manual security review.")
      return
    }
    const canvas = document.createElement("canvas")
    canvas.width = 480
    canvas.height = 480
    const context = canvas.getContext("2d")
    if (!context) { setMessage("Camera capture is unavailable."); return }
    const side = Math.min(video.videoWidth, video.videoHeight)
    // What you see is what you submit: the live preview is mirrored like a selfie, so the captured photo is
    // mirrored the same way. The review image and the saved photo are identical to the preview the visitor trusted.
    context.translate(canvas.width, 0)
    context.scale(-1, 1)
    context.drawImage(video, (video.videoWidth-side)/2, (video.videoHeight-side)/2,
      side, side, 0, 0, canvas.width, canvas.height)
    countdownRef.current?.dispose()
    countdownRef.current = null
    setCountdown(0)
    setCapturedPhoto(canvas.toDataURL("image/jpeg", 0.78))
    setManualReview(reviewOnly)
    sessionRef.current?.stop()
    streamRef.current?.getTracks().forEach((track) => track.stop())
    setMessage(reviewOnly
      ? "Photo captured for manual security review. No face-motion check was completed."
      : "Face-motion prompts completed. Review your photo; identity is checked by security.")
  }

  captureRef.current = capture

  const upload = async (file?: File) => {
    if (!file) return
    if (!file.type.startsWith("image/") || file.size > 8_000_000) {
      setMessage("Select an image file smaller than 8 MB.")
      return
    }
    const url = URL.createObjectURL(file)
    try {
      // Phone photos often store rotation in EXIF. Decode with the orientation applied so a
      // portrait selfie is not saved sideways or upside down (beta #1).
      let source: CanvasImageSource, width: number, height: number
      if (typeof createImageBitmap === "function") {
        const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" })
        source = bitmap; width = bitmap.width; height = bitmap.height
      } else {
        const image = new Image()
        image.style.imageOrientation = "from-image"
        image.src = url
        await image.decode()
        source = image; width = image.naturalWidth; height = image.naturalHeight
      }
      const canvas = document.createElement("canvas")
      canvas.width = 480
      canvas.height = 480
      const ctx = canvas.getContext("2d")
      if (!ctx) throw new Error("Image conversion failed.")
      const side = Math.min(width, height)
      ctx.drawImage(source, (width-side)/2, (height-side)/2, side, side, 0, 0, 480, 480)
      countdownRef.current?.dispose()
      countdownRef.current = null
      setCountdown(0)
      setCapturedPhoto(canvas.toDataURL("image/jpeg", 0.78))
      setManualReview(true)
      sessionRef.current?.stop()
      streamRef.current?.getTracks().forEach((track) => track.stop())
      setMessage("Uploaded photo requires manual guard review; no live scan was performed.")
    } catch {
      setMessage("The selected image could not be opened.")
    } finally {
      URL.revokeObjectURL(url)
    }
  }

  const retake = () => {
    setCapturedPhoto("")
    setReady(false)
    setPercent(0)
    setCountdown(0)
    countdownRef.current?.dispose()
    countdownRef.current = null
    setCameraAvailable(false)
    setScannerFailed(false)
    setManualReview(false)
    setLoading(true)
    setMessage("Restarting the camera…")
    setRetryCount((count) => count + 1)
  }

  return (
    <section className="space-y-4" aria-label="Visitor face capture">
      <div ref={stageRef} className="space-y-3">
      {/* Frame height is capped so the frame AND the instruction under it fit on a phone screen. */}
      <div className="relative overflow-hidden rounded-[24px] border-2 border-primary-700 bg-gray-950 aspect-square mx-auto shadow-xl"
        style={{ width: "min(100%, 440px, 52vh)" }}>
        {/* Live preview, review image and saved photo all share the same (selfie-mirrored) orientation. */}
        <video ref={videoRef} muted autoPlay playsInline style={{ transform: "scaleX(-1)" }}
          className={"h-full w-full object-cover " + (capturedPhoto ? "hidden" : "")} />
        {capturedPhoto ? <img src={capturedPhoto} alt="Visitor photo preview" className="absolute inset-0 w-full h-full object-cover" /> :
          <div className="pointer-events-none absolute inset-[12%] rounded-2xl border-2 border-dashed border-white/70" />}
        {!capturedPhoto && countdown > 0 && <div aria-live="assertive" aria-label={`Auto capture in ${countdown} seconds`} className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/35 text-8xl font-extrabold text-white drop-shadow-xl">{countdown}</div>}
        {!capturedPhoto && ready && countdown === 0 && <div className="absolute bottom-3 inset-x-3 text-center rounded-lg bg-emerald-900/90 text-white px-3 py-2 text-sm">
          Motion check complete — ready to capture
        </div>}
      </div>
      <div role="progressbar" aria-label="Face motion scan progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}
        className="h-2 mx-auto overflow-hidden rounded-full bg-primary-100" style={{ width: "min(100%, 440px, 52vh)" }}>
        <div className="h-full rounded-full bg-primary-700" style={{width: `${percent}%`}} />
      </div>
      {/* Live instruction directly under the frame: large, high-contrast, announced to screen readers. */}
      <div role="status" aria-live="assertive" data-testid="camera-prompt"
        className={"mx-auto flex min-h-[4.5rem] items-center justify-center rounded-2xl px-4 py-3 text-center text-lg font-bold leading-snug sm:text-xl " +
          (capturedPhoto ? "bg-emerald-50 text-emerald-900" : ready ? "bg-emerald-700 text-white" : "bg-[#541322] text-white")}
        style={{ width: "min(100%, 440px)" }}>
        {loading ? "Starting camera…" : message}
      </div>
      </div>
      <p className="text-xs text-gray-600">
        This checks face presence and simple movements on your device. It does not identify you or prove liveness.
        A security guard must compare your photo and approve your entry.
      </p>
      {capturedPhoto ? (
        <div className="space-y-3">
          <p className="text-sm text-gray-700">{manualReview ? "Manual photo review required" : "Motion prompts completed; manual identity review still required"}</p>
          <p className="text-xs text-gray-500">This exact photo is what security will see. Retake it if it is unclear.</p>
          <div className="flex gap-3">
            <button type="button" onClick={retake} className="flex-1 rounded-lg bg-gray-200 text-gray-800 py-3 font-semibold">Retake</button>
            <button type="button" onClick={() => callbacksRef.current.onSuccess(capturedPhoto)}
              className="flex-1 rounded-lg bg-primary-600 text-white py-3 font-semibold">Use this photo</button>
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          <p className="text-center font-semibold text-primary-800">Photo automatically captured after a 3-second countdown when your face stays centered.</p>
          {cameraAvailable && <button type="button" onClick={() => capture(true)}
            className="w-full rounded-lg bg-gray-100 text-gray-800 py-3 font-semibold">
            Capture photo for manual review
          </button>}
          <label className="block cursor-pointer text-center rounded-lg border border-gray-300 py-3 text-sm font-semibold">
            Upload photo for manual review
            <input type="file" accept="image/*" capture="user" className="sr-only"
              onChange={(e) => void upload(e.target.files?.[0])}/>
          </label>
          {scannerFailed && <button type="button" onClick={retake}
            className="w-full text-primary-700 underline text-sm">Retry the face scanner</button>}
        </div>
      )}
    </section>
  )
}
