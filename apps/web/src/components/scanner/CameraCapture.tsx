import { useState, useRef, useEffect, useCallback } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import {
  Camera,
  CameraOff,
  Zap,
  ZapOff,
  Image as ImageIcon,
  SwitchCamera,
} from 'lucide-react'
import { SCAN_ACCEPT, isScannable, resetFileInput } from '../../lib/uploadAccept'
import { assessSource, type FrameFlag } from '../../lib/frame-quality'
import { Why } from '../mudavym/Why'
import { FrameQualityRow } from './FrameQualityRow'
import './scanner.css'

const ORCHESTRATOR_URL =
  import.meta.env?.VITE_AGENT_ORCHESTRATOR_URL ||
  import.meta.env?.VITE_API_GATEWAY_URL ||
  'http://localhost:8000'

/**
 * getUserMedia rejects with a handful of distinct DOMException names, and
 * "Unable to access camera" for all of them sends people to reset a
 * permission that was never the problem.
 */
function describeCameraError(error: any): string {
  switch (error?.name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return 'Camera permission was denied. Allow camera access in your browser settings, or upload a photo/PDF instead.'
    case 'NotFoundError':
    case 'OverconstrainedError':
      return 'No camera found on this device. Upload a photo or PDF instead.'
    case 'NotReadableError':
      return 'The camera is already in use by another app. Close it and try again, or upload a photo/PDF instead.'
    default:
      return 'Unable to start the camera. Upload a photo or PDF instead.'
  }
}

export interface BoundingBox {
  x: number
  y: number
  width: number
  height: number
  label: string
  confidence: number
  classId?: number
}

interface CameraCaptureProps {
  onCapture: (imageBase64: string) => void
  onFileUpload: (imageBase64: string) => void
  enableLiveDetection?: boolean
  useCameraModal?: boolean
  /**
   * The start panel's words. The defaults are the wine-menu scanner's; an
   * owner's first menu (MenuScanUpload) says its own, with no engineering
   * note and no "AI" (r33 walk: /get-started showed "Scan Wine Menu", "live AI
   * detection" and the OCR model list to a new owner).
   */
  heading?: string
  intro?: string
  showPipeline?: boolean
  /**
   * 'spread' draws the start panel in the onboarding spread's paper and seal
   * (mdv-* classes) instead of the scanner's indigo; r111: a failed menu
   * read left an indigo card beside the page's own drop box.
   */
  tone?: 'default' | 'spread'
}

