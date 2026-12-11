import { Link, type Href } from 'expo-router';
import { Pressable, StyleSheet, View } from 'react-native';

import { CheckRow, FieldError } from '@/components/form';
import { PersonaField } from '@/components/profile-fields';
import { Screen } from '@/components/screen';
import { Eyebrow } from '@/components/tags';
import { Text } from '@/components/text';
import { signOut, useAuth } from '@/lib/auth';
import { useProfileStats } from '@/lib/entries';
import { useNudgePermission } from '@/lib/notifications';
import { nudgeIsOn, saveErrorMessage, useProfile, useUpdateProfile } from '@/lib/profile';
import { formatCount, formatTime12h, plural } from '@/lib/text';
import { colors, em, fonts, radii } from '@/theme/tokens';

export default function YouScreen() {
  const profile = useProfile();
  const { session } = useAuth();
  const update = useUpdateProfile();
  const stats = useProfileStats().data;
  const permission = useNudgePermission();
  if (!profile) return null;

  return (
    <Screen>
      <Link href="/settings/name" asChild>
        <Pressable style={styles.identity} accessibilityRole="button" accessibilityLabel={`${profile.name}. Edit name`}>
          <View style={styles.avatar} accessible={false}>
            <Text style={styles.avatarText}>{profile.name.charAt(0).toUpperCase()}</Text>
          </View>
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={styles.name} accessibilityRole="header" numberOfLines={1}>
              {profile.name}
            </Text>
            {/* Words are counted from transcripts, so they start in Phase 4. */}
            <Text style={styles.muted13}>
              {stats
                ? `${plural(stats.entryCount, 'entry', 'entries')} · ${formatCount(stats.wordCount)} words written`
                : ' '}
            </Text>
          </View>
        </Pressable>
      </Link>

      <View style={{ gap: 8 }}>
        <View style={{ marginBottom: 8 }}>
          <Eyebrow>Coach persona</Eyebrow>
        </View>
        <PersonaField value={profile.persona} onChange={(persona) => update.mutate({ persona })} />
      </View>

      <View style={styles.settings}>
        <SettingRow label="Daily nudge" value={nudgeIsOn(profile, permission) ? formatTime12h(profile.nudgeTime) : 'Off'} href="/settings/nudge" />
        <SettingRow label="Native language" value={profile.nativeLanguage} href="/settings/language" />
        <SettingRow label="Learning goal" value={profile.learningGoal} href="/settings/goal" />
        <CheckRow
          label="Ask about Just Listen"
          hint="Offer it when an entry feels heavy"
          checked={profile.offerJustListen}
          onPress={() => update.mutate({ offerJustListen: !profile.offerJustListen })}
        />
      </View>
      <FieldError>{update.error ? saveErrorMessage(update.error) : null}</FieldError>

      <View style={styles.settings}>
        <Pressable onPress={() => signOut()} accessibilityRole="button" style={styles.account}>
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={styles.rowLabel}>Sign out</Text>
            <Text style={styles.rowHint} numberOfLines={1}>
              {session?.user.email}
            </Text>
          </View>
        </Pressable>
        <Link href="/settings/delete" asChild>
          <Pressable accessibilityRole="button" style={styles.deleteRow}>
            <Text style={[styles.rowLabel, { color: colors.strike }]}>Delete account</Text>
          </Pressable>
        </Link>
      </View>
    </Screen>
  );
}

function SettingRow({ label, value, href }: { label: string; value: string; href: Href }) {
  return (
    <Link href={href} asChild>
      <Pressable accessibilityRole="button" accessibilityLabel={`${label}: ${value}`} style={styles.row}>
        <Text style={styles.rowLabel}>{label}</Text>
        <Text style={styles.rowValue} numberOfLines={1}>
          {value} ›
        </Text>
      </Pressable>
    </Link>
  );
}

const styles = StyleSheet.create({
  identity: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  avatar: { width: 56, height: 56, borderRadius: 28, backgroundColor: colors.navy, alignItems: 'center', justifyContent: 'center' },
  avatarText: { fontFamily: fonts.bold, fontSize: 22, color: '#FFFFFF' },
  name: { fontFamily: fonts.bold, fontSize: 24, letterSpacing: em(24, -0.02) },
  muted13: { fontSize: 13, color: colors.muted },

  settings: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: radii.xl, overflow: 'hidden' },
  row: {
    minHeight: 52,
    paddingHorizontal: 16,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 12,
    borderBottomWidth: 1,
    borderBottomColor: colors.divider,
  },
  // One style object: Link asChild throws on a style array.
  deleteRow: { minHeight: 52, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center' },
  rowLabel: { fontFamily: fonts.semibold, fontSize: 15 },
  rowValue: { flexShrink: 1, fontSize: 15, color: colors.muted },
  rowHint: { fontSize: 12, color: colors.muted },
  account: {
    minHeight: 60,
    paddingVertical: 8,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    borderBottomWidth: 1,
    borderBottomColor: colors.divider,
  },
});
