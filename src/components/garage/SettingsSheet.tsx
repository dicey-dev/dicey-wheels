import type { ReactNode } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { colors, radii, spacing } from '@/theme/colors';
import { heading } from '@/theme/typography';

/** Set once, then forget: everything that is not about the bike's condition lives behind the gear. */
export function SettingsSheet({ visible, onClose, children }: {
  visible: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} transparent animationType="slide" statusBarTranslucent navigationBarTranslucent
      onRequestClose={onClose}>
      <View style={styles.root}>
        <Pressable style={[styles.backdrop, { height: insets.top + 44 }]} onPress={onClose} accessibilityRole="button"
          accessibilityLabel="Close settings" />
        <View style={styles.sheet}>
          <View style={styles.header}>
            <Text style={styles.title} accessibilityRole="header">Settings</Text>
            <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="Close" style={styles.close}>
              <Ionicons name="close" size={24} color={colors.textSecondary} />
            </Pressable>
          </View>
          <ScrollView showsVerticalScrollIndicator={false}
            contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + spacing.xxl }]}>
            {children}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  backdrop: { backgroundColor: colors.backdrop },
  sheet: {
    flex: 1, marginTop: -radii.xl, borderTopLeftRadius: radii.xl, borderTopRightRadius: radii.xl, borderWidth: 1,
    borderBottomWidth: 0, borderColor: colors.edge, backgroundColor: colors.bg, overflow: 'hidden',
  },
  header: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingLeft: spacing.xl,
    paddingRight: spacing.sm, paddingVertical: spacing.sm,
  },
  title: { ...heading, fontSize: 21 },
  close: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  content: { width: '100%', maxWidth: 720, alignSelf: 'center', paddingHorizontal: spacing.lg, gap: spacing.md },
});
