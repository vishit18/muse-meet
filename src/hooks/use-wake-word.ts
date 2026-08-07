'use client'

import { useCallback, useEffect, useRef, useState } from 'react'

// ====== Types ======
type WakeState = 'inactive' | 'listening' | 'awake' | 'error'

interface UseWakeWordOptions {
  /** Phrases that trigger wake state (case-insensitive, prefix match). Default: ['hey ai', 'hey ai assistant'] */
  wakePhrases?: string[]
  /** Called when wake phrase is detected and a query has been captured. */
  onQuery: (transcript: string) => void
  /** Called whenever partial transcript updates (for live UI feedback). */
  onPartialTranscript?: (text: string) => void
  /** Auto-stop recognition after this many ms of silence after wake. Default: 6000 */
  awakeTimeoutMs?: number
  /** Whether to start listening immediately. Default: false */
  enabled?: boolean
}

interface UseWakeWordReturn {
  state: WakeState
  isSupported: boolean
  error?: string
  start: () => void
  stop: () => void
  toggle: () => void
  /** Manually cancel an in-progress awake capture (e.g. user clicked cancel) */
  cancelCapture: () => void
  /** Live partial transcript while in 'awake' state */
  partialTranscript: string
}

/**
 * useWakeWord — continuous background listening for a wake phrase using the
 * browser's SpeechRecognition / webkitSpeechRecognition API.
 *
 * Behavior:
 *   1. When enabled, recognition runs continuously in the background.
 *   2. Each finalized transcript is scanned for the wake phrase.
 *   3. If found, we switch to "awake" mode: keep listening, capture the next
 *      phrase the user says, and pass it to `onQuery`.
 *   4. After `awakeTimeoutMs` of silence in awake mode, fall back to listening.
 *
 * Chrome/Edge only (webkitSpeechRecognition). Falls back gracefully on Firefox/Safari.
 */
