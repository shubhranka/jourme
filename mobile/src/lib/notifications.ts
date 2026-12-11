// The daily nudge on the phone: notification permission, this device's push token, and what a
// tap on a nudge opens. The server decides when to send (supabase/functions/send-nudges).
// Web has no nudges: see notifications.web.ts.
import { isRunningInExpoGo } from 'expo';
import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { AndroidImportance, IosAuthorizationStatus } from 'expo-notifications';
import { router, usePathname } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { AppState, Linking, Platform } from 'react-native';

import { supabase } from './supabase';

// granted: nudges can show. ask: the system prompt can still be shown. blocked: only the phone's
// settings can turn them on. unsupported: no notifications on this platform (web).
export type NudgePermission = 'granted' | 'ask' | 'blocked' | 'unsupported';

// The server sends nudges on this channel; Android drops a push for a channel the phone lacks.
const NUDGE_CHANNEL = 'nudges';

const projectId: string | undefined = Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;

// Push needs the EAS project id (app.json → extra.eas.projectId) and, on Android, a development
// build: Expo Go on Android can't receive pushes. Permission and taps still work without it.
export const pushAvailable = !!projectId && !(Platform.OS === 'android' && isRunningInExpoGo());

// While Jourme is open, Today already shows the prompt, so a nudge arriving then stays hidden.
Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: false, shouldShowList: false, shouldPlaySound: false, shouldSetBadge: false }),
});

function toPermission(s: Notifications.NotificationPermissionsStatus): NudgePermission {
  const ios = s.ios?.status;
  if (s.granted || ios === IosAuthorizationStatus.PROVISIONAL || ios === IosAuthorizationStatus.EPHEMERAL) {
    return 'granted';
  }
  return s.canAskAgain ? 'ask' : 'blocked';
}

async function readPermission(): Promise<NudgePermission> {
  const permission = toPermission(await Notifications.getPermissionsAsync());
  // Android lets people switch off one channel while the app may still notify.
  if (permission === 'granted' && Platform.OS === 'android') {
    const channel = await Notifications.getNotificationChannelAsync(NUDGE_CHANNEL).catch(() => null);
    if (channel?.importance === AndroidImportance.NONE) return 'blocked';
  }
  return permission;
}

// Creating it again only updates the name and description; the person's own choices stay.
// Expo Go on Android (SDK 58) rejects every channel call with a native NullPointerException, so
// failures are ignored here and in readPermission(); development builds create the channel fine.
async function ensureChannel(): Promise<void> {
  if (Platform.OS !== 'android') return;
  await Notifications.setNotificationChannelAsync(NUDGE_CHANNEL, {
    name: 'Daily nudge',
    description: 'A reminder with tonight’s prompt, if you haven’t written yet',
    importance: AndroidImportance.DEFAULT,
  }).catch(() => {});
}

const permissionListeners = new Set<() => void>();

// Shows the system prompt if it still can. On Android 13+ the prompt needs a channel first.
export async function askNudgePermission(): Promise<NudgePermission> {
  await ensureChannel();
  let permission = await readPermission();
  if (permission === 'ask') {
    permission = toPermission(await Notifications.requestPermissionsAsync({ ios: { allowAlert: true, allowSound: true, allowBadge: false } }));
  }
  permissionListeners.forEach((refresh) => refresh());
  return permission;
}

// undefined until read. Read again whenever the app comes back to the front, e.g. from the
// phone's settings, and after askNudgePermission().
export function useNudgePermission(): NudgePermission | undefined {
  const [permission, setPermission] = useState<NudgePermission>();
  useEffect(() => {
    let live = true;
    const refresh = () => {
      readPermission().then((p) => live && setPermission(p), () => {});
    };
    refresh();
    permissionListeners.add(refresh);
    const sub = AppState.addEventListener('change', (state) => state === 'active' && refresh());
    return () => {
      live = false;
      permissionListeners.delete(refresh);
      sub.remove();
    };
  }, []);
  return permission;
}

export function openNotificationSettings(): void {
  Linking.openSettings();
}

let deviceToken: string | null = null; // this device's Expo push token, once fetched
let savedFor: string | null = null; // "<user id> <token>" last written this session

// Keeps the signed-in profile pointing at this device, so nudges come here. One device per
// account: the one that opened Jourme last. Runs again on each return to the app, which retries a
// registration that failed offline and catches a token the phone replaced.
export function usePushRegistration(userId: string | undefined, storedToken: string | null | undefined) {
  const permission = useNudgePermission();
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!pushAvailable) return;
    const tokens = Notifications.addPushTokenListener(() => {
      deviceToken = null;
      setAttempt((n) => n + 1);
    });
    const app = AppState.addEventListener('change', (state) => state === 'active' && setAttempt((n) => n + 1));
    return () => {
      tokens.remove();
      app.remove();
    };
  }, []);

  useEffect(() => {
    if (!pushAvailable || !userId || storedToken === undefined || permission !== 'granted') return;
    if (deviceToken && (deviceToken === storedToken || savedFor === `${userId} ${deviceToken}`)) return;
    (async () => {
      await ensureChannel();
      const token = deviceToken ?? (await Notifications.getExpoPushTokenAsync({ projectId })).data;
      deviceToken = token;
      if (token === storedToken) return;
      const { error } = await supabase.rpc('set_push_token', { p_token: token });
      if (error) throw error;
      savedFor = `${userId} ${token}`;
    })().catch((e) => {
      if (__DEV__) console.warn('Couldn’t register for nudges', e);
    });
  }, [userId, storedToken, permission, attempt]);
}

// Before signing out: stop nudging this device for this account. Gives up after 3 s (offline);
// the next account to sign in here takes the token over anyway.
export async function forgetDevice(): Promise<void> {
  savedFor = null;
  if (!deviceToken) return;
  const clear = Promise.resolve(supabase.rpc('clear_push_token', { p_token: deviceToken })).catch(() => {});
  await Promise.race([clear, new Promise((resolve) => setTimeout(resolve, 3000))]);
}

// Tapping a nudge opens Today, whether Jourme was closed, in the background or on another
// screen. A scan in progress is left alone, so its pages aren't lost.
export function useNudgeTaps(enabled: boolean) {
  const pathname = usePathname();
  const current = useRef(pathname);
  useEffect(() => {
    current.current = pathname;
  }, [pathname]);

  useEffect(() => {
    if (!enabled) return;
    const handled = new Set<string>();
    const open = (response: Notifications.NotificationResponse | null) => {
      if (!response || response.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER) return;
      const id = response.notification.request.identifier;
      if (handled.has(id)) return;
      handled.add(id);
      Notifications.clearLastNotificationResponse();
      if (response.notification.request.content.data?.url !== '/' || current.current === '/scan') return;
      router.navigate('/');
    };
    open(Notifications.getLastNotificationResponse());
    const sub = Notifications.addNotificationResponseReceivedListener(open);
    return () => sub.remove();
  }, [enabled]);
}
