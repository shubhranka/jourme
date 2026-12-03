import { useQuery } from '@tanstack/react-query';

import type { Progress } from '@/data/types';

import { useUserId } from './auth';
import { entryKeys } from './entries';
import { supabase } from './supabase';

// What get_progress() returns (one jsonb value; see the progress_journal migration).
type ProgressJson = {
  today: string;
  scored: number;
  weeks: { start: string; score: number | null; entries: number }[];
  tracker: {
    slug: string;
    name: string;
    total: number;
    first_seen: string;
    last_30: number;
    last_14: number;
    prev_14: number;
    in_last_6: number;
    correct_in_last_6: number;
  }[];
  crutch: { word: string; uses: number; alternatives: string[] | null }[];
};

export function useProgress() {
  const uid = useUserId();
  return useQuery({
    queryKey: entryKeys.progress(uid),
    enabled: !!uid,
    queryFn: async (): Promise<Progress> => {
      const { data, error } = await supabase.rpc('get_progress');
      if (error) throw error;
      const p = data as unknown as ProgressJson;
      return {
        today: p.today,
        scored: p.scored,
        weeks: p.weeks,
        tracker: p.tracker.map((t) => ({
          slug: t.slug,
          name: t.name,
          total: t.total,
          firstSeen: t.first_seen,
          last30: t.last_30,
          last14: t.last_14,
          prev14: t.prev_14,
          inLast6: t.in_last_6,
          correctInLast6: t.correct_in_last_6,
        })),
        crutchWords: p.crutch.map((c) => ({ word: c.word, count: c.uses, alternatives: c.alternatives ?? [] })),
      };
    },
  });
}
