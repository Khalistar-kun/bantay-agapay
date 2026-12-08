"use client"

import { useRef, useState, useEffect } from "react"

export function ProfilePhotoPrompt({ onDone }: { onDone: () => void }) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const [ready, setReady] = useState(false)
  const [captured, setCaptured] = useState<string | null>(null)
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let stream: MediaStream | null = null
    let disposed = false

    const startCamera = async () => {
      try {
        const media = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "user" }, audio: false })
        if (disposed) { media.getTracks().forEach((track) => track.stop()); return }
        stream = media
        const video = videoRef.current
        if (video) {
          video.srcObject = media
          await video.play()
          if (!disposed) setReady(true)
        }
      } catch (err) {
        setError("Camera access denied. Please allow camera access to continue.")
      }
    }

    startCamera()

    return () => {
      disposed = true
      stream?.getTracks().forEach((track) => track.stop())
    }
  }, [])

  const handleCapture = () => {
    const video = videoRef.current
    if (!video) return

    if (!video.videoWidth || !video.videoHeight) {
      setError("Camera is not ready yet. Please wait a moment and try again.")
      return
    }

    // Square center crop = exactly what the aspect-square object-cover preview shows.
    const side = Math.min(video.videoWidth, video.videoHeight)
    const canvas = document.createElement("canvas")
    canvas.width = Math.min(side, 720)
    canvas.height = canvas.width
    const context = canvas.getContext("2d")
    if (!context) return

    // Same orientation as the (selfie-mirrored) live preview, so the review and saved photo match what was shown.
    context.translate(canvas.width, 0)
    context.scale(-1, 1)
    context.drawImage(video, (video.videoWidth - side) / 2, (video.videoHeight - side) / 2, side, side,
      0, 0, canvas.width, canvas.height)
    setError(null)
    setCaptured(canvas.toDataURL("image/jpeg", 0.85))
  }

  const handleRetake = () => setCaptured(null)

  const handleSave = async () => {
    if (!captured) return
    setUploading(true)
    setError(null)

    try {
      const res = await fetch("/api/auth/photo", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ photo: captured }),
      })

      if (res.ok) {
        onDone()
      } else {
        const data = await res.json().catch(() => ({}))
        setError(data.error || "Failed to save photo")
      }
    } catch (err) {
      setError("Error uploading photo. Please check your connection.")
    } finally {
      setUploading(false)
    }
  }

  return (
    <div className="fixed inset-0 bg-black/60 flex items-center justify-center p-4 z-50">
      <div className="bg-white rounded-lg shadow-xl max-w-md w-full p-6">
        <h2 className="text-xl font-bold text-gray-900 mb-2">Add Your Profile Photo</h2>
        <p className="text-gray-600 text-sm mb-4">
          This helps visitors and colleagues recognize you. You can take it now with your camera.
        </p>

        {error && <div className="bg-red-50 border border-red-200 rounded-lg p-3 text-red-800 text-sm mb-4">{error}</div>}

        <div className="relative bg-gray-900 rounded-lg overflow-hidden aspect-square mb-4">
          {/* The video stays mounted (hidden while reviewing) so Retake shows the live stream again
              instead of a detached element with no srcObject. */}
          {/* Live preview is mirrored like a selfie (same as the visitor flow); the captured JPEG is not. */}
          <video ref={videoRef} autoPlay muted playsInline style={{ transform: "scaleX(-1)" }}
            className={"w-full h-full object-cover " + (captured ? "hidden" : "")} />
          {captured && <img src={captured} alt="Captured profile" className="w-full h-full object-cover" />}
        </div>

        <div className="flex gap-3">
          {!captured ? (
            <button
              onClick={handleCapture}
              disabled={!ready}
              className="flex-1 bg-primary-600 text-white font-semibold py-3 rounded-lg hover:bg-primary-700 transition disabled:opacity-50"
            >
              Take Photo
            </button>
          ) : (
            <>
              <button
                onClick={handleRetake}
                disabled={uploading}
                className="flex-1 bg-gray-200 text-gray-800 font-semibold py-3 rounded-lg hover:bg-gray-300 transition disabled:opacity-50"
              >
                Retake
              </button>
              <button
                onClick={handleSave}
                disabled={uploading}
                className="flex-1 bg-green-600 text-white font-semibold py-3 rounded-lg hover:bg-green-700 transition disabled:opacity-50"
              >
                {uploading ? "Saving..." : "Save Photo"}
              </button>
            </>
          )}
        </div>

        <button onClick={onDone} className="w-full text-center text-gray-500 text-sm mt-4 hover:text-gray-700">
          Skip for now
        </button>
      </div>
    </div>
  )
}
