// Domain shapes the screens render. Phase 1 fills them from mock.ts; later phases from Supabase.

export type Mood = 'happy' | 'grateful' | 'calm' | 'stressed';

export type Persona = 'cheerleader' | 'professor' | 'friend';

export type LocalDate = string; // YYYY-MM-DD in the writer's timezone

// Character offsets into Entry.transcript. Grammar fixes carry a replacement; vocab
// upgrades only mark the phrase (the suggestion lives in the matching note).
export type Correction =
  | { kind: 'grammar'; start: number; end: number; replacement: string }
  | { kind: 'vocab'; start: number; end: number };

export type NoteTag = { kind: 'grammar' | 'vocab'; label: string };

export type CoachNote = { title: string; body: string; tag: NoteTag };

// A coached entry, as the feedback screen shows it.
export type Entry = {
  id: string;
  number: number;
  localDate: LocalDate;
  mood: Mood;
  justListen: boolean;
  transcript: string;
  persona: Persona;
  coachReply: string;
  corrections: Correction[];
  notes: CoachNote[];
  nativeVersion: string | null;
  nativeScore: number | null; // null for Just Listen
  scoreDeltaVsLastWeek: number | null; // null without scores the week before
  avgSentenceLength: number;
};

export type WeekDayState = 'done' | 'today' | 'empty';

export type Streak = {
  days: number;
  writtenToday: boolean;
  week: WeekDayState[]; // Monday first
  today: LocalDate; // the journal day (rolls over at 4 AM)
};

export type Prompt = { id: number; text: string };

// uploading → uploaded → processing → ready | failed (the coach, Phase 4)
export type EntryStatus = 'uploading' | 'uploaded' | 'processing' | 'ready' | 'failed';

// A saved entry as listed on Today.
export type EntrySummary = {
  id: string;
  number: number;
  localDate: LocalDate;
  status: EntryStatus;
  justListen: boolean;
  pageCount: number;
  mood: Mood | null; // set once coached
  transcript: string | null;
  noteCount: number;
};

export type EntryPage = { index: number; url: string | null };

export type SavedEntry = EntrySummary & {
  pages: EntryPage[];
  heavy: boolean;
  safetyFlag: boolean;
  savedAt: string | null;
  // The writer fixed the transcript; the coach reads that text, not the photos.
  transcriptEdited: boolean;
  // Words the coach couldn't read with confidence (shown when fixing the text).
  uncertainWords: string[];
  // Why the last coaching attempt failed, when it's something the writer can act on.
  failReason: { kind: 'no_handwriting' } | { kind: 'too_many_pages'; max: number } | null;
  feedback: Entry | null; // when status is ready
};

export type TrackerStatus = 'needs-work' | 'improving' | 'new' | 'mastered';

// get_progress() counts per error type; windows count journal days back from today.
export type TrackerCounts = {
  slug: string;
  name: string;
  total: number; // all time
  firstSeen: LocalDate;
  last30: number; // the last 30 days, today included
  last14: number; // the last 14 days
  prev14: number; // the 14 days before those
  inLast6: number; // how many of the writer's last 6 scored entries had this mistake
  correctInLast6: number; // and how many of them used it correctly
};

export type TrackerRow = {
  slug: string;
  name: string;
  status: TrackerStatus;
  count30d: number;
  severity: number; // 0..1, bar width for unmastered rows
};

export type CrutchWord = { word: string; count: number; alternatives: string[] };

// One journal week (Monday first): the average Native-like score, or null without scored entries.
export type WeekScore = { start: LocalDate; score: number | null; entries: number };

export type Progress = {
  today: LocalDate;
  scored: number; // entries Coach has scored, all time
  weeks: WeekScore[]; // the last 8, oldest first
  tracker: TrackerCounts[];
  crutchWords: CrutchWord[]; // top 3 of the last 30 days
};

// A saved entry in the Journal's month calendar.
export type CalendarEntry = {
  id: string;
  number: number;
  localDate: LocalDate;
  status: EntryStatus;
  justListen: boolean;
  mood: Mood | null;
  excerpt: string | null; // the start of the transcript, once read
};

// A part of a search snippet; `match` parts are the words searched for.
export type SnippetPart = { text: string; match: boolean };

export type SearchResult = {
  id: string;
  number: number;
  localDate: LocalDate;
  mood: Mood | null;
  justListen: boolean;
  snippet: SnippetPart[];
};

export type SearchResults = { total: number; results: SearchResult[] };

// The latest read entry from this day in an earlier year.
export type OnThisDay = {
  id: string;
  localDate: LocalDate;
  mood: Mood | null;
  excerpt: string;
  todayMood: Mood | null; // what Coach read today, if anything
};

// The learner's settings (the `profiles` row).
export type Profile = {
  name: string;
  persona: Persona;
  nudgeTime: string; // HH:mm, in `timezone`
  nudgeEnabled: boolean;
  pushToken?: string | null; // the device nudges go to; set by the app's registration, not edited
  nativeLanguage: string;
  learningGoal: string;
  offerJustListen: boolean;
  timezone: string; // IANA, e.g. "Asia/Kolkata"
};

export type ProfileStats = {
  entryCount: number;
  wordCount: number;
  pageCount: number;
};
