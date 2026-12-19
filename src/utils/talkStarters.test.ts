import test from 'node:test';
import assert from 'node:assert/strict';
import { parseTalkStarterPlan } from '../../shared/types';
import { talkStarters } from './talkStarters';

test('each onboarding pairing gives a distinct first prompt and keeps three options', () => {
  const prompts = new Set<string>();
  for (const activity of ['verse', 'prayer', 'reflection'] as const) {
    for (const time of ['morning', 'day', 'night', 'anytime'] as const) {
      const plan = { activity, time };
      assert.deepEqual(parseTalkStarterPlan({ ...plan, extra: 'ignored' }), plan);
      const options = talkStarters(plan);
      assert.equal(options.length, 3);
      assert.equal(new Set(options).size, 3);
      assert.ok(options[0]);
      prompts.add(options[0]);
    }
  }
  assert.equal(prompts.size, 12);
});

test('older profiles and malformed answers retain the original prompts', () => {
  for (const raw of [null, undefined, {}, 'prayer', { time: 'day' },
    { activity: 'other', time: 'day' }, { activity: 'verse', time: 'other' }]) {
    assert.equal(parseTalkStarterPlan(raw), undefined);
    assert.equal(talkStarters(parseTalkStarterPlan(raw))[0], 'Help me find peace for today');
  }
});
