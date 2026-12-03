import { useEffect, useState } from 'react';
import { Keyboard } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

/** True while the software keyboard is open. Android only sends the "did" events, so this listens to those. */
export function useKeyboardVisible(): boolean {
  const [visible, setVisible] = useState(() => Keyboard.isVisible());
  useEffect(() => {
    const show = Keyboard.addListener('keyboardDidShow', () => setVisible(true));
    const hide = Keyboard.addListener('keyboardDidHide', () => setVisible(false));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  return visible;
}

/**
 * The bottom safe-area inset for content above a KeyboardAvoidingView's bottom edge: 0 while the
 * keyboard is open, because the keyboard covers that area. On Android (edge-to-edge) the inset also
 * grows to the keyboard's height while it's open, so adding it on top of the view's own padding
 * would lift the content twice.
 */
export function useBottomInset(): number {
  const { bottom } = useSafeAreaInsets();
  return useKeyboardVisible() ? 0 : bottom;
}
