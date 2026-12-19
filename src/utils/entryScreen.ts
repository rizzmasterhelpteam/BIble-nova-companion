import type { PublicUser } from '../../shared/types';

type Account = Pick<PublicUser, 'onboarding' | 'entitlement'>;

// All session sources (including restored sessions and OAuth callbacks) use the same gate.
export function entryScreen(user: Account | null, freshLogin: boolean, development = false) {
  if (!user) return 'login';
  const { onboarding, entitlement } = user;
  if (!onboarding.completed || !onboarding.planReady) return 'onboarding';
  const eligible = entitlement.status === 'active' || entitlement.status === 'grace_period'
    || entitlement.status === 'canceled_active';
  const permanent = entitlement.source === 'permanent' && entitlement.status === 'active';
  if (eligible && entitlement.active && (entitlement.source === 'google_play' || permanent || development)) return 'main';
  // Let returning non-buyers review their answers on explicit sign-in. A cold
  // start with a saved session resumes checkout without repeating setup.
  if (freshLogin && entitlement.status === 'none') return 'onboarding';
  return 'paywall';
}
