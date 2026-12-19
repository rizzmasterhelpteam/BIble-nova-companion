import { parseTalkStarterPlan, type PublicUser, type TalkStarterPlan } from '../../shared/types';

const prompts = {
  prayer: {
    morning: 'Start my day with a prayer',
    day: 'Help me pause for a midday prayer',
    night: 'Pray with me before I sleep',
    anytime: 'Guide me in a short prayer',
  },
  verse: {
    morning: 'Share a verse to start my day',
    day: 'Give me a verse for a midday pause',
    night: 'Share a verse for a peaceful night',
    anytime: 'Help me understand a Bible verse',
  },
  reflection: {
    morning: 'Help me set an intention for today',
    day: 'Help me reflect on my day so far',
    night: 'Help me find gratitude in my day',
    anytime: 'Help me reflect on what I feel',
  },
};

export function talkStarters(plan?: TalkStarterPlan) {
  const defaults = {
    reflection: 'Help me find peace for today',
    verse: 'Walk me through Psalm 23',
    prayer: 'Pray with me for strength',
  };
  if (!plan) return Object.values(defaults);
  return [
    prompts[plan.activity][plan.time],
    ...Object.entries(defaults).filter(([key]) => key !== plan.activity).map(([, text]) => text),
  ];
}

// Android builds can reach an older API until the server is updated.
export const STARTER_CACHE_KEY = 'bnv_talk_starter';

export function readStarterPlan(user: Pick<PublicUser, 'onboarding' | 'id'>) {
  const saved = parseTalkStarterPlan(user.onboarding.starterPlan);
  if (saved) return saved;
  try {
    const cached = JSON.parse(localStorage.getItem(STARTER_CACHE_KEY) || 'null');
    if (cached?.id === user.id) return parseTalkStarterPlan(cached.plan);
  } catch {
    // Storage can be disabled.
  }
}

export function cacheStarterPlan(user: PublicUser, plan: TalkStarterPlan) {
  try {
    if (user.onboarding.starterPlan) localStorage.removeItem(STARTER_CACHE_KEY);
    else localStorage.setItem(STARTER_CACHE_KEY, JSON.stringify({ id: user.id, plan }));
  } catch {
    // Local caching is optional.
  }
}
