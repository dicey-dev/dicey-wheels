import { type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { tapHaptic } from '@/components/live/shared';
import { colors, spacing } from '@/theme/colors';
import { fonts } from '@/theme/typography';

/** One line of the Garage: what it is, how it is, and the way in. Pass `open` for rows that unfold in place. */
export function HubRow({ icon, title, status, color, open, onPress, children }: {
  icon: ReactNode;
  title: string;
  status: string;
  /** Colour of the status dot. */
  color: string;
  open?: boolean;
  onPress: () => void;
  children?: ReactNode;
}) {
  const folds = open !== undefined;
  return (
    <View>
      <Pressable accessibilityRole="button" accessibilityLabel={`${title}, ${status}`}
        accessibilityState={folds ? { expanded: open } : undefined} onPress={() => { tapHaptic(); onPress(); }}
        style={({ pressed }) => [styles.row, pressed && styles.pressed]}>
        <View style={styles.icon}>{icon}</View>
        <View style={styles.flex}>
          <Text style={styles.title} numberOfLines={1}>{title}</Text>
          <View style={styles.line}>
            <View style={[styles.dot, { backgroundColor: color }]} />
            <Text style={styles.status} numberOfLines={1}>{status}</Text>
          </View>
        </View>
        <Ionicons name={!folds ? 'chevron-forward' : open ? 'chevron-up' : 'chevron-down'} size={18} color={colors.textMuted} />
      </Pressable>
      {open && children}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.lg, minHeight: 68, paddingVertical: spacing.sm },
  pressed: { opacity: 0.6 },
  icon: { width: 28, alignItems: 'center' },
  flex: { flex: 1 },
  title: { color: colors.text, fontFamily: fonts.medium, fontSize: 16.5 },
  line: { flexDirection: 'row', alignItems: 'center', gap: 7, marginTop: 2 },
  dot: { width: 6, height: 6, borderRadius: 3 },
  status: {
    flexShrink: 1, color: colors.textSecondary, fontFamily: fonts.regular, fontSize: 14, fontVariant: ['tabular-nums'],
  },
});
