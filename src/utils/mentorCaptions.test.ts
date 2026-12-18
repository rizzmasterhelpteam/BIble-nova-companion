import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { appendTranscript, captionPhrases } from './mentorCaptions';

describe('Mentor captions', () => {
  it('preserves word boundaries, partial tokens and punctuation across streamed deltas', () => {
    const first = appendTranscript(null, 'mentor', 'Peace ', 'pray');
    const next = appendTranscript(first, 'mentor', 'be wi');
    const last = appendTranscript(next, 'mentor', 'th you.');
    assert.equal(last.text, 'Peace be with you.');
    assert.equal(last.id, first.id);
    assert.equal(last.mentorAction, 'pray');
    assert.equal(first.text, 'Peace ');
  });

  it('separates interruptions, speaker changes and consecutive replies', () => {
    const first = appendTranscript(null, 'mentor', 'First');
    const interrupt = appendTranscript(first, 'user', 'What about');
    const second = appendTranscript(interrupt, 'mentor', 'Second');
    const third = appendTranscript(null, 'mentor', 'Third');
    assert.deepEqual([interrupt.text, second.text, third.text], ['What about', 'Second', 'Third']);
    assert.equal(new Set([first.id, interrupt.id, second.id, third.id]).size, 4);
  });

  it('uses ordered cue boundaries without losing words or punctuation', () => {
    const text = 'Take a moment. What would you like to pray about today?  I’m listening.';
    const parts = captionPhrases(text);
    assert.equal(parts.map(part => part.text).join(''), text);
    assert.equal(parts[0].text.trim(), 'Take a moment.');
    assert.equal(parts.at(-1)?.end, 1);
    assert.ok(parts.every((p, i) => p.end > (parts[i - 1]?.end ?? 0)));
    assert.deepEqual(captionPhrases(''), []);
  });
});
