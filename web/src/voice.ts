// Voice capture and playback.
// With a Sarvam key on the server: record audio and send it to /api/stt, play replies from /api/tts.
// Without one: use the browser's built-in speech recognition and speech synthesis where available.
import { useCallback, useEffect, useRef, useState } from 'react';

export type VoiceState = 'idle' | 'listening' | 'processing' | 'error';
const LANG: Record<string, string> = { english: 'en-IN', hindi: 'hi-IN', hinglish: 'hi-IN', marathi: 'mr-IN' };
const MAX_MS = 28000;

const BrowserSR: any = typeof window !== 'undefined' ? (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition : null;

export function voiceMode(serverStt: boolean): 'sarvam' | 'browser' | null {
  if (serverStt && typeof MediaRecorder !== "undefined" && typeof navigator.mediaDevices?.getUserMedia === "function") return 'sarvam';
  if (BrowserSR) return 'browser';
  return null;
}

function micError(err: any): string {
  const name = err?.name || err?.error || '';
  if (/NotAllowed|not-allowed|Security|service-not-allowed/i.test(name)) return 'Microphone access is blocked. Allow the microphone for this site in your browser settings, or type instead.';
  if (/NotFound|audio-capture/i.test(name)) return 'No microphone was found on this device. You can type instead.';
  if (/no-speech/i.test(name)) return "I didn't hear anything. Tap the mic and speak a little closer.";
  if (/network/i.test(name)) return 'Voice needs an internet connection right now. Check it, or type instead.';
  return 'Voice input stopped unexpectedly. Try again, or type instead.';
}

export function useVoice(opts: { serverStt: boolean; language: string; onResult: (text: string) => void }) {
  const [state, setState] = useState<VoiceState>('idle');
  const [interim, setInterim] = useState('');
  const [error, setError] = useState<string | null>(null);
  const mode = voiceMode(opts.serverStt);
  const recRef = useRef<any>(null);
  const timerRef = useRef<number | null>(null);
  const onResultRef = useRef(opts.onResult);
  onResultRef.current = opts.onResult;

  const fail = (msg: string) => { setError(msg); setState('error'); setInterim(''); };
  const clearTimer = () => { if (timerRef.current) window.clearTimeout(timerRef.current); timerRef.current = null; };

  const start = useCallback(async () => {
    setError(null);
    setInterim('');
    if (!mode) return fail('Voice input needs a browser like Chrome, or a Sarvam key on the server. You can type instead.');
    if (mode === 'sarvam') {
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      } catch (e) {
        return fail(micError(e));
      }
      const mime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'].find((m) => MediaRecorder.isTypeSupported?.(m)) || '';
      const rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
      const chunks: BlobPart[] = [];
      rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      rec.onstop = async () => {
        clearTimer();
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunks, { type: rec.mimeType || 'audio/webm' });
        if (blob.size < 1500) return fail("That was too short to hear. Tap the mic, speak, then tap again to finish.");
        setState('processing');
        try {
          const res = await fetch('/api/stt', { method: 'POST', headers: { 'content-type': blob.type }, body: blob });
          const data = await res.json().catch(() => ({}));
          if (!res.ok) return fail(data.error || 'Speech could not be understood. Try again, or type instead.');
          if (!data.transcript) return fail("I couldn't make out any words. Try again in a quieter spot, or type instead.");
          setState('idle');
          onResultRef.current(data.transcript);
        } catch {
          fail('Could not reach SabSet to transcribe. Check your connection, or type instead.');
        }
      };
      recRef.current = rec;
      rec.start();
      setState('listening');
      timerRef.current = window.setTimeout(() => rec.state === 'recording' && rec.stop(), MAX_MS);
      return;
    }
    const rec = new BrowserSR();
    rec.lang = LANG[opts.language] || 'hi-IN';
    rec.interimResults = true;
    rec.continuous = false;
    let finalText = '';
    let failed = false;
    rec.onresult = (e: any) => {
      let text = '';
      for (let i = 0; i < e.results.length; i++) text += e.results[i][0].transcript;
      if (e.results[e.results.length - 1].isFinal) finalText = text;
      setInterim(text);
    };
    rec.onerror = (e: any) => { failed = true; if (e.error !== 'aborted') fail(micError(e)); else setState('idle'); };
    rec.onend = () => {
      clearTimer();
      if (failed) return;
      const text = (finalText || '').trim();
      setInterim('');
      if (!text) return fail("I didn't hear anything. Tap the mic and speak a little closer.");
      setState('idle');
      onResultRef.current(text);
    };
    recRef.current = rec;
    try {
      rec.start();
      setState('listening');
      timerRef.current = window.setTimeout(() => rec.stop(), MAX_MS);
    } catch (e) {
      fail(micError(e));
    }
  }, [mode, opts.language]);

  const stop = useCallback(() => {
    const rec = recRef.current;
    if (!rec) return;
    if (rec.state === 'recording') rec.stop();
    else if (typeof rec.stop === 'function' && !(rec instanceof MediaRecorder)) rec.stop();
  }, []);

  const toggle = useCallback(() => (state === 'listening' ? stop() : state === 'processing' ? undefined : start()), [state, start, stop]);
  const reset = useCallback(() => { setError(null); setState('idle'); }, []);

  useEffect(() => () => { clearTimer(); try { recRef.current?.stop?.(); } catch { /* already stopped */ } }, []);
  return { mode, state, interim, error, start, stop, toggle, reset };
}

let currentAudio: HTMLAudioElement | null = null;
/** Speaks a reply. Uses Sarvam on the server when configured, otherwise the browser's voice. */
export async function speak(text: string, language: string, serverTts: boolean) {
  stopSpeaking();
  if (serverTts) {
    try {
      const res = await fetch('/api/tts', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text }) });
      if (res.ok) {
        const url = URL.createObjectURL(await res.blob());
        currentAudio = new Audio(url);
        currentAudio.onended = () => URL.revokeObjectURL(url);
        await currentAudio.play();
        return;
      }
    } catch { /* fall back to the browser voice */ }
  }
  if (!('speechSynthesis' in window)) return;
  const u = new SpeechSynthesisUtterance(text);
  u.lang = LANG[language] || 'hi-IN';
  const voice = window.speechSynthesis.getVoices().find((v) => v.lang === u.lang) || window.speechSynthesis.getVoices().find((v) => v.lang.startsWith(u.lang.slice(0, 2)));
  if (voice) u.voice = voice;
  window.speechSynthesis.speak(u);
}
export function stopSpeaking() {
  currentAudio?.pause();
  currentAudio = null;
  if ('speechSynthesis' in window) window.speechSynthesis.cancel();
}
