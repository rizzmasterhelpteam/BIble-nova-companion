import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_USER_PREFERENCES,
  type JournalEntry,
  type OnboardingState,
  type SubscriptionPlanId,
  type SubscriptionRecord,
  type UserPreferences,
} from '../../shared/types.js';
import {
  createSimulatedSubscription,
  hashPurchaseToken,
  isProductionEnv,
} from '../billing/entitlement.js';
import { lookupPassage } from '../scripture/scriptureService.js';

export interface StoredUser {
  id: string;
  name: string;
  email: string;
  passwordHash: string;
  passwordSalt: string;
  emailVerified: boolean;
  hasPassword?: boolean;
  createdAt: string;
  updatedAt: string;
  onboarding: OnboardingState;
  preferences: UserPreferences;
  subscription: SubscriptionRecord;
}

export interface StoredSession {
  tokenHash: string;
  userId: string;
  createdAt: string;
  expiresAt: string;
}

export interface StoredToken {
  tokenHash: string;
  userId: string;
  purpose: 'email_verify' | 'password_reset';
  expiresAt: string;
  used: boolean;
}

export interface StoredReport {
  id: string;
  userId: string;
  sessionType: 'talk' | 'study' | 'general';
  reason: string;
  excerpt?: string;
  createdAt: string;
}

export interface StoreSnapshot {
  users: StoredUser[];
  sessions: StoredSession[];
  tokens: StoredToken[];
  journals: JournalEntry[];
  reports: StoredReport[];
}

export type MaybePromise<T> = T | Promise<T>;

export interface RateLimitBucketSpec {
  key: string;
  limit: number;
  windowSeconds: number;
}

export interface RateLimitResult {
  allowed: boolean;
  retryAfterSeconds: number;
}

export interface PurchaseTokenClaimParams {
  userId: string;
  purchaseTokenHash: string;
  rawPurchaseToken?: string;
  productId: SubscriptionPlanId;
  orderId?: string | null;
}

export interface StoreRepository {
  findUserById(id: string): MaybePromise<StoredUser | null>;
  findUserByEmail(email: string): MaybePromise<StoredUser | null>;
  createUser(user: StoredUser): MaybePromise<StoredUser>;
  updateUser(id: string, updater: (user: StoredUser) => StoredUser): MaybePromise<StoredUser | null>;
  deleteUser(id: string): MaybePromise<boolean>;
  claimPurchaseTokenOwner(params: PurchaseTokenClaimParams): MaybePromise<boolean>;
  checkRateLimits?(buckets: RateLimitBucketSpec[]): MaybePromise<RateLimitResult | null>;
  isPremiumTestAccount?(userId: string): MaybePromise<boolean>;

  createSession(session: StoredSession): MaybePromise<void>;
  findSession(tokenHash: string): MaybePromise<StoredSession | null>;
  deleteSession(tokenHash: string): MaybePromise<void>;
  deleteSessionsForUser(userId: string): MaybePromise<void>;

  createToken(token: StoredToken): MaybePromise<void>;
  findToken(tokenHash: string, purpose: StoredToken['purpose']): MaybePromise<StoredToken | null>;
  markTokenUsed(tokenHash: string): MaybePromise<void>;

  listJournals(userId: string): MaybePromise<JournalEntry[]>;
  findJournal(userId: string, entryId: string): MaybePromise<JournalEntry | null>;
  saveJournal(entry: JournalEntry): MaybePromise<JournalEntry>;
  updateJournal(
    userId: string,
    entryId: string,
    updater: (entry: JournalEntry) => JournalEntry
  ): MaybePromise<JournalEntry | null>;
  deleteJournal(userId: string, entryId: string): MaybePromise<boolean>;
  deleteAllJournals(userId: string): MaybePromise<number>;

  createReport(report: StoredReport): MaybePromise<StoredReport>;
}

export function hashPasswordWithScrypt(password: string, existingSalt?: string): { hash: string; salt: string } {
  const salt = existingSalt || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 });
  return { hash: derived.toString('hex'), salt };
}

export function verifyPasswordWithScrypt(password: string, hash: string, salt: string): boolean {
  const candidate = crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 });
  const expected = Buffer.from(hash, 'hex');
  if (candidate.length !== expected.length) return false;
  return crypto.timingSafeEqual(candidate, expected);
}