export function useWakeWord(opts: UseWakeWordOptions): UseWakeWordReturn {
  const { wakePhrases = ['hey ai', 'hey ai assistant'], onQuery, onPartialTranscript, awakeTimeoutMs = 6000, enabled = false } = opts

  const [state, setState] = useState<WakeState>('inactive')
  const [isSupported, setIsSupported] = useState<boolean>(false)
  const [error, setError] = useState<string | undefined>()
  const [partialTranscript, setPartialTranscript] = useState<string>('')

  const recognitionRef = useRef<any>(null)
  const stateRef = useRef<WakeState>('inactive')
  const awakeTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const enabledRef = useRef<boolean>(enabled)
  const onQueryRef = useRef(onQuery)
  const onPartialRef = useRef(onPartialTranscript)
  const wakePhrasesRef = useRef(wakePhrases.map((p) => p.toLowerCase().trim()))
  // Track whether we already fired a query for the current awake session
  // (prevents the same transcript from triggering twice)
  const queryFiredRef = useRef<boolean>(false)

  // Keep refs in sync
  useEffect(() => {
    onQueryRef.current = onQuery
  }, [onQuery])
  useEffect(() => {
    onPartialRef.current = onPartialTranscript
  }, [onPartialTranscript])
  useEffect(() => {
    wakePhrasesRef.current = wakePhrases.map((p) => p.toLowerCase().trim())
  }, [wakePhrases])
  useEffect(() => {
    enabledRef.current = enabled
  }, [enabled])

  // Detect SpeechRecognition support on mount (client-only).
  // This is the standard "client-only init" pattern; the set-state-in-effect
  // rule is intentionally suppressed because there's no way to detect browser
  // APIs during SSR.
  //
  // The set-state-in-effect rule fires on this block but not on the disable directive,
  // so we use the global block form.
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    if (typeof window === 'undefined') return
    const SpeechRecognition =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition
    if (SpeechRecognition) {
      setIsSupported(true)
    } else {
      setIsSupported(false)
      setError('Voice recognition not supported in this browser. Try Chrome or Edge.')
      stateRef.current = 'error'
      setState('error')
    }
  }, [])
  /* eslint-enable react-hooks/set-state-in-effect */

  const setStateSafe = useCallback((next: WakeState) => {
    stateRef.current = next
    setState(next)
  }, [])

  const clearAwakeTimeout = useCallback(() => {
    if (awakeTimeoutRef.current) {
      clearTimeout(awakeTimeoutRef.current)
      awakeTimeoutRef.current = null
    }
  }, [])

  const transitionToListening = useCallback(() => {
    clearAwakeTimeout()
    setPartialTranscript('')
    onPartialRef.current?.('')
    queryFiredRef.current = false
    setStateSafe('listening')
  }, [clearAwakeTimeout, setStateSafe])

  const scheduleAwakeTimeout = useCallback(() => {
    clearAwakeTimeout()
    awakeTimeoutRef.current = setTimeout(() => {
      // If we never captured a query, fall back to listening
      if (stateRef.current === 'awake') {
        transitionToListening()
      }
    }, awakeTimeoutMs)
  }, [awakeTimeoutMs, clearAwakeTimeout, transitionToListening])

  /**
   * Handle a finalized transcript (SpeechRecognition 'result' event with isFinal=true).
   * - If currently listening: scan for wake phrase. If found, strip it and switch to awake.
   *   If the rest of the transcript (after the wake phrase) has substantive content, treat
   *   it as the query immediately — saves the user from having to speak twice.
   * - If currently awake: treat the whole transcript as the query (minus any leading wake word).
   */
  const handleFinalTranscript = useCallback(
    (rawTranscript: string) => {
      const transcript = rawTranscript.trim()
      if (!transcript) return
      const lower = transcript.toLowerCase()

      // Find a wake phrase (anywhere in the transcript — users may say "um, hey AI, ...")
      const wakeMatch = wakePhrasesRef.current.find((p) => lower.includes(p))

      if (stateRef.current === 'listening') {
        if (!wakeMatch) return // ignore unrelated speech while just listening for wake
        // Strip the wake phrase (and anything before it) — what's left is the (optional) immediate query
        const wakeIdx = lower.indexOf(wakeMatch!)
        const afterWake = transcript.slice(wakeIdx + wakeMatch!.length).trim()
        // Remove leading filler words like "can you", "please" if the user typed naturally — actually keep them, AI can handle it
        if (afterWake.length > 0) {
          // User said the wake phrase AND a query in one breath → fire immediately
          if (queryFiredRef.current) return
          queryFiredRef.current = true
          setStateSafe('awake')
          onQueryRef.current(afterWake)
          // After firing, schedule transition back to listening after a short delay
          setTimeout(() => {
            if (stateRef.current === 'awake') transitionToListening()
          }, 800)
        } else {
          // Just the wake phrase — enter awake mode and wait for the query
          setStateSafe('awake')
          scheduleAwakeTimeout()
        }
      } else if (stateRef.current === 'awake') {
        // We're in awake mode. The whole transcript is the query.
        // Strip a leading wake phrase if present (user may repeat it).
        let queryText = transcript
        if (wakeMatch) {
          const wakeIdx = lower.indexOf(wakeMatch!)
          queryText = transcript.slice(wakeIdx + wakeMatch!.length).trim() || transcript
        }
        if (!queryText || queryFiredRef.current) return
        queryFiredRef.current = true
        onQueryRef.current(queryText)
        // Brief pause then return to listening
        setTimeout(() => {
          if (stateRef.current === 'awake') transitionToListening()
        }, 800)
      }
    },
    [scheduleAwakeTimeout, setStateSafe, transitionToListening]
  )

  const handlePartialTranscript = useCallback(
    (text: string) => {
      const trimmed = text.trim()
      setPartialTranscript(trimmed)
      onPartialRef.current?.(trimmed)
      // In awake mode, any speech resets the timeout
      if (stateRef.current === 'awake' && trimmed) {
        scheduleAwakeTimeout()
      }
    },
    [scheduleAwakeTimeout]
  )

  /**
   * Create a fresh SpeechRecognition instance.
   * NOTE: webkitSpeechRecognition can't be restarted after it errors out,
   * so we create a new instance on each start.
   */
  const createRecognition = useCallback(() => {
    if (typeof window === 'undefined') return null
    const SpeechRecognition =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition
    if (!SpeechRecognition) return null

    const recognition = new SpeechRecognition()
    recognition.continuous = true
    recognition.interimResults = true
    recognition.lang = 'en-US'
    recognition.maxAlternatives = 1

    recognition.onresult = (event: any) => {
      let interim = ''
      let final = ''
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i]
        const transcript = result[0]?.transcript || ''
        if (result.isFinal) {
          final += transcript
        } else {
          interim += transcript
        }
      }
      if (interim) handlePartialTranscript(interim)
      if (final) handleFinalTranscript(final)
    }

    recognition.onerror = (event: any) => {
      // Common errors: 'no-speech', 'aborted', 'not-allowed', 'network'
      if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
        setError('Microphone permission denied. Enable mic access to use voice activation.')
        setStateSafe('error')
        return
      }
      if (event.error === 'no-speech' || event.error === 'aborted') {
        // These are expected during continuous listening — silently restart
        return
      }
      console.warn('[wake-word] speech recognition error:', event.error)
      setError(`Voice recognition error: ${event.error}`)
    }

    recognition.onend = () => {
      // Auto-restart if still enabled and not in error state
      if (enabledRef.current && stateRef.current !== 'error' && stateRef.current !== 'inactive') {
        try {
          recognition.start()
        } catch {
          // Already started — ignore
        }
      }
    }

    return recognition
  }, [handleFinalTranscript, handlePartialTranscript, setStateSafe])

  const start = useCallback(() => {
    if (typeof window === 'undefined') return
    if (stateRef.current === 'error') return
    enabledRef.current = true
    setError(undefined)
    // Stop any existing recognition
    if (recognitionRef.current) {
      try {
        recognitionRef.current.onend = null
        recognitionRef.current.stop()
      } catch {}
      recognitionRef.current = null
    }
    const recognition = createRecognition()
    if (!recognition) {
      setError('Voice recognition not supported in this browser.')
      setStateSafe('error')
      return
    }
    recognitionRef.current = recognition
    try {
      recognition.start()
      transitionToListening()
    } catch (err) {
      console.error('[wake-word] failed to start:', err)
      setError('Failed to start voice recognition.')
      setStateSafe('error')
    }
  }, [createRecognition, setStateSafe, transitionToListening])

  const stop = useCallback(() => {
    enabledRef.current = false
    clearAwakeTimeout()
    if (recognitionRef.current) {
      try {
        recognitionRef.current.onend = null
        recognitionRef.current.stop()
      } catch {}
      recognitionRef.current = null
    }
    setPartialTranscript('')
    onPartialRef.current?.('')
    queryFiredRef.current = false
    setStateSafe('inactive')
  }, [clearAwakeTimeout, setStateSafe])

  const toggle = useCallback(() => {
    if (stateRef.current === 'inactive' || stateRef.current === 'error') {
      start()
    } else {
      stop()
    }
  }, [start, stop])

  const cancelCapture = useCallback(() => {
    if (stateRef.current === 'awake') {
      transitionToListening()
    }
  }, [transitionToListening])

  // Note: we intentionally do NOT auto-start/stop based on the `enabled` prop here.
  // The parent component should call `start()` / `stop()` explicitly (e.g. from a button onClick).
  // This avoids the react-hooks/set-state-in-effect pitfall.

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      if (recognitionRef.current) {
        try {
          recognitionRef.current.onend = null
          recognitionRef.current.stop()
        } catch {}
        recognitionRef.current = null
      }
      clearAwakeTimeout()
    }
  }, [clearAwakeTimeout])

  return {
    state,
    isSupported,
    error,
    start,
    stop,
    toggle,
    cancelCapture,
    partialTranscript,
  }
}
