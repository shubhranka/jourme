import type { ReactNode } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { colors, gutter } from '@/theme/tokens';

// Scrolling page body used by the tab screens and the feedback screen.
export function Screen({ children, gap = 16 }: { children: ReactNode; gap?: number }) {
  const insets = useSafeAreaInsets();
  return (
    <View style={styles.root}>
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={[styles.content, { paddingTop: insets.top + 12, gap }]}
        // Taps on links and buttons work while the keyboard is up (Journal search results).
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        showsVerticalScrollIndicator={false}>
        {children}
      </ScrollView>
      {/* The status bar is transparent (edge-to-edge), so scrolled content would run under the clock. */}
      <View style={[styles.statusBarBackdrop, { height: insets.top }]} />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  scroll: { flex: 1 },
  // Bottom padding clears the Scan button, which rises above the tab bar.
  content: { paddingHorizontal: gutter, paddingBottom: 40 },
  statusBarBackdrop: { position: 'absolute', top: 0, left: 0, right: 0, backgroundColor: colors.bg },
});
