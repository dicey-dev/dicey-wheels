import { StyleSheet, Text, View } from 'react-native';
import { useAppState } from '@/state/AppContext';
import { colors, fontMono, radii, spacing } from '@/theme/colors';

const ink = { tx: colors.accentBright, rx: colors.green, error: colors.red, info: colors.accentBright };

/** Last adapter messages. Mount it only while visible: it redraws on every line. */
export function HandshakeLog() {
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

const styles = StyleSheet.create({
  output: { backgroundColor: colors.bg, padding: spacing.md, gap: 5, borderRadius: radii.md },
  line: { fontSize: 11, fontFamily: fontMono, lineHeight: 16, color: colors.textSecondary },
});