function buildSeedSnapshot(): StoreSnapshot {
  if (isProductionEnv()) {
    return { users: [], sessions: [], tokens: [], journals: [], reports: [] };
  }

  const now = new Date().toISOString();
  const alexPwd = hashPasswordWithScrypt('Peace2026!');
  const samPwd = hashPasswordWithScrypt('Peace2026!');

  const alexId = 'demo_user_alex';
  const samId = 'demo_user_sam';

  const psalm23 = lookupPassage('Psalm 23:1-3');
  const phil4 = lookupPassage('Philippians 4:6-7');
  const matt11 = lookupPassage('Matthew 11:28-30');

  const alexUser: StoredUser = {
    id: alexId,
    name: 'Alex Morgan',
    email: 'alex@example.com',
    passwordHash: alexPwd.hash,
    passwordSalt: alexPwd.salt,
    emailVerified: true,
    createdAt: now,
    updatedAt: now,
    onboarding: {
      completed: true,
      goal: 'Understand the Bible better',
      friction: 'Stress and uncertainty',
      guidanceStyle: 'teacher',
      planReady: true,
    },
    preferences: {
      ...DEFAULT_USER_PREFERENCES,
      guidanceStyle: 'teacher',
    },
    subscription: createSimulatedSubscription('active', 'biblenova'),
  };

  const samUser: StoredUser = {
    id: samId,
    name: 'Sam Rivera',
    email: 'sam@example.com',
    passwordHash: samPwd.hash,
    passwordSalt: samPwd.salt,
    emailVerified: true,
    createdAt: now,
    updatedAt: now,
    onboarding: {
      completed: true,
      goal: 'Find peace and encouragement',
      friction: 'Fear and overthinking',
      guidanceStyle: 'gentle',
      planReady: true,
    },
    preferences: {
      ...DEFAULT_USER_PREFERENCES,
      guidanceStyle: 'gentle',
    },
    subscription: createSimulatedSubscription('none', 'biblenova'),
  };

  const yesterday = new Date(Date.now() - 86400_000).toISOString();
  const twoDaysAgo = new Date(Date.now() - 2 * 86400_000).toISOString();

  const journals: JournalEntry[] = [
    {
      id: 'journal_seed_alex_1',
      userId: alexId,
      title: 'Finding peace during uncertainty',
      sessionType: 'talk',
      guidanceStyle: 'teacher',
      createdAt: yesterday,
      updatedAt: yesterday,
      summary:
        'We reflected on how anxiety pulls our minds toward tomorrow and explored Paul’s invitation in Philippians 4 to bring honest requests to God with gratitude.',
      scriptureReferences: phil4 ? [phil4] : [],
      takeaway: 'Name one specific worry in prayer tonight and pair it with one genuine reason for gratitude.',
      reflectionPrompt: 'What burden are you carrying today that you can place in God’s hands before you rest?',
      userNotes: 'Helpful reminder to pause and breathe before reacting to work stress.',
      messages: [
        {
          id: 'm1',
          role: 'user',
          text: 'I have been feeling stretched thin and uncertain about the next few months.',
          timestamp: yesterday,
        },
        {
          id: 'm2',
          role: 'mentor',
          text: 'It makes complete sense that uncertainty feels heavy when you are carrying so much. In Philippians 4:6-7, Paul writes from confinement yet invites believers to bring every anxious thought into honest prayer alongside thanksgiving.',
          timestamp: yesterday,
          scriptureReferences: phil4 ? [phil4] : [],
          mentorAction: 'open_hand',
        },
      ],
    },
    {
      id: 'journal_seed_alex_2',
      userId: alexId,
      title: 'Understanding Psalm 23',
      sessionType: 'study',
      studyMode: 'understand_passage',
      guidanceStyle: 'teacher',
      createdAt: twoDaysAgo,
      updatedAt: twoDaysAgo,
      summary:
        'We walked through the opening imagery of Psalm 23, noticing how a shepherd’s care involves both quiet nourishment beside still waters and steady presence in dark valleys.',
      scriptureReferences: psalm23 ? [psalm23] : [],
      takeaway: 'Spiritual rest is not the absence of valleys, but trusting the Shepherd’s guidance through them.',
      reflectionPrompt: 'Where in your routine could you make ten quiet minutes to let your soul be restored?',
      userNotes: '',
      messages: [
        {
          id: 'm3',
          role: 'user',
          text: 'Can we walk through Psalm 23 and what it meant for David?',
          timestamp: twoDaysAgo,
        },
        {
          id: 'm4',
          role: 'mentor',
          text: 'Gladly. Having tended flocks himself, David knew sheep rarely lie down unless they feel safe and fed. Saying "Yahweh is my shepherd" is a declaration of steady trust in God’s attentive care.',
          timestamp: twoDaysAgo,
          scriptureReferences: psalm23 ? [psalm23] : [],
          mentorAction: 'teach',
        },
      ],
    },
    {
      id: 'journal_seed_sam_1',
      userId: samId,
      title: 'Rest for a weary heart',
      sessionType: 'talk',
      guidanceStyle: 'gentle',
      createdAt: yesterday,
      updatedAt: yesterday,
      summary:
        'We sat quietly with Jesus’s invitation in Matthew 11:28-30 to bring weariness rather than trying to appear strong.',
      scriptureReferences: matt11 ? [matt11] : [],
      takeaway: 'You do not have to earn rest before coming to God in prayer.',
      reflectionPrompt: 'What would it look like to lay down one unnecessary expectation today?',
      userNotes: 'Saved so I can revisit this whenever my subscription pauses.',
      messages: [
        {
          id: 'm5',
          role: 'user',
          text: 'I feel tired of trying to hold everything together.',
          timestamp: yesterday,
        },
        {
          id: 'm6',
          role: 'mentor',
          text: 'Thank you for sharing that honestly. In Matthew 11:28-30, Jesus welcomes those who are weary and burdened with gentleness, offering real rest for the soul.',
          timestamp: yesterday,
          scriptureReferences: matt11 ? [matt11] : [],
          mentorAction: 'compassionate',
        },
      ],
    },
  ];

  return {
    users: [alexUser, samUser],
    sessions: [],
    tokens: [],
    journals,
    reports: [],
  };
}

