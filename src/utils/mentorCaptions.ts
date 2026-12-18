import type { ConversationMessage, MentorAction } from '../../shared/types';

// The service sends deltas, including spaces and partial words. Keep them
// verbatim and use explicit turn boundaries instead of a timeout.
export function appendTranscript(
  previous: ConversationMessage | null,
  role: ConversationMessage['role'],
  chunk: string,
  action?: MentorAction
): ConversationMessage {
  if (previous?.role === role) {
    return { ...previous, text: previous.text + chunk, mentorAction: action ?? previous.mentorAction };
  }
  return {
    id: crypto.randomUUID(),
    role,
    text: chunk,
    timestamp: new Date().toISOString(),
    mentorAction: action,
  };
}

export interface CaptionPhrase {
  text: string;
  end: number;
}

// WAV replies have a total duration but no word timestamps. Group at natural
// breaks and allocate a little extra time for punctuation.
export function captionPhrases(text: string): CaptionPhrase[] {
  const phrases: CaptionPhrase[] = [];
  let part = '';
  let weight = 0;
  let count = 0;
  for (const token of text.match(/\s*\S+\s*/gu) ?? []) {
    part += token;
    const word = token.trim();
    const pause = /[.!?…]["'”’)]*$/u.test(word) ? 5 : /[,;:—]$/u.test(word) ? 2 : 0;
    weight += Math.max(3, word.length) + pause;
    count++;
    if (pause === 5 || (pause && count >= 3) || count >= 7 || part.length >= 42) {
      phrases.push({ text: part, end: weight });
      part = '';
      count = 0;
    }
  }
  if (part) phrases.push({ text: part, end: weight });
  return phrases.map(({ text, end }) => ({ text, end: end / weight }));
}
