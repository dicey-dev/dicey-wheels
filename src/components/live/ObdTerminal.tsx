import React, { useCallback, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { AppContextValue } from '@/state/AppContext';
import { colors, fontMono, radii, spacing } from '@/theme/colors';
import { ObdLogEntry } from '@/types';
import { ActionButton, errorText, SectionTitle, tapHaptic } from './shared';

const QUICK_COMMANDS = ['ATRV', 'ATDP', 'ATI', '0100', '010C', '010D', '0105', '0902'];
/** Polling logs every request, so only the newest lines are worth drawing. */
const VISIBLE_LINES = 60;

const DIRECTION: Record<ObdLogEntry['direction'], { tag: string; color: string }> = {
  tx: { tag: 'TX  ', color: colors.accentBright },
  rx: { tag: 'RX  ', color: colors.green },
  info: { tag: 'INFO', color: colors.cyan },
  error: { tag: 'ERR ', color: colors.red },
};

function cleanReply(text: string): string {
  return text.replace(/[\r\n>]+/g, ' ').replace(/\s+/g, ' ').trim() || '(empty)';
}

interface Exchange {
  command: string;
  reply: string | null;
  failed: boolean;
}

export const ObdTerminal: React.FC<{
  connected: boolean;
  logs: ObdLogEntry[];
  sendRawObdCommand: AppContextValue['sendRawObdCommand'];
  /** Mode 04 erases codes, so it goes through the same confirmation as the button. */
  onClearCodes: () => void;
}> = ({ connected, logs, sendRawObdCommand, onClearCodes }) => {
  const [command, setCommand] = useState('');
  const [sending, setSending] = useState(false);
  const [last, setLast] = useState<Exchange | null>(null);
  const [frozen, setFrozen] = useState<ObdLogEntry[] | null>(null);
  const sendingRef = useRef(false);
  const logRef = useRef<ScrollView>(null);

  const send = useCallback(
    async (raw: string) => {
      const cmd = raw.replace(/\s+/g, '').toUpperCase();
      if (!cmd || !connected || sendingRef.current) return;
      tapHaptic();
      if (cmd.startsWith('04')) {
        onClearCodes();
        return;
      }
      sendingRef.current = true;
      setSending(true);
      setLast({ command: cmd, reply: null, failed: false });
      try {
        const reply = await sendRawObdCommand(cmd);
        setLast({ command: cmd, reply: cleanReply(reply), failed: false });
        setCommand('');
      } catch (error) {
        setLast({ command: cmd, reply: errorText(error), failed: true });
      } finally {
        sendingRef.current = false;
        setSending(false);
      }
    },
    [connected, onClearCodes, sendRawObdCommand]
  );

  const lines = (frozen ?? logs).slice(-VISIBLE_LINES);
  const blocked = !connected || sending;

  return (
    <View style={styles.section}>
      <SectionTitle title="Raw OBD terminal" />

      <View style={styles.inputRow}>
        <TextInput
          value={command}
          onChangeText={setCommand}
          onSubmitEditing={() => void send(command)}
          placeholder="ATRV, 0100, 010C"
          placeholderTextColor={colors.textMuted}
          accessibilityLabel="OBD command"
          autoCapitalize="characters"
          autoCorrect={false}
          spellCheck={false}
          editable={connected}
          submitBehavior="submit"
          returnKeyType="send"
          maxLength={64}
          style={[styles.input, !connected && styles.dim]}
        />
        <ActionButton
          label="SEND"
          variant="primary"
          busy={sending}
          disabled={blocked || !command.trim()}
          onPress={() => void send(command)}
        />
      </View>

      <View>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={styles.chips}
        >
          {QUICK_COMMANDS.map((cmd) => (
            <Pressable
              key={cmd}
              onPress={() => void send(cmd)}
              disabled={blocked}
              accessibilityRole="button"
              accessibilityLabel={`Send ${cmd}`}
              style={({ pressed }) => [styles.chip, (pressed || blocked) && styles.dim]}
            >
              <Text style={styles.chipText}>{cmd}</Text>
            </Pressable>
          ))}
        </ScrollView>
      </View>

      {last && (
        <View style={styles.reply}>
          <Text style={styles.replyCommand}>&gt; {last.command}</Text>
          <Text style={[styles.replyText, last.failed && styles.replyFailed]} selectable>
            {last.reply ?? 'Waiting for reply…'}
          </Text>
        </View>
      )}

      <View style={styles.log}>
        <View style={styles.logHeader}>
          <Text style={styles.logTitle}>{frozen ? 'LOG PAUSED' : 'LIVE LOG'}</Text>
          <Pressable
            onPress={() => {
              tapHaptic();
              setFrozen(frozen ? null : logs);
            }}
            accessibilityRole="button"
            style={styles.freeze}
          >
            <Text style={styles.freezeText}>{frozen ? 'Resume' : 'Pause'}</Text>
          </Pressable>
        </View>
        <ScrollView
          ref={logRef}
          nestedScrollEnabled
          style={styles.logScroll}
          contentContainerStyle={styles.logContent}
          // Reading back through the log would otherwise fight the auto-scroll.
          onScrollBeginDrag={() => setFrozen((current) => current ?? logs)}
          onContentSizeChange={() => {
            if (!frozen) logRef.current?.scrollToEnd({ animated: false });
          }}
        >
          {lines.length === 0 ? (
            <Text style={styles.logEmpty}>Adapter traffic appears here once you connect.</Text>
          ) : (
            lines.map((entry) => <LogLine key={entry.id} entry={entry} />)
          )}
        </ScrollView>
      </View>
    </View>
  );
};

const LogLine = React.memo(function LogLine({ entry }: { entry: ObdLogEntry }) {
  const { tag, color } = DIRECTION[entry.direction];
  return (
    <Text style={[styles.logLine, { color }]}>
      {tag} {cleanReply(entry.text)}
    </Text>
  );
});

const styles = StyleSheet.create({
  section: { gap: spacing.sm },
  dim: { opacity: 0.45 },
  inputRow: { flexDirection: 'row', gap: spacing.sm },
  input: {
    flex: 1,
    minWidth: 0,
    minHeight: 48,
    color: colors.text,
    fontSize: 16,
    fontFamily: fontMono,
    paddingHorizontal: spacing.md,
    backgroundColor: colors.surface,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border,
  },
  chips: { gap: spacing.sm },
  chip: {
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: spacing.md,
    borderRadius: radii.sm,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceElevated,
  },
  chipText: { color: colors.text, fontSize: 13, fontWeight: '700', fontFamily: fontMono },
  reply: {
    backgroundColor: colors.surface,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    gap: 4,
  },
  replyCommand: { color: colors.accentBright, fontSize: 12, fontFamily: fontMono },
  replyText: { color: colors.text, fontSize: 14, fontFamily: fontMono },
  replyFailed: { color: colors.red },
  log: {
    backgroundColor: '#050608',
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
  },
  logHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingLeft: spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderSubtle,
  },
  logTitle: { color: colors.textSecondary, fontSize: 11, fontWeight: '800', letterSpacing: 0.8 },
  freeze: { minHeight: 44, justifyContent: 'center', paddingHorizontal: spacing.lg },
  freezeText: { color: colors.accentBright, fontSize: 13, fontWeight: '700' },
  logScroll: { height: 260 },
  logContent: { padding: spacing.md, gap: 2 },
  logLine: { fontSize: 11, lineHeight: 16, fontFamily: fontMono },
  logEmpty: { color: colors.textMuted, fontSize: 12 },
});
