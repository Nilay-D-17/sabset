// speechToTextService and textToSpeechService, both using Sarvam AI when SARVAM_API_KEY is set.
// Without a key the browser's own speech features are used instead (handled in the web app).
const SARVAM = 'https://api.sarvam.ai';

export const speechConfig = () => ({
  stt: process.env.SARVAM_API_KEY ? 'sarvam' : null,
  tts: process.env.SARVAM_API_KEY ? 'sarvam' : null,
  sttModel: process.env.SARVAM_STT_MODEL || 'saaras:v3',
  sttMode: process.env.SARVAM_STT_MODE || 'translit',
  ttsModel: process.env.SARVAM_TTS_MODEL || 'bulbul:v3',
  ttsSpeaker: process.env.SARVAM_TTS_SPEAKER || 'ritu',
});

export function languageCode(language: string): string {
  return ({ english: 'en-IN', hindi: 'hi-IN', hinglish: 'hi-IN', marathi: 'mr-IN' } as Record<string, string>)[language] || 'hi-IN';
}

export class ProviderError extends Error {
  constructor(message: string, public status = 502) { super(message); }
}

async function call(url: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch (err) {
    throw new ProviderError(`Could not reach Sarvam: ${(err as Error).message}`);
  }
}

export async function transcribe(audio: Buffer, mimeType: string, language: string): Promise<{ transcript: string; language: string | null }> {
  const key = process.env.SARVAM_API_KEY;
  if (!key) throw new ProviderError('Speech-to-text is not configured', 503);
  const cfg = speechConfig();
  const ext = mimeType.includes('wav') ? 'wav' : mimeType.includes('ogg') ? 'ogg' : mimeType.includes('mp4') ? 'm4a' : 'webm';
  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(audio)], { type: mimeType.split(';')[0] || 'audio/webm' }), `speech.${ext}`);
  form.append('model', cfg.sttModel);
  form.append('mode', cfg.sttMode);
  form.append('language_code', languageCode(language));
  const res = await call(`${SARVAM}/speech-to-text`, { method: 'POST', headers: { 'api-subscription-key': key }, body: form, signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new ProviderError(`Sarvam speech-to-text returned ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const data: any = await res.json();
  return { transcript: String(data.transcript || '').trim(), language: data.language_code ?? null };
}

export async function synthesize(text: string, language: string): Promise<Buffer> {
  const key = process.env.SARVAM_API_KEY;
  if (!key) throw new ProviderError('Text-to-speech is not configured', 503);
  const cfg = speechConfig();
  const res = await call(`${SARVAM}/text-to-speech`, {
    method: 'POST',
    headers: { 'api-subscription-key': key, 'content-type': 'application/json' },
    signal: AbortSignal.timeout(20000),
    body: JSON.stringify({ text: text.slice(0, 2500), language_code: languageCode(language), model: cfg.ttsModel, speaker: cfg.ttsSpeaker, pace: 1.0 }),
  });
  if (!res.ok) throw new ProviderError(`Sarvam text-to-speech returned ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const data: any = await res.json();
  const b64 = data?.audios?.[0];
  if (!b64) throw new ProviderError('Sarvam text-to-speech returned no audio');
  return Buffer.from(b64, 'base64');
}
