// Optional usage caps for a public demo, so strangers cannot run up the owner's AI and voice quota.
// Both are off (0) by default, so local use is never limited.
//   AI_LIMIT_PER_IP_HOUR: calls per visitor per hour, per kind (understanding, speech-to-text, spoken replies)
//   AI_LIMIT_PER_DAY: calls per day across all visitors
const perIp = Number(process.env.AI_LIMIT_PER_IP_HOUR || 0);
const perDay = Number(process.env.AI_LIMIT_PER_DAY || 0);
const hits = new Map<string, number[]>();
let day = '';
let dayCount = 0;

export type Kind = 'llm' | 'stt' | 'tts';

/** Returns true when this call should be refused. Counts the call when it is allowed. */
export function overLimit(kind: Kind, ip: string): boolean {
  if (!perIp && !perDay) return false;
  const now = Date.now();
  const today = new Date(now).toISOString().slice(0, 10);
  if (today !== day) { day = today; dayCount = 0; }
  if (hits.size > 5000) hits.clear();
  const key = `${kind}:${ip}`;
  const recent = (hits.get(key) || []).filter((t) => now - t < 3_600_000);
  if ((perIp && recent.length >= perIp) || (perDay && dayCount >= perDay)) {
    hits.set(key, recent);
    return true;
  }
  recent.push(now);
  hits.set(key, recent);
  dayCount++;
  return false;
}

export const LIMIT_MESSAGE = 'The live voice limit for this public demo has been reached. You can type instead, or try again later.';