export function CameraCapture({
  onCapture,
  onFileUpload,
  enableLiveDetection = true,
  useCameraModal = false,
  heading = 'Photograph a menu',
  intro = 'Take a photo of the menu, or upload a photo or a PDF. It is read once, and you check what was read.',
  showPipeline = true,
  tone = 'default',
}: CameraCaptureProps) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const overlayCanvasRef = useRef<HTMLCanvasElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const wsRef = useRef<WebSocket | null>(null)
  const animFrameRef = useRef<number>(0)
  const lastFrameTimeRef = useRef<number>(0)

  const [isCameraActive, setIsCameraActive] = useState(false)
  const [cameraError, setCameraError] = useState<string | null>(null)
  const [isLiveDetectionOn, setIsLiveDetectionOn] = useState(enableLiveDetection)
  const [boundingBoxes, setBoundingBoxes] = useState<BoundingBox[]>([])
  const [facingMode, setFacingMode] = useState<'user' | 'environment'>('environment')
  const [isCapturing, setIsCapturing] = useState(false)
  // A photo the quality check flagged waits here for Retake or Send anyway.
  // The check never blocks: it holds the send for one tap, nothing more.
  const [held, setHeld] = useState<{
    base64: string
    cause: FrameFlag
    source: 'camera' | 'file'
  } | null>(null)
  const [wsConnected, setWsConnected] = useState(false)
  const [cameraModalOpen, setCameraModalOpen] = useState(false)
  const [isStartingCamera, setIsStartingCamera] = useState(false)
  // Bumped on every successful getUserMedia so the attach effect re-runs even
  // when a stop+start pair batches into a single render (camera switching).
  const [streamKey, setStreamKey] = useState(0)

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      stopCamera()
      disconnectWs()
    }
  }, [])

  // Connect WebSocket for live YOLO preview
  const connectWs = useCallback(() => {
    if (wsRef.current?.readyState === WebSocket.OPEN) return

    try {
      const wsUrl = ORCHESTRATOR_URL.replace(/^http/, 'ws')
      const ws = new WebSocket(`${wsUrl}/ws/scan/preview`)

      ws.onopen = () => {
        setWsConnected(true)
        console.log('YOLO preview WebSocket connected')
      }

      ws.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data)
          if (data.boxes) {
            setBoundingBoxes(data.boxes)
          }
        } catch (err) {
          // ignore parse errors
        }
      }

      ws.onclose = () => {
        setWsConnected(false)
      }

      ws.onerror = () => {
        setWsConnected(false)
        console.warn('YOLO preview WebSocket unavailable - live detection disabled')
      }

      wsRef.current = ws
    } catch {
      console.warn('Failed to connect YOLO preview WebSocket')
    }
  }, [])

  const disconnectWs = useCallback(() => {
    if (wsRef.current) {
      wsRef.current.close()
      wsRef.current = null
    }
    setWsConnected(false)
    setBoundingBoxes([])
  }, [])

  // Send frames to backend for live detection
  const sendFrameForDetection = useCallback(() => {
    if (!videoRef.current || !canvasRef.current || !wsRef.current) return
    if (wsRef.current.readyState !== WebSocket.OPEN) return

    const video = videoRef.current
    const canvas = canvasRef.current
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    // Throttle to ~2 fps
    const now = performance.now()
    if (now - lastFrameTimeRef.current < 500) return
    lastFrameTimeRef.current = now

    canvas.width = video.videoWidth
    canvas.height = video.videoHeight
    ctx.drawImage(video, 0, 0)

    // Send as compressed JPEG for performance
    canvas.toBlob(
      (blob) => {
        if (!blob || !wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) return
        const reader = new FileReader()
        reader.onload = () => {
          const base64 = (reader.result as string).split(',')[1]
          wsRef.current?.send(JSON.stringify({ frame: base64 }))
        }
        reader.readAsDataURL(blob)
      },
      'image/jpeg',
      0.6,
    )
  }, [])

  // Draw bounding box overlay
  const drawOverlay = useCallback(() => {
    const overlay = overlayCanvasRef.current
    const video = videoRef.current
    if (!overlay || !video) return

    const ctx = overlay.getContext('2d')
    if (!ctx) return

    // Match overlay size to video display size
    const rect = video.getBoundingClientRect()
    overlay.width = rect.width
    overlay.height = rect.height

    ctx.clearRect(0, 0, overlay.width, overlay.height)

    if (boundingBoxes.length === 0) return

    // Scale factors (video resolution -> display size)
    const scaleX = rect.width / video.videoWidth
    const scaleY = rect.height / video.videoHeight

    const COLORS = [
      '#6366f1', '#8b5cf6', '#ec4899', '#f43f5e',
      '#f97316', '#eab308', '#22c55e', '#14b8a6',
    ]

    boundingBoxes.forEach((box, i) => {
      const x = box.x * scaleX
      const y = box.y * scaleY
      const w = box.width * scaleX
      const h = box.height * scaleY
      const color = COLORS[i % COLORS.length]

      // Draw box
      ctx.strokeStyle = color
      ctx.lineWidth = 2
      ctx.setLineDash([4, 2])
      ctx.strokeRect(x, y, w, h)
      ctx.setLineDash([])

      // Draw label background
      const label = `${box.label} ${Math.round(box.confidence * 100)}%`
      ctx.font = 'bold 11px Inter, system-ui, sans-serif'
      const textWidth = ctx.measureText(label).width + 8
      ctx.fillStyle = color
      ctx.fillRect(x, y - 20, textWidth, 20)

      // Draw label text
      ctx.fillStyle = '#ffffff'
      ctx.fillText(label, x + 4, y - 6)
    })
  }, [boundingBoxes])

  // Animation loop for overlay + frame sending
  useEffect(() => {
    if (!isCameraActive) return

    const loop = () => {
      if (isLiveDetectionOn) {
        sendFrameForDetection()
      }
      drawOverlay()
      animFrameRef.current = requestAnimationFrame(loop)
    }

    animFrameRef.current = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(animFrameRef.current)
  }, [isCameraActive, isLiveDetectionOn, sendFrameForDetection, drawOverlay])

  // Start camera.
  //
  // The <video> element lives inside `cameraLiveView`, which only renders once
  // isCameraActive is true — so at the moment getUserMedia resolves, videoRef
  // is still null. Attaching the stream here would silently no-op and the
  // terminal would spin forever. Instead we stash the stream and let the
  // effect below attach it on the render where the element actually exists.
  //
  // `mode` is passed explicitly because switchCamera flips facingMode and
  // restarts in the same tick — reading the state variable would give the
  // pre-flip value and the camera would never actually switch.
  const startCamera = async (mode: 'user' | 'environment' = facingMode) => {
    setIsStartingCamera(true)
    setCameraError(null)
    setBoundingBoxes([])

    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError(
        window.isSecureContext === false
          ? 'Camera needs a secure connection (https:// or localhost). Upload a photo or PDF instead.'
          : 'This browser does not support camera capture. Upload a photo or PDF instead.',
      )
      setIsStartingCamera(false)
      return
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: mode,
          width: { ideal: 1920 },
          height: { ideal: 1080 },
        },
      })

      streamRef.current = stream
      setStreamKey((k) => k + 1)
      setIsCameraActive(true)

      if (isLiveDetectionOn) {
        connectWs()
      }
    } catch (error: any) {
      console.error('Camera access error:', error)
      setCameraError(describeCameraError(error))
      setIsCameraActive(false)
    } finally {
      setIsStartingCamera(false)
    }
  }

  // Attach the pending stream once the <video> is on screen. Runs on the
  // render triggered by setIsCameraActive(true), and again if the modal
  // remounts the element.
  useEffect(() => {
    const video = videoRef.current
    const stream = streamRef.current
    if (!isCameraActive || !video || !stream) return
    if (video.srcObject === stream) return

    video.srcObject = stream
    video.play().catch((err) => {
      console.error('Video playback failed:', err)
      setCameraError('Camera started but the preview could not play. Try again or upload a file.')
    })
  }, [isCameraActive, cameraModalOpen, streamKey])

  // Stop camera
  const stopCamera = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop())
      streamRef.current = null
    }
    cancelAnimationFrame(animFrameRef.current)
    setIsCameraActive(false)
    setBoundingBoxes([])
    disconnectWs()
  }

  const openCameraModal = async () => {
    if (useCameraModal) {
      setCameraModalOpen(true)
    }
    await startCamera()
  }

  const closeCameraModal = () => {
    stopCamera()
    setCameraModalOpen(false)
  }

  // Switch camera (front/back)
  const switchCamera = async () => {
    const next = facingMode === 'environment' ? 'user' : 'environment'
    stopCamera()
    setFacingMode(next)
    await startCamera(next)
  }

  // Toggle live detection
  const toggleLiveDetection = () => {
    if (isLiveDetectionOn) {
      disconnectWs()
      setBoundingBoxes([])
    } else {
      connectWs()
    }
    setIsLiveDetectionOn(!isLiveDetectionOn)
  }

  // Capture current frame
  const captureFrame = () => {
    const video = videoRef.current
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    if (!video || !canvas || !ctx) return

    // A frame grabbed before metadata arrives is a 0x0 canvas, which encodes
    // to a base64 string the OCR pipeline silently returns nothing for.
    if (!video.videoWidth || !video.videoHeight) {
      setCameraError('Camera is still warming up — try the shutter again in a moment.')
      return
    }

    setIsCapturing(true)
    try {
      canvas.width = video.videoWidth
      canvas.height = video.videoHeight
      ctx.drawImage(video, 0, 0)

      const base64 = canvas.toDataURL('image/jpeg', 0.9).split(',')[1]

      const verdict = assessSource(canvas, canvas.width, canvas.height)
      if (verdict?.cause) {
        // Keep the camera running so Retake is one tap.
        setHeld({ base64, cause: verdict.cause, source: 'camera' })
        return
      }

      stopCamera()
      if (useCameraModal) setCameraModalOpen(false)
      onCapture(base64)
    } finally {
      setIsCapturing(false)
    }
  }

  // Handle file upload — images *and* PDFs. The scan pipeline sniffs base64
  // magic bytes (JVBERi0 -> application/pdf) and handles both, so the old
  // image-only guard was rejecting files the backend could already read.
  const handleFileSelect = (event: React.ChangeEvent<HTMLInputElement>) => {
    const input = event.target
    const file = input.files?.[0]
    if (!file) return

    if (!isScannable(file)) {
      setCameraError(
        `"${file.name}" is not a photo or PDF. Pick an image or a PDF menu.`,
      )
      resetFileInput(input)
      return
    }

    setCameraError(null)
    const reader = new FileReader()
    reader.onload = () => {
      const result = reader.result as string
      const base64 = result.includes(',') ? result.split(',')[1] : result
      if (!file.type.startsWith('image/')) {
        onFileUpload(base64)
        return
      }
      // Images only: a PDF has no pixels to judge here. A photo that cannot
      // be decoded is sent as before; the check never blocks.
      const img = new Image()
      img.onload = () => {
        const verdict = assessSource(img, img.naturalWidth, img.naturalHeight)
        if (verdict?.cause) setHeld({ base64, cause: verdict.cause, source: 'file' })
        else onFileUpload(base64)
      }
      img.onerror = () => onFileUpload(base64)
      img.src = result
    }
    reader.onerror = () => setCameraError(`Could not read "${file.name}". Try another file.`)
    reader.readAsDataURL(file)
    // Allow re-picking the same file: without this the next identical
    // selection fires no change event at all.
    resetFileInput(input)
  }

  const retakeHeld = () => {
    const was = held?.source
    setHeld(null)
    if (was === 'file') fileInputRef.current?.click()
  }

  const sendHeldAnyway = () => {
    if (!held) return
    const { base64, source } = held
    setHeld(null)
    if (source === 'camera') {
      stopCamera()
      if (useCameraModal) setCameraModalOpen(false)
      onCapture(base64)
    } else {
      onFileUpload(base64)
    }
  }

  const qualityRow = (
    <FrameQualityRow cause={held?.cause ?? null} onRetake={retakeHeld} onSendAnyway={sendHeldAnyway} />
  )

  const stop = useCameraModal ? closeCameraModal : stopCamera

  const cameraLiveView = (
    <div className="scan-live">
      <div className="scan-frame">
        <video ref={videoRef} autoPlay playsInline muted />
        {/* Detection boxes are drawn here */}
        <canvas ref={overlayCanvasRef} />

        <AnimatePresence>
          {isLiveDetectionOn && (
            <motion.p
              initial={{ opacity: 0, y: -8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.16 }}
              className="scan-found"
              role="status"
            >
              <span aria-hidden="true" data-on={wsConnected} />
              {wsConnected ? `${boundingBoxes.length} found` : 'Connecting…'}
            </motion.p>
          )}
        </AnimatePresence>

        <AnimatePresence>
          {isCapturing && (
            <motion.div
              initial={{ opacity: 1 }}
              animate={{ opacity: 0 }}
              transition={{ duration: 0.3 }}
              className="scan-flash"
            />
          )}
        </AnimatePresence>
      </div>

      {qualityRow}

      <div className="scan-bar">
        <div>
          <button
            type="button"
            onClick={toggleLiveDetection}
            className="scan-icon"
            aria-pressed={isLiveDetectionOn}
            title={isLiveDetectionOn ? 'Stop marking what it finds' : 'Mark what it finds'}
          >
            {isLiveDetectionOn ? <Zap /> : <ZapOff />}
          </button>
          <button type="button" onClick={switchCamera} className="scan-icon" title="Switch camera">
            <SwitchCamera />
          </button>
        </div>
        <button type="button" onClick={captureFrame} className="scan-shutter" title="Take the photo">
          <Camera />
        </button>
        <div>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="scan-icon"
            title="Upload an image or PDF instead"
          >
            <ImageIcon />
          </button>
          <button type="button" onClick={stop} className="scan-icon" title="Turn the camera off">
            <CameraOff />
          </button>
        </div>
      </div>
    </div>
  )

  return (
    <div className="scan">
      <input ref={fileInputRef} type="file" accept={SCAN_ACCEPT} onChange={handleFileSelect} className="hidden" />
      {/* Hidden canvas for frame capture */}
      <canvas ref={canvasRef} className="hidden" />

      {!isCameraActive ? (
        <div className="scan-start">
          <h3 className={tone === 'spread' ? 'mdv-spread-drop-title' : 'scan-title'}>{heading}</h3>
          <p className={tone === 'spread' ? 'mdv-spread-drop-sub' : undefined}>{intro}</p>

          <div className="scan-choices">
            <button type="button" onClick={openCameraModal} className="scan-btn scan-btn--seal">
              Open Camera
            </button>
            <button type="button" onClick={() => fileInputRef.current?.click()} className="scan-btn">
              Upload Image or PDF
            </button>
          </div>

          {qualityRow}

          {cameraError && (
            <p role="alert" className="scan-error">
              {cameraError}
            </p>
          )}

          {showPipeline && (
            <Why label="How the menu is read">
              The live view only marks where text is. The text itself is read once, from the photo you take.
            </Why>
          )}
        </div>
      ) : useCameraModal ? null : (
        cameraLiveView
      )}

      <AnimatePresence>
        {useCameraModal && cameraModalOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="scan-scrim"
            onClick={closeCameraModal}
          >
            <motion.div
              initial={{ y: 24, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 24, opacity: 0 }}
              transition={{ duration: 0.2 }}
              onClick={(e) => e.stopPropagation()}
              role="dialog"
              aria-modal="true"
              aria-label="Camera"
              className="scan-modal mudavym"
            >
              <div className="scan-modal__head">
                <p>{isCameraActive ? 'Camera on' : 'Camera'}</p>
                <button type="button" onClick={closeCameraModal} className="scan-btn">
                  Close
                </button>
              </div>
              {isCameraActive ? (
                cameraLiveView
              ) : cameraError ? (
                /* Without this branch a denied/absent camera left the modal
                   spinning forever — the error only rendered on the closed
                   state behind it, where nobody could see it. */
                <div className="scan-wait">
                  <p role="alert" className="scan-error">
                    {cameraError}
                  </p>
                  <div className="scan-choices">
                    <button type="button" onClick={() => startCamera()} className="scan-btn scan-btn--seal">
                      Try again
                    </button>
                    <button type="button" onClick={() => fileInputRef.current?.click()} className="scan-btn">
                      Upload a file instead
                    </button>
                  </div>
                </div>
              ) : (
                <div className="scan-wait" role="status">
                  <span className="scan-spin" aria-hidden="true" />
                  <p>{isStartingCamera ? 'Starting the camera…' : 'Waiting for camera permission…'}</p>
                </div>
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
