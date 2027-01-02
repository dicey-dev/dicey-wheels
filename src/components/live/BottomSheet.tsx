import React from 'react';
import { ActivityIndicator, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors, radii, spacing } from '@/theme/colors';
import { body, fonts, heading } from '@/theme/typography';
import type { IconName } from './shared';

/** Short list of choices, reachable with a thumb. Tapping outside or Back closes it. */
export const BottomSheet: React.FC<{
  visible: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: React.ReactNode;
}> = ({ visible, onClose, title, subtitle, children }) => {
  const { bottom } = useSafeAreaInsets();
  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={onClose}
    >
      <View style={styles.root}>
        <Pressable
          style={styles.backdrop}
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel="Close"
        />
        <View style={[styles.sheet, { paddingBottom: bottom + spacing.lg }]}>
          <View style={styles.handle} />
          <View style={styles.header}>
            <Text style={styles.title} accessibilityRole="header">
              {title}
            </Text>
            {subtitle ? <Text style={styles.subtitle}>{subtitle}</Text> : null}
          </View>
          {children}
        </View>
      </View>
    </Modal>
  );
};

export const SheetRow: React.FC<{
  label: string;
  detail?: string;
  icon?: IconName;
  color?: string;
  selected?: boolean;
  disabled?: boolean;
  busy?: boolean;
  onPress: () => void;
}> = ({ label, detail, icon, color = colors.text, selected = false, disabled = false, busy = false, onPress }) => (
  <Pressable
    onPress={onPress}
    disabled={disabled || busy}
    accessibilityRole="button"
    accessibilityLabel={detail ? `${label}, ${detail}` : label}
    accessibilityState={{ selected, disabled, busy }}
    style={({ pressed }) => [styles.row, selected && styles.rowSelected, pressed && styles.pressed]}
  >
    {icon ? <Ionicons name={icon} size={20} color={disabled ? colors.textMuted : color} /> : null}
    <View style={styles.rowText}>
      <Text
        style={[
          styles.rowLabel,
          { color: disabled ? colors.textMuted : color },
          selected && styles.rowLabelSelected,
        ]}
      >
        {label}
      </Text>
      {detail ? <Text style={styles.rowDetail}>{detail}</Text> : null}
    </View>
    {busy ? (
      <ActivityIndicator size="small" color={colors.accent} />
    ) : selected ? (
      <Ionicons name="checkmark" size={20} color={colors.accent} />
    ) : null}
  </Pressable>
);

const styles = StyleSheet.create({
  root: { flex: 1, justifyContent: 'flex-end' },
  backdrop: { ...StyleSheet.absoluteFillObject, backgroundColor: colors.backdrop },
  sheet: {
    width: '100%',
    maxWidth: 560,
    alignSelf: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    backgroundColor: colors.surface,
    borderTopLeftRadius: radii.xl,
    borderTopRightRadius: radii.xl,
    borderWidth: 1,
    borderBottomWidth: 0,
    borderColor: colors.border,
  },
  handle: {
    alignSelf: 'center',
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.surfaceHighlight,
  },
  header: { gap: 2, paddingHorizontal: spacing.xs, paddingBottom: spacing.xs },
  title: heading,
  subtitle: body,
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    minHeight: 52,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radii.md,
  },
  rowSelected: { backgroundColor: colors.accentMuted },
  pressed: { opacity: 0.7 },
  rowText: { flex: 1 },
  rowLabel: { fontSize: 15, fontFamily: fonts.medium },
  rowLabelSelected: { fontFamily: fonts.semibold },
  rowDetail: { ...body, fontSize: 12, lineHeight: 17 },
});