export class InMemoryStoreRepository implements StoreRepository {
  protected state: StoreSnapshot;

  constructor(initial?: StoreSnapshot) {
    this.state = initial ? structuredClone(initial) : buildSeedSnapshot();
  }

  protected persist(): void {
    // No-op in memory
  }

  findUserById(id: string): StoredUser | null {
    const found = this.state.users.find((u) => u.id === id);
    return found ? structuredClone(found) : null;
  }

  findUserByEmail(email: string): StoredUser | null {
    const normalized = email.trim().toLowerCase();
    const found = this.state.users.find((u) => u.email.toLowerCase() === normalized);
    return found ? structuredClone(found) : null;
  }

  createUser(user: StoredUser): StoredUser {
    this.state.users.push(structuredClone(user));
    this.persist();
    return structuredClone(user);
  }

  updateUser(id: string, updater: (user: StoredUser) => StoredUser): StoredUser | null {
    const idx = this.state.users.findIndex((u) => u.id === id);
    if (idx === -1) return null;
    const updated = updater(structuredClone(this.state.users[idx]));
    updated.updatedAt = new Date().toISOString();
    this.state.users[idx] = updated;
    this.persist();
    return structuredClone(updated);
  }

  deleteUser(id: string): boolean {
    const before = this.state.users.length;
    this.state.users = this.state.users.filter((u) => u.id !== id);
    this.state.sessions = this.state.sessions.filter((s) => s.userId !== id);
    this.state.tokens = this.state.tokens.filter((t) => t.userId !== id);
    this.state.journals = this.state.journals.filter((j) => j.userId !== id);
    this.state.reports = this.state.reports.filter((r) => r.userId !== id);
    this.persist();
    return this.state.users.length < before;
  }

  claimPurchaseTokenOwner(params: PurchaseTokenClaimParams): boolean {
    const conflict = this.state.users.find(
      (u) =>
        u.id !== params.userId &&
        u.subscription.purchaseToken &&
        hashPurchaseToken(u.subscription.purchaseToken) === params.purchaseTokenHash
    );
    return !conflict;
  }

