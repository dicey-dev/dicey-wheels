import { memo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useAppState } from '@/state/AppContext';
import { colors, fontMono, radii, spacing } from '@/theme/colors';

const ink = { tx: colors.cyan, rx: colors.green, error: colors.red, info: colors.accentBright };

function RecentEntries() {
  const { obdLogs } = useAppState();
  return (
    <View style={styles.output}>
      {obdLogs.length === 0 && <Text style={styles.line}>No adapter activity yet.</Text>}
      {obdLogs.slice(-12).map(entry => (
        <Text key={entry.id} style={styles.line} selectable>
          <Text style={{ color: ink[entry.direction] }}>
            {new Date(entry.timestamp).toTimeString().slice(0, 8)} {entry.direction.toUpperCase()}{' '}
          </Text>
          {entry.text.replace(/\s+/g, ' ').trim()}
        </Text>
      ))}
    </View>
  );
}

export const HandshakeLog = memo(function HandshakeLog() {
  const [expanded, setExpanded] = useState(false);
  return (
    <View style={styles.card}>
      <Pressable accessibilityRole="button" accessibilityState={{ expanded }} style={styles.toggle}
        onPress={() => setExpanded(value => !value)}>
        <Ionicons name="terminal-outline" color={colors.accentBright} size={22} />
        <Text style={styles.label}>Adapter handshake log</Text>
        <Ionicons name={expanded ? 'chevron-up' : 'chevron-down'} color={colors.textSecondary} size={20} />
      </Pressable>
      {expanded && <RecentEntries />}
    </View>
  );
});

const styles = StyleSheet.create({
  card: { backgroundColor: colors.surface, borderRadius: radii.md, borderWidth: 1, borderColor: colors.border },
  toggle: { flexDirection: 'row', alignItems: 'center', minHeight: 56, paddingHorizontal: spacing.lg, gap: spacing.sm },
  label: { color: colors.text, fontWeight: '700', fontSize: 15, flex: 1 },
  output: { backgroundColor: colors.bg, padding: spacing.md, gap: 5, borderRadius: radii.md },
  line: { fontSize: 11, fontFamily: fontMono, lineHeight: 16, color: colors.textSecondary },
});
