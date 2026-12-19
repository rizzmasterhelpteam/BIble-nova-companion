import { changeScreen } from '../hooks/useScreenState';
import { useScreenScroll } from '../hooks/useScreenScroll';
import { useLayoutEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  MessageCircle,
  Search,
  Trash2,
} from 'lucide-react';
import { getGuidanceStyleLabel, type JournalEntry } from '../../shared/types';
import { GoldFlourish, OliveSprig, ParchmentSheet } from '../components/SanctuaryThemeKit';
import { ScriptureCard } from '../components/ScriptureCard';
import { api } from '../services/api';

type JournalFilter = 'all' | 'talk' | 'study';

function formatJournalDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(date);
}

export function JournalScreens({
  refreshNonce,
  onStartTalk,
  onStartStudy,
}: {
  refreshNonce: number;
  onStartTalk?: () => void;
  onStartStudy?: () => void;
}) {
  const [entries, setEntries] = useState<JournalEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<JournalFilter>('all');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  useScreenScroll(selectedId);

  // Detail editing state
  const [editTitle, setEditTitle] = useState('');
  const [editNotes, setEditNotes] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);
  const [saveToast, setSaveToast] = useState<string | null>(null);
  const [showTranscript, setShowTranscript] = useState(false);
  const [copiedRefs, setCopiedRefs] = useState(false);

  // Safe inline deletion confirmations (never window.confirm)
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [confirmDeleteAll, setConfirmDeleteAll] = useState(false);

  const loadEntries = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.listJournals();
      setEntries(res.entries);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load your Spiritual Journal.');
    } finally {
      setLoading(false);
    }
  };

  useLayoutEffect(() => {
    void loadEntries();
  }, [refreshNonce]);

  const selectedEntry = useMemo(
    () => entries.find((e) => e.id === selectedId) || null,
    [entries, selectedId]
  );

  const openEntry = (entry: JournalEntry) => {
    changeScreen(() => {
      setSelectedId(entry.id);
      setEditTitle(entry.title);
      setEditNotes(entry.userNotes || '');
      setShowTranscript(false);
      setSaveToast(null);
      setCopiedRefs(false);
      setConfirmDeleteId(null);
    });
  };

  const filteredEntries = useMemo(() => {
    const q = query.trim().toLowerCase();
    return entries.filter((entry) => {
      if (filter !== 'all' && entry.sessionType !== filter) return false;
      if (!q) return true;
      const refText = entry.scriptureReferences.map((r) => `${r.reference} ${r.text}`).join(' ');
      return (
        entry.title.toLowerCase().includes(q) ||
        entry.summary.toLowerCase().includes(q) ||
        entry.takeaway.toLowerCase().includes(q) ||
        entry.userNotes.toLowerCase().includes(q) ||
        refText.toLowerCase().includes(q)
      );
    });
  }, [entries, filter, query]);

  const handleSaveChanges = async () => {
    if (!selectedEntry || savingEdit) return;
    setSavingEdit(true);
    setSaveToast(null);
    try {
      const res = await api.updateJournal(selectedEntry.id, {
        title: editTitle.trim() || selectedEntry.title,
        userNotes: editNotes,
      });
      setEntries((prev) => prev.map((e) => (e.id === res.entry.id ? res.entry : e)));
      setSaveToast('Reflection saved.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update journal entry.');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleDeleteEntry = async (id: string) => {
    try {
      await api.deleteJournal(id);
      changeScreen(() => {
        setEntries((prev) => prev.filter((e) => e.id !== id));
        setSelectedId(null);
        setConfirmDeleteId(null);
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete entry.');
    }
  };

  const handleDeleteAll = async () => {
    try {
      await api.deleteAllJournals();
      setEntries([]);
      setSelectedId(null);
      setConfirmDeleteAll(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete entries.');
    }
  };

  const handleCopyReferences = async (entry: JournalEntry) => {
    const lines = entry.scriptureReferences.map(
      (r) => `${r.reference} (${r.translation}): "${r.text}"`
    );
    const payload = lines.length > 0 ? lines.join('\n') : entry.title;
    try {
      await navigator.clipboard.writeText(payload);
      setCopiedRefs(true);
      setTimeout(() => setCopiedRefs(false), 2500);
    } catch {
      // Fallback ignored gracefully
    }
  };

  const handleExportEntry = (entry: JournalEntry) => {
    const blob = new Blob([JSON.stringify(entry, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `bible-voice-journal-${entry.id}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // ==================== DETAIL VIEW ====================
  if (selectedEntry) {
    return (
      <div className="mx-auto flex w-full max-w-[660px] flex-col gap-2 sm:gap-4 lg:pb-8">
        <div className="flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => changeScreen(() => setSelectedId(null))}
            className="inline-flex h-10 items-center gap-1.5 rounded-full border border-[#F8E2A8]/50 bg-[#2A331C]/75 px-4 text-xs font-bold text-[#FFFDF7] shadow-md backdrop-blur-md hover:bg-[#2A331C]/95"
          >
            <ArrowLeft className="h-4 w-4" />
            <span>All Journal entries</span>
          </button>

          <button
            type="button"
            onClick={() => handleExportEntry(selectedEntry)}
            className="inline-flex h-10 items-center gap-1.5 rounded-full border border-[#F8E2A8]/50 bg-[#2A331C]/75 px-4 text-xs font-bold text-[#FFFDF7] shadow-md backdrop-blur-md hover:bg-[#2A331C]/95"
          >
            <Download className="h-3.5 w-3.5 text-[#F6C84C]" />
            <span>Export JSON</span>
          </button>
        </div>

        <ParchmentSheet>
          <article className="space-y-5">
            <header className="space-y-2 border-b border-[#D7C7A0] pb-4">
              <p className="text-xs font-bold text-[#8C5B14]">
                {selectedEntry.sessionType === 'talk' ? 'Talk Session' : 'Bible Study'} ·{' '}
                {getGuidanceStyleLabel(selectedEntry.guidanceStyle)} ·{' '}
                {formatJournalDate(selectedEntry.createdAt)}
              </p>
              <div>
                <label htmlFor="journal-edit-title" className="sr-only">
                  Journal entry title
                </label>
                <input
                  id="journal-edit-title"
                  type="text"
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                  className="w-full rounded-xl border border-transparent bg-transparent font-serif text-2xl font-bold text-[#1D1810] transition-colors hover:border-[#D7C7A0] focus:border-[#D99216] focus:bg-[#FFFDF7] focus:px-3 focus:py-1.5 sm:text-3xl"
                />
              </div>
            </header>

            <section>
              <h2 className="text-xs font-bold uppercase tracking-wide text-[#8C5B14]">
                What we explored
              </h2>
              <p className="mt-1.5 font-serif text-base leading-relaxed text-[#1D1810]">
                {selectedEntry.summary}
              </p>
            </section>

            {selectedEntry.scriptureReferences.length > 0 && (
              <section className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-xs font-bold uppercase tracking-wide text-[#8C5B14]">
                    Scripture to remember
                  </h2>
                  <button
                    type="button"
                    onClick={() => void handleCopyReferences(selectedEntry)}
                    className="inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-xs font-bold text-[#8C570A] hover:bg-[#F3E4BE]"
                  >
                    {copiedRefs ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                    <span>{copiedRefs ? 'Copied references' : 'Copy Scripture references'}</span>
                  </button>
                </div>
                <div className="space-y-2.5">
                  {selectedEntry.scriptureReferences.map((sc) => (
                    <ScriptureCard key={sc.reference} scripture={sc} variant="parchment" />
                  ))}
                </div>
              </section>
            )}

            <section className="parchment-tile-selected rounded-2xl p-4">
              <h2 className="text-xs font-bold uppercase tracking-wide text-[#7E500A]">
                Today&apos;s takeaway
              </h2>
              <p className="mt-1.5 text-sm font-medium leading-relaxed text-[#1D1810]">
                {selectedEntry.takeaway}
              </p>
              {selectedEntry.reflectionPrompt && (
                <p className="mt-2.5 font-serif text-sm italic text-[#4B4132]">
                  {selectedEntry.reflectionPrompt}
                </p>
              )}
            </section>

            <section className="space-y-2.5">
              <label
                htmlFor="journal-notes"
                className="block text-xs font-bold uppercase tracking-wide text-[#8C5B14]"
              >
                Personal reflection
              </label>
              <textarea
                id="journal-notes"
                rows={4}
                value={editNotes}
                onChange={(e) => setEditNotes(e.target.value)}
                placeholder="Add your own prayer, thoughts, or notes to revisit later..."
                className="parchment-input w-full rounded-2xl p-4 text-sm leading-relaxed"
              />
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="text-xs font-bold text-[#3D6A23]">{saveToast || ''}</div>
                <button
                  type="button"
                  disabled={savingEdit}
                  onClick={() => void handleSaveChanges()}
                  className="btn-gold-gloss inline-flex h-11 items-center gap-2 rounded-full px-6 text-sm font-bold disabled:opacity-50"
                >
                  <Check className="h-4 w-4" />
                  <span>{savingEdit ? 'Saving...' : 'Save changes'}</span>
                </button>
              </div>
            </section>

            <section className="border-t border-[#D7C7A0] pt-4">
              <button
                type="button"
                onClick={() => setShowTranscript((v) => !v)}
                aria-expanded={showTranscript}
                className="parchment-tile flex min-h-[48px] w-full items-center justify-between rounded-2xl px-4 text-sm font-bold text-[#1D1810]"
              >
                <span>View full exchange ({selectedEntry.messages.length} messages)</span>
                {showTranscript ? (
                  <ChevronUp className="h-4 w-4 text-[#8C5B14]" />
                ) : (
                  <ChevronDown className="h-4 w-4 text-[#8C5B14]" />
                )}
              </button>

              {showTranscript && (
                <div className="mt-3 space-y-2.5">
                  {selectedEntry.messages.length === 0 ? (
                    <p className="rounded-2xl border border-[#D8C69E] bg-[#FFFDF7] p-4 text-xs text-[#5C4E38]">
                      No full transcript was stored for this entry (transcript saving may have been turned off).
                    </p>
                  ) : (
                    selectedEntry.messages.map((m) => (
                      <div
                        key={m.id}
                        className={`rounded-2xl p-3.5 text-sm leading-relaxed ${
                          m.role === 'user'
                            ? 'border border-[#D99216]/45 bg-[#FCE7AE] text-[#1D1810]'
                            : 'border border-[#D8C69E] bg-[#FFFDF7] text-[#1D1810]'
                        }`}
                      >
                        <p className="mb-1 text-xs font-bold text-[#7A5615]">
                          {m.role === 'user' ? 'You' : 'Bible Voice'}
                        </p>
                        <p className={m.role === 'mentor' ? 'font-serif' : ''}>{m.text}</p>
                      </div>
                    ))
                  )}
                </div>
              )}
            </section>

            <footer className="border-t border-[#D7C7A0] pt-4">
              {confirmDeleteId === selectedEntry.id ? (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#D9822B] bg-[#FFF2DF] p-4">
                  <span className="text-sm font-semibold text-[#7A3B08]">
                    Permanently remove this journal entry?
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(null)}
                      className="btn-cream-outline h-10 rounded-full px-4 text-xs font-bold"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDeleteEntry(selectedEntry.id)}
                      className="h-10 rounded-full bg-[#A83C34] px-4 text-xs font-bold text-white hover:bg-[#BF483F]"
                    >
                      Delete permanently
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmDeleteId(selectedEntry.id)}
                  className="inline-flex h-10 items-center gap-2 text-xs font-bold text-[#8E3B36] hover:underline"
                >
                  <Trash2 className="h-4 w-4" />
                  <span>Delete this entry</span>
                </button>
              )}
            </footer>
          </article>
        </ParchmentSheet>
      </div>
    );
  }

  // ==================== JOURNAL LIST VIEW ====================
  return (
    <div className="mx-auto flex w-full max-w-[660px] flex-col gap-2 sm:gap-4 lg:pb-8">
      {/* Storybook Sky Header */}
      <header className="relative z-10 mx-auto rounded-3xl bg-[radial-gradient(ellipse_at_center,rgba(255,248,225,0.92)_0%,rgba(255,248,225,0.58)_52%,rgba(255,248,225,0)_82%)] px-3 py-2 text-center sm:px-6">
        <div className="inline-flex items-center justify-center gap-1.5">
          <OliveSprig side="left" className="h-9 w-7 -rotate-45 opacity-95 drop-shadow" />
          <h1 className="font-serif text-[clamp(22px,7vw,30px)] font-bold leading-none text-[#1D1810] sm:text-[38px]">
            Spiritual Journal
          </h1>
          <OliveSprig side="right" className="h-9 w-7 rotate-45 opacity-95 drop-shadow" />
        </div>
        <GoldFlourish className="mt-1 w-36" />
        <p className="mt-1 text-sm font-semibold text-[#1D1810]">
          A quiet treasury of your reflections, passages, and personal takeaways.
        </p>
      </header>

      <ParchmentSheet showSprigs={false} className="p-3 sm:p-6">
        {/* Search & Filter */}
        <div className="mb-3 flex flex-col gap-2 sm:flex-row sm:items-center">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6B5D45]" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search title, verse or reflection"
              aria-label="Search journal entries"
              className="parchment-input h-11 w-full rounded-full pl-10 pr-4 text-sm font-medium"
            />
          </div>

          <div className="grid grid-cols-3 items-center gap-1 rounded-full border border-[#C6B892] bg-[#FFFDF7] p-1 sm:flex">
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'talk', label: 'Talk' },
                { id: 'study', label: 'Study' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id)}
                aria-pressed={filter === tab.id}
                className={`h-9 rounded-full px-4 text-xs font-bold transition-colors ${
                  filter === tab.id
                    ? 'btn-gold-gloss text-[#1D1810]'
                    : 'text-[#5C4E38] hover:text-[#1D1810]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {entries.length > 0 && !confirmDeleteAll && (
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => setConfirmDeleteAll(true)}
              className="inline-flex items-center gap-1.5 text-xs font-bold text-[#8E3B36] hover:underline"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>Delete all</span>
            </button>
          </div>
        )}

        {confirmDeleteAll && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#D9822B] bg-[#FFF2DF] p-4">
            <p className="text-xs font-semibold text-[#7A3B08]">
              Delete all {entries.length} saved Spiritual Journal entries? This cannot be undone.
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteAll(false)}
                className="btn-cream-outline h-9 rounded-full px-3.5 text-xs font-bold"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleDeleteAll()}
                className="h-9 rounded-full bg-[#A83C34] px-4 text-xs font-bold text-white"
              >
                Delete all entries
              </button>
            </div>
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="rounded-2xl border border-[#D9822B] bg-[#FFF2DF] px-4 py-3 text-sm font-medium text-[#7A3B08]"
          >
            {error}
          </div>
        )}

        {/* Loading / Empty / Entries */}
        {loading ? (
          <div className="space-y-3">
            {[1, 2].map((n) => (
              <div key={n} className="h-32 animate-pulse rounded-2xl bg-[#EEDFB8]" />
            ))}
          </div>
        ) : filteredEntries.length === 0 ? (
          <div className="rounded-2xl border border-[#D8C69E] bg-[#FFFDF7] px-4 py-5 text-center sm:p-8">
            <h2 className="font-serif text-2xl font-bold text-[#1D1810]">
              {entries.length === 0 ? 'Your journey begins here.' : 'No matching reflections found.'}
            </h2>
            <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-[#4B4132]">
              {entries.length === 0
                ? 'Save reflections from your Talk conversations and Guided Bible Studies to build a personal treasury of Scripture and takeaways.'
                : 'Try adjusting your search phrase or switching between All, Talk, and Study.'}
            </p>
            {entries.length === 0 && onStartTalk && onStartStudy && (
              <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={onStartTalk}
                  className="btn-gold-gloss inline-flex h-12 items-center gap-2 rounded-full px-6 text-sm font-bold"
                >
                  <MessageCircle className="h-4 w-4" />
                  <span>Start a conversation</span>
                </button>
                <button
                  type="button"
                  onClick={onStartStudy}
                  className="btn-cream-outline inline-flex h-12 items-center gap-2 rounded-full px-6 text-sm font-bold"
                >
                  <BookOpen className="h-4 w-4 text-[#3D4B26]" />
                  <span>Explore Bible Study</span>
                </button>
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-3">
            {filteredEntries.map((entry) => (
              <button
                key={entry.id}
                type="button"
                onClick={() => openEntry(entry)}
                className="parchment-tile flex w-full flex-col justify-between rounded-[22px] p-4.5 text-left"
              >
                <div>
                  <p className="text-xs font-bold text-[#8C5B14]">
                    {entry.sessionType === 'talk' ? 'Talk' : 'Bible Study'} ·{' '}
                    {getGuidanceStyleLabel(entry.guidanceStyle)} · {formatJournalDate(entry.createdAt)}
                  </p>
                  <h2 className="mt-1.5 font-serif text-xl font-bold text-[#1D1810]">
                    {entry.title}
                  </h2>
                  <p className="mt-1.5 line-clamp-2 text-sm leading-relaxed text-[#4B4132]">
                    {entry.summary}
                  </p>
                </div>

                <div className="mt-3 space-y-1.5 border-t border-[#E3D5B4] pt-2.5">
                  {entry.scriptureReferences.length > 0 && (
                    <p className="text-xs font-bold text-[#9A630D]">
                      {entry.scriptureReferences.map((r) => r.reference).join(' · ')}
                    </p>
                  )}
                  <p className="line-clamp-2 font-serif text-xs text-[#2D2418]">{entry.takeaway}</p>
                </div>
              </button>
            ))}
          </div>
        )}
      </ParchmentSheet>
    </div>
  );
}
