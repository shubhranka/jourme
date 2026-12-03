import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { KeyboardAvoidingView, Platform, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Button, IconButton } from '@/components/buttons';
import { FieldError, TextField } from '@/components/form';
import { Text } from '@/components/text';
import { coachErrorMessage, MAX_TRANSCRIPT_CHARS, useFixTranscript } from '@/lib/coach';
import { useSavedEntry } from '@/lib/entries';
import { useBottomInset } from '@/lib/keyboard';
import { colors, em, fonts, gutter } from '@/theme/tokens';

// "Fix the text": the writer corrects words the coach misread, and the entry is coached again
// from their text instead of the photos. Not in the design (design gap 5).
export default function FixTranscriptScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const entry = useSavedEntry(id).data;
  // Just Listen entries show no transcript, so there's nothing to fix.
  if (!entry?.transcript || entry.justListen) return null;
  return <Editor id={id} initial={entry.transcript} uncertain={entry.uncertainWords} />;
}

function Editor({ id, initial, uncertain }: { id: string; initial: string; uncertain: string[] }) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const bottomInset = useBottomInset();
  const fix = useFixTranscript(id);
  const [text, setText] = useState(initial);
  const changed = text.trim() !== '' && text.trim() !== initial.trim();

  const close = () => (router.canGoBack() ? router.back() : router.replace({ pathname: '/entry/[id]', params: { id } }));
  const submit = () => fix.mutate(text.trim(), { onSuccess: close });

  // A modal on iOS keeps its own top inset; elsewhere the sheet is a full screen.
  const top = Platform.OS === 'ios' ? 16 : insets.top + 12;

  return (
    <KeyboardAvoidingView behavior="padding" style={styles.root}>
      <View style={[styles.header, { paddingTop: top }]}>
        <Text style={styles.title} accessibilityRole="header">
          Fix the text
        </Text>
        <IconButton icon="close" accessibilityLabel="Close without checking again" onPress={close} />
      </View>

      <View style={styles.body}>
        <Text style={styles.hint}>
          Correct any words Coach read wrong, and Coach will check your entry again. Leave your own mistakes in: they’re what Coach helps
          with.
        </Text>
        {uncertain.length > 0 && (
          <Text style={styles.unsure}>Coach wasn’t sure about {uncertain.map((w) => `“${w}”`).join(', ')}.</Text>
        )}
        {/* No autocorrect or spell check: the keyboard mustn't quietly fix the writer's own mistakes. */}
        <TextField
          value={text}
          onChangeText={setText}
          multiline
          maxLength={MAX_TRANSCRIPT_CHARS}
          autoCorrect={false}
          spellCheck={false}
          accessibilityLabel="Your entry’s text"
          style={styles.input}
        />
      </View>

      <View style={[styles.footer, { paddingBottom: bottomInset + 16 }]}>
        <FieldError>{fix.error ? coachErrorMessage(fix.error) : null}</FieldError>
        <Button onPress={submit} disabled={!changed || fix.isPending}>
          {fix.isPending ? 'Sending…' : 'Check again'}
        </Button>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, paddingHorizontal: gutter, paddingBottom: 4 },
  title: { fontFamily: fonts.bold, fontSize: 24, letterSpacing: em(24, -0.02) },
  body: { flex: 1, paddingHorizontal: gutter, paddingTop: 8, paddingBottom: 16, gap: 12 },
  hint: { fontSize: 15, lineHeight: 21, color: colors.muted },
  unsure: { fontFamily: fonts.semibold, fontSize: 14, lineHeight: 20, color: colors.inkSoft },
  // Fills the sheet and scrolls inside, so the caret stays in view above the keyboard.
  input: { flex: 1, height: undefined, paddingTop: 14, paddingBottom: 14, fontFamily: fonts.regular, fontSize: 17, lineHeight: 25, textAlignVertical: 'top' },
  footer: { paddingHorizontal: gutter, paddingTop: 12, gap: 10, borderTopWidth: 1, borderTopColor: colors.divider, backgroundColor: colors.bg },
});
