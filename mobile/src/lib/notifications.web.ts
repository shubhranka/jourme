// The web build has no nudges (it's only used for development checks). Same API as
// notifications.ts, doing nothing.
export type NudgePermission = 'granted' | 'ask' | 'blocked' | 'unsupported';

export const pushAvailable = false;

export async function askNudgePermission(): Promise<NudgePermission> {
  return 'unsupported';
}

export function useNudgePermission(): NudgePermission | undefined {
  return 'unsupported';
}

export function openNotificationSettings(): void {}

export function usePushRegistration(_userId: string | undefined, _storedToken: string | null | undefined) {}

export async function forgetDevice(): Promise<void> {}

export function useNudgeTaps(_enabled: boolean) {}
