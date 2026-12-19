import test from 'node:test';
import assert from 'node:assert/strict';
import type { PublicUser } from '../../shared/types';
import { entryScreen } from './entryScreen';

const user: Pick<PublicUser, 'onboarding' | 'entitlement'> = {
  onboarding: {
    completed: true, planReady: true, goal: 'Grow closer to God',
    friction: 'Stress and uncertainty', guidanceStyle: 'teacher',
  },
  entitlement: {
    active: false, unlimited: false, dailyLimit: 0, maxSessionSeconds: 300,
    status: 'none', planId: null, expiresAt: null, graceEndsAt: null, source: 'none',
  },
};

test('login, questions, confirmation, checkout, verified access', () => {
  assert.equal(entryScreen(null, false), 'login');
  assert.equal(entryScreen({ ...user, onboarding: { ...user.onboarding, completed: false } }, true), 'onboarding');
  assert.equal(entryScreen({ ...user, onboarding: { ...user.onboarding, planReady: false } }, false), 'onboarding');
  assert.equal(entryScreen(user, true), 'onboarding');
  assert.equal(entryScreen(user, false), 'paywall');
  const paid = { ...user, entitlement: { ...user.entitlement, active: true, status: 'active' as const, source: 'google_play' as const } };
  assert.equal(entryScreen(paid, false), 'main');
  assert.equal(entryScreen(paid, true), 'main');
  const simulated = { ...user, entitlement: { ...paid.entitlement, source: 'dev_simulator' as const } };
  assert.equal(entryScreen(simulated, true), 'paywall');
  assert.equal(entryScreen(simulated, false), 'paywall');
  assert.equal(entryScreen(simulated, false, true), 'main');
});

test('server-granted permanent Premium skips checkout only after onboarding', () => {
  const granted = { ...user, entitlement: { ...user.entitlement, active: true, status: 'active' as const, source: 'permanent' as const } };
  for (const freshLogin of [true, false]) {
    assert.equal(entryScreen(granted, freshLogin), 'main');
    assert.equal(entryScreen({ ...granted, onboarding: { ...user.onboarding, planReady: false } }, freshLogin), 'onboarding');
    assert.equal(entryScreen({ ...user, entitlement: { ...granted.entitlement, active: false } }, freshLogin), 'paywall');
  }
});

test('a status label alone cannot unlock the app on sign-in, restore or relaunch', () => {
  for (const status of ['pending', 'expired', 'revoked', 'refunded', 'active', 'canceled_active', 'grace_period'] as const) {
    const inactive = { ...user, entitlement: { ...user.entitlement, status } };
    assert.equal(entryScreen(inactive, false), 'paywall');
    assert.equal(entryScreen(inactive, true), 'paywall');
  }
});
