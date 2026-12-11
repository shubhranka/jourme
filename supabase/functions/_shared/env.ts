// Empty values and the Supabase CLI's unresolved "env(NAME)" placeholders (a secret listed in
// config.toml but missing from .env) count as unset.
export function cleanEnv(value: string | undefined): string | undefined {
  const v = value?.trim();
  return !v || /^env\(.*\)$/.test(v) ? undefined : v;
}