  createSession(session: StoredSession): void {
    this.state.sessions.push(structuredClone(session));
    this.persist();
  }

  findSession(tokenHash: string): StoredSession | null {
    const found = this.state.sessions.find((s) => s.tokenHash === tokenHash);
    if (!found) return null;
    if (Date.parse(found.expiresAt) <= Date.now()) {
      this.deleteSession(tokenHash);
      return null;
    }
    return structuredClone(found);
  }

  deleteSession(tokenHash: string): void {
    this.state.sessions = this.state.sessions.filter((s) => s.tokenHash !== tokenHash);
    this.persist();
  }

  deleteSessionsForUser(userId: string): void {
    this.state.sessions = this.state.sessions.filter((s) => s.userId !== userId);
    this.persist();
  }

  createToken(token: StoredToken): void {
    this.state.tokens.push(structuredClone(token));
    this.persist();
  }

  findToken(tokenHash: string, purpose: StoredToken['purpose']): StoredToken | null {
    const found = this.state.tokens.find(
      (t) => t.tokenHash === tokenHash && t.purpose === purpose && !t.used
    );
    if (!found) return null;
    if (Date.parse(found.expiresAt) <= Date.now()) return null;
    return structuredClone(found);
  }

  markTokenUsed(tokenHash: string): void {
    for (const token of this.state.tokens) {
      if (token.tokenHash === tokenHash) {
        token.used = true;
      }
    }
    this.persist();
  }

  listJournals(userId: string): JournalEntry[] {
    return this.state.journals
      .filter((j) => j.userId === userId)
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
      .map((j) => structuredClone(j));
  }

  findJournal(userId: string, entryId: string): JournalEntry | null {
    const found = this.state.journals.find((j) => j.userId === userId && j.id === entryId);
    return found ? structuredClone(found) : null;
  }

  saveJournal(entry: JournalEntry): JournalEntry {
    const idx = this.state.journals.findIndex((j) => j.id === entry.id && j.userId === entry.userId);
    if (idx >= 0) {
      this.state.journals[idx] = structuredClone(entry);
    } else {
      this.state.journals.push(structuredClone(entry));
    }
    this.persist();
    return structuredClone(entry);
  }

  updateJournal(
    userId: string,
    entryId: string,
    updater: (entry: JournalEntry) => JournalEntry
  ): JournalEntry | null {
    const idx = this.state.journals.findIndex((j) => j.userId === userId && j.id === entryId);
    if (idx === -1) return null;
    const updated = updater(structuredClone(this.state.journals[idx]));
    updated.updatedAt = new Date().toISOString();
    this.state.journals[idx] = updated;
    this.persist();
    return structuredClone(updated);
  }

  deleteJournal(userId: string, entryId: string): boolean {
    const before = this.state.journals.length;
    this.state.journals = this.state.journals.filter((j) => !(j.userId === userId && j.id === entryId));
    this.persist();
    return this.state.journals.length < before;
  }

  deleteAllJournals(userId: string): number {
    const before = this.state.journals.length;
    this.state.journals = this.state.journals.filter((j) => j.userId !== userId);
    this.persist();
    return before - this.state.journals.length;
  }

  createReport(report: StoredReport): StoredReport {
    this.state.reports.push(structuredClone(report));
    this.persist();
    return structuredClone(report);
  }
}

export class JsonFileStoreRepository extends InMemoryStoreRepository {
  private readonly filePath: string;

  constructor(filePath: string = path.resolve(process.cwd(), 'data/bible-nova-voice-store.json')) {
    let loaded: StoreSnapshot | undefined;
    if (fs.existsSync(filePath)) {
      try {
        loaded = JSON.parse(fs.readFileSync(filePath, 'utf8')) as StoreSnapshot;
      } catch {
        loaded = undefined;
      }
    }
    super(loaded);
    this.filePath = filePath;
    if (!fs.existsSync(filePath)) {
      this.persist();
    }
  }

  protected override persist(): void {
    const dir = path.dirname(this.filePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const tmp = `${this.filePath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.state, null, 2), 'utf8');
    fs.renameSync(tmp, this.filePath);
  }
}
