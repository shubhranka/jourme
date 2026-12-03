import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';

import type { CalendarEntry, LocalDate, Mood, OnThisDay, SearchResults } from '@/data/types';

import { useUserId } from './auth';
import { entryKeys } from './entries';
import { supabase } from './supabase';
import { snippetParts } from './text';

// A single letter matches too much to be useful.
export const MIN_SEARCH_CHARS = 2;

// The saved entries of the month starting on `month` (YYYY-MM-01), oldest first.
export function useMonthEntries(month: LocalDate) {
  const uid = useUserId();
  return useQuery({
    queryKey: entryKeys.month(uid, month),
    enabled: !!uid,
    queryFn: async (): Promise<CalendarEntry[]> => {
      const { data, error } = await supabase.rpc('get_month_entries', { p_month: month });
      if (error) throw error;
      return data.map((e) => ({
        id: e.id,
        number: e.entry_number ?? 0,
        localDate: e.local_date,
        status: e.status,
        justListen: e.just_listen,
        mood: (e.mood as Mood | null) ?? null,
        excerpt: (e.excerpt as string | null) ?? null,
      }));
    },
  });
}

// Full-text search over the writer's pages. Pass a debounced, trimmed query; the last results
// stay on screen while the next ones load.
export function useSearchEntries(query: string) {
  const uid = useUserId();
  return useQuery({
    queryKey: entryKeys.search(uid, query),
    enabled: !!uid && query.length >= MIN_SEARCH_CHARS,
    placeholderData: keepPreviousData,
    staleTime: 60_000,
    queryFn: async (): Promise<SearchResults> => {
      const { data, error } = await supabase.rpc('search_entries', { p_query: query });
      if (error) throw error;
      return {
        total: data[0]?.total ?? 0,
        results: data.map((r) => ({
          id: r.id,
          number: r.entry_number ?? 0,
          localDate: r.local_date,
          mood: (r.mood as Mood | null) ?? null,
          justListen: r.just_listen,
          snippet: snippetParts(r.snippet ?? ''),
        })),
      };
    },
  });
}

// The latest read entry from this day in an earlier year, or null.
export function useOnThisDay() {
  const uid = useUserId();
  return useQuery({
    queryKey: entryKeys.onThisDay(uid),
    enabled: !!uid,
    queryFn: async (): Promise<OnThisDay | null> => {
      const { data, error } = await supabase.rpc('get_on_this_day').maybeSingle();
      if (error) throw error;
      if (!data) return null;
      return {
        id: data.id,
        localDate: data.local_date,
        mood: (data.mood as Mood | null) ?? null,
        excerpt: data.excerpt ?? '',
        todayMood: (data.today_mood as Mood | null) ?? null,
      };
    },
  });
}

export function useDebounced<T>(value: T, ms: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return debounced;
}
