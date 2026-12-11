import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Button, IconButton } from '@/components/buttons';
import { CheckRow, FieldError } from '@/components/form';
import { FIELD_COPY, GoalField, LanguageField, NameField, NudgeTimeField } from '@/components/profile-fields';
import { Text } from '@/components/text';
import type { Profile } from '@/data/types';
import { useBottomInset } from '@/lib/keyboard';
import { askNudgePermission, openNotificationSettings, useNudgePermission } from '@/lib/notifications';
import { nudgeIsOn, saveErrorMessage, useProfile, useUpdateProfile } from '@/lib/profile';
import { colors, em, fonts, gutter, radii } from '@/theme/tokens';

// Settings edited in this sheet, keyed by the URL segment (/settings/goal). Persona and the
// Just Listen toggle change in place on You & Coach.
const TEXT_FIELDS = {
  name: 'name',
  language: 'nativeLanguage',
  goal: 'learningGoal',
} as const satisfies Record<string, keyof Profile>;

type TextFieldName = keyof typeof TEXT_FIELDS;

const isTextField = (f: string | undefined): f is TextFieldName => !!f && f in TEXT_FIELDS;

export default function EditSettingScreen() {
  const { field } = useLocalSearchParams<{ field: string }>();
  const profile = useProfile();
  if (!profile) return null;
  if (field === 'nudge') return <NudgeEditor profile={profile} />;
  if (!isTextField(field)) return null;
  return <TextEditor field={field} initial={profile[TEXT_FIELDS[field]]} />;
}

function useClose() {
  const router = useRouter();
  return () => (router.canGoBack() ? router.back() : router.replace('/you'));
}

function TextEditor({ field, initial }: { field: TextFieldName; initial: string }) {
  const close = useClose();
  const update = useUpdateProfile();
  const [value, setValue] = useState(initial);

  const save = async () => {
    if (value.trim() === '' || update.isPending) return;
    if (value.trim() === initial) return close();
    try {
      await update.mutateAsync({ [TEXT_FIELDS[field]]: value });
      close();
    } catch {
      // Shown below from update.error; the old value is back in place.
    }
  };

  return (
    <Sheet
      title={FIELD_COPY[field].label}
      hint={FIELD_COPY[field].hint}
      error={update.error ? saveErrorMessage(update.error) : null}
      saveLabel={update.isPending ? 'Saving…' : 'Save'}
      canSave={value.trim() !== '' && !update.isPending}
      onSave={save}
      onClose={close}>
      {field === 'name' && <NameField value={value} onChange={setValue} onSubmit={save} />}
      {field === 'language' && <LanguageField value={value} onChange={setValue} onSubmit={save} />}
      {field === 'goal' && <GoalField value={value} onChange={setValue} />}
    </Sheet>
  );
}

// On/off and the time. The nudge is only "on" when the phone lets Jourme notify too, so turning it
// on asks for permission, and a phone that blocks it points to its settings.
function NudgeEditor({ profile }: { profile: Profile }) {
  const close = useClose();
  const update = useUpdateProfile();
  const permission = useNudgePermission();
  const [time, setTime] = useState(profile.nudgeTime);
  const [choice, setChoice] = useState<boolean | null>(null); // null: untouched
  const [asking, setAsking] = useState(false);
  const [triedBlocked, setTriedBlocked] = useState(false);

  const on = choice ?? nudgeIsOn(profile, permission);
  // The writer wants the nudge but the phone won't show it.
  const blocked = permission === 'blocked' && (triedBlocked || (choice === null && profile.nudgeEnabled));

  const toggle = async () => {
    if (on) return setChoice(false);
    // Prompts only when it still can; otherwise reports "blocked" at once.
    if (permission !== 'granted' && permission !== 'unsupported') {
      setAsking(true);
      const result = await askNudgePermission().catch(() => 'ask' as const);
      setAsking(false);
      if (result === 'blocked') setTriedBlocked(true);
      if (result !== 'granted' && result !== 'unsupported') return;
    }
    setChoice(true);
  };

  const save = async () => {
    if (update.isPending || asking) return;
    // Untouched, the saved wish stays, even while the phone blocks notifications.
    const nudgeEnabled = choice ?? profile.nudgeEnabled;
    if (nudgeEnabled === profile.nudgeEnabled && time === profile.nudgeTime) return close();
    try {
      await update.mutateAsync({ nudgeEnabled, nudgeTime: time });
      close();
    } catch {
      // Shown below from update.error.
    }
  };

  return (
    <Sheet
      title={FIELD_COPY.nudge.label}
      hint={FIELD_COPY.nudge.hint}
      error={update.error ? saveErrorMessage(update.error) : null}
      saveLabel={update.isPending ? 'Saving…' : 'Save'}
      canSave={!update.isPending && !asking}
      onSave={save}
      onClose={close}>
      <View style={styles.card}>
        <CheckRow label="Send me a daily nudge" checked={on} onPress={toggle} />
      </View>
      {blocked && (
        <View style={styles.notice} accessibilityRole="alert">
          <Text style={styles.noticeText}>Notifications are turned off for Jourme on this phone, so the nudge can’t reach you.</Text>
          <Button variant="white" style={styles.noticeButton} onPress={openNotificationSettings}>
            Open settings
          </Button>
        </View>
      )}
      {on && <NudgeTimeField value={time} onChange={setTime} />}
    </Sheet>
  );
}

function Sheet({
  title,
  hint,
  error,
  saveLabel,
  canSave,
  onSave,
  onClose,
  children,
}: {
  title: string;
  hint: string;
  error: string | null;
  saveLabel: string;
  canSave: boolean;
  onSave: () => void;
  onClose: () => void;
  children: ReactNode;
}) {
  const insets = useSafeAreaInsets();
  const bottomInset = useBottomInset();
  // A modal on iOS keeps its own top inset; elsewhere the sheet is a full screen.
  const top = Platform.OS === 'ios' ? 16 : insets.top + 12;

  return (
    <KeyboardAvoidingView behavior="padding" style={styles.root}>
      <View style={[styles.header, { paddingTop: top }]}>
        <Text style={styles.title} accessibilityRole="header">
          {title}
        </Text>
        <IconButton icon="close" accessibilityLabel="Close without saving" onPress={onClose} />
      </View>

      <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
        <Text style={styles.hint}>{hint}</Text>
        {children}
      </ScrollView>

      <View style={[styles.footer, { paddingBottom: bottomInset + 16 }]}>
        <FieldError>{error}</FieldError>
        <Button onPress={onSave} disabled={!canSave}>
          {saveLabel}
        </Button>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, paddingHorizontal: gutter, paddingBottom: 4 },
  title: { fontFamily: fonts.bold, fontSize: 24, letterSpacing: em(24, -0.02) },
  body: { paddingHorizontal: gutter, paddingTop: 8, paddingBottom: 24, gap: 18 },
  hint: { fontSize: 15, lineHeight: 21, color: colors.muted },
  footer: { paddingHorizontal: gutter, paddingTop: 12, gap: 10, borderTopWidth: 1, borderTopColor: colors.divider, backgroundColor: colors.bg },
  card: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: radii.xl, overflow: 'hidden' },
  notice: { gap: 12, padding: 16, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: radii.xl },
  noticeText: { fontSize: 15, lineHeight: 21, color: colors.inkSoft },
  noticeButton: { borderWidth: 1, borderColor: colors.borderStrong },
});
