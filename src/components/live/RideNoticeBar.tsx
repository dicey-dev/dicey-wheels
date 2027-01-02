import React, { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, radii, spacing } from '@/theme/colors';
import { fonts } from '@/theme/typography';
import type { RideNotice } from './rideAlerts';
import type { IconName } from './shared';

/** True for a moment each time the recorder stores another highlight. */
function useSavedHighlight(highlights: number): boolean {
  const previous = useRef(highlights);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const added = highlights > previous.current;
    previous.current = highlights;
    if (!added) return;
    setVisible(true);
    const timer = setTimeout(() => setVisible(false), 2500);
    return () => clearTimeout(timer);
  }, [highlights]);
  return visible;
}

const ICONS: Record<RideNotice['kind'], IconName> = {
  saveFailed: 'warning-outline',
  coolant: 'warning-outline',
  disconnected: 'warning-outline',
  battery: 'battery-dead-outline',
  paused: 'pause',
  autoPaused: 'flash-outline',
};

/** Fixed slot under the status row. Empty while all is well, and it never moves the dial. */
export const RideNoticeBar: React.FC<{
  notice: RideNotice | null;
  highlights: number;
  /** One quiet follow-up beside the notice, such as "Stay paused". */
  action?: { label: string; onPress: () => void } | null;
}> = ({ notice, highlights, action = null }) => {
  const saved = useSavedHighlight(highlights);
  const warning = notice?.tone === 'warning';
  return (
    <View style={styles.slot} pointerEvents="box-none">
      {notice && (warning || !saved) ? (
        <>
          <View style={[styles.pill, warning && styles.warning]} accessible accessibilityLiveRegion="polite"
            accessibilityRole={warning ? 'alert' : undefined}>
            <Ionicons name={ICONS[notice.kind]} size={14} color={warning ? colors.warning : colors.paused} />
            <Text style={[styles.text, warning && styles.warningText]} numberOfLines={1} maxFontSizeMultiplier={1.15}>
              {notice.text}
            </Text>
          </View>
          {action && (
            <Pressable onPress={action.onPress} accessibilityRole="button" hitSlop={10}
              style={({ pressed }) => pressed && styles.pressed}>
              <Text style={styles.action} maxFontSizeMultiplier={1.15}>{action.label}</Text>
            </Pressable>
          )}
        </>
      ) : saved ? (
        <View style={[styles.pill, styles.saved]} accessible accessibilityLiveRegion="polite">
          <Ionicons name="star" size={13} color={colors.goldBright} />
          <Text style={[styles.text, styles.savedText]} maxFontSizeMultiplier={1.15}>Highlight {highlights} saved</Text>
        </View>
      ) : null}
    </View>
  );
};

const styles = StyleSheet.create({
  slot: {
    height: 34, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.md,
    paddingHorizontal: spacing.md,
  },
  pill: {
    flexDirection: 'row', alignItems: 'center', gap: 7, height: 30, paddingHorizontal: 12, flexShrink: 1,
    borderRadius: radii.pill, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface,
  },
  warning: { borderColor: colors.warningBorder, backgroundColor: '#22130A' },
  saved: { borderColor: colors.goldBorder, backgroundColor: '#1C160B' },
  text: { color: colors.textSecondary, fontFamily: fonts.medium, fontSize: 13.5, flexShrink: 1 },
  warningText: { color: colors.warningText },
  savedText: { color: colors.goldText },
  action: { color: colors.text, fontFamily: fonts.medium, fontSize: 13.5 },
  pressed: { opacity: 0.6 },
});
