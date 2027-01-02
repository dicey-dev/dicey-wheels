import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, spacing } from '@/theme/colors';
import { fonts, numeral } from '@/theme/typography';

/** One Bluetooth device in a paired or nearby list. */
export function DeviceRow({ name, detail, likely, busy, connecting, onPress }: {
  name: string;
  detail: string;
  /** Looks like the kind of device this list is for. */
  likely: boolean;
  busy: boolean;
  connecting: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={name} accessibilityHint="Connect to this device"
      disabled={busy} onPress={onPress}
      style={({ pressed }) => [styles.row, (pressed || (busy && !connecting)) && styles.dim]}>
      <View style={[styles.dot, likely && styles.likely]} />
      <View style={styles.flex}>
        <Text style={styles.name} numberOfLines={1}>{name}</Text>
        <Text style={styles.detail} numberOfLines={1}>{detail}</Text>
      </View>
      {connecting ? <ActivityIndicator color={colors.accent} />
        : <Ionicons name="chevron-forward" size={16} color={colors.textMuted} />}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 54, paddingVertical: spacing.sm },
  flex: { flex: 1 },
  dim: { opacity: 0.5 },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.surfaceHighlight },
  likely: { backgroundColor: colors.accent },
  name: { color: colors.text, fontSize: 14, fontFamily: fonts.medium },
  detail: { ...numeral, color: colors.textMuted, fontSize: 11, fontFamily: fonts.regular, marginTop: 3 },
});
