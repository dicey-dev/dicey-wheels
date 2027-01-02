import React, { useState } from 'react';
import { Alert, Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SegmentedControl, SegmentOption, tapHaptic } from '@/components/live/shared';
import type { AppContextValue } from '@/state/AppContext';
import { colors, radii, spacing } from '@/theme/colors';
import { body, fonts, heading, numeral } from '@/theme/typography';
import type { AppSettings } from '@/types';

/** Saves a settings patch and says so when it could not be stored. */
export async function saveSettings(
  updateSettings: AppContextValue['updateSettings'],
  patch: Partial<AppSettings>
): Promise<void> {
  try {
    await updateSettings(patch);
  } catch {
    Alert.alert('Could not save this setting', 'The change may be lost when the app restarts.');
  }
}

/** Children become rows separated by hairlines; falsy children are skipped. */
export const Rows: React.FC<{ children: React.ReactNode }> = ({ children }) =>
  React.Children.toArray(children).map((child, index) => (
    // toArray keys follow the original position, so a row keeps its state when others come and go.
    <View key={React.isValidElement(child) ? child.key : index} style={index > 0 && styles.nextRow}>
      {child}
    </View>
  ));

export const Section: React.FC<{ title?: string; children: React.ReactNode }> = ({
  title,
  children,
}) => (
  <View style={styles.section}>
    {title ? (
      <Text accessibilityRole="header" style={styles.title}>
        {title}
      </Text>
    ) : null}
    <View style={styles.card}>
      <Rows>{children}</Rows>
    </View>
  </View>
);

/** A short how-to, shown only when it is asked for. */
export const Steps: React.FC<{ steps: string[]; note?: string }> = ({ steps, note }) => (
  <View style={styles.steps}>
    {steps.map((step, index) => (
      <View key={step} style={styles.stepLine}>
        <Text style={styles.marker}>{index + 1}</Text>
        <Text style={[body, styles.flex]}>{step}</Text>
      </View>
    ))}
    {note ? <Text style={styles.note}>{note}</Text> : null}
  </View>
);

/** Label and explanation on the left, any control on the right. */
export const SettingRow: React.FC<{
  label: string;
  detail?: string;
  detailColor?: string;
  children?: React.ReactNode;
}> = ({ label, detail, detailColor, children }) => (
  <View style={styles.row}>
    <View style={styles.flex}>
      <Text style={styles.label}>{label}</Text>
      {detail ? (
        <Text style={[styles.detail, detailColor ? { color: detailColor } : null]}>{detail}</Text>
      ) : null}
    </View>
    {children}
  </View>
);

export const ToggleRow: React.FC<{
  label: string;
  detail?: string;
  detailColor?: string;
  value: boolean;
  disabled?: boolean;
  onChange: (value: boolean) => void;
}> = ({ label, detail, detailColor, value, disabled, onChange }) => (
  <SettingRow label={label} detail={detail} detailColor={detailColor}>
    <Switch
      accessibilityLabel={label}
      value={value}
      disabled={disabled}
      onValueChange={(next) => {
        tapHaptic();
        onChange(next);
      }}
      trackColor={{ false: colors.surfaceHighlight, true: colors.accent }}
      thumbColor={colors.text}
      ios_backgroundColor={colors.surfaceHighlight}
    />
  </SettingRow>
);

/** A small set of choices on its own line, full width. */
export function ChoiceRow<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: ReadonlyArray<SegmentOption<T>>;
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <View style={styles.choice}>
      <Text style={styles.label}>{label}</Text>
      <SegmentedControl
        options={options}
        value={value}
        onChange={onChange}
        style={styles.segments}
      />
    </View>
  );
}

export const StepperRow: React.FC<{
  label: string;
  value: number;
  unit: string;
  step: number;
  min: number;
  max: number;
  digits?: number;
  detail?: string;
  /** Offsets show their sign and light up once they leave zero. */
  signed?: boolean;
  onChange: (value: number) => void;
}> = ({ label, value, unit, step, min, max, digits = 0, detail, signed = false, onChange }) => {
  const nudge = (direction: 1 | -1) => {
    tapHaptic();
    const next = Math.max(min, Math.min(max, value + direction * step));
    // Repeated 0.1 steps drift in binary; settle on what the row displays.
    onChange(Number(next.toFixed(digits)));
  };
  const button = (direction: 1 | -1) => {
    const blocked = direction > 0 ? value >= max : value <= min;
    return (
      <Pressable
        onPress={() => nudge(direction)}
        disabled={blocked}
        accessibilityRole="button"
        accessibilityLabel={`${direction > 0 ? 'Increase' : 'Decrease'} ${label}`}
        hitSlop={2}
        style={({ pressed }) => [styles.step, (pressed || blocked) && styles.dim]}
      >
        <Ionicons name={direction > 0 ? 'add' : 'remove'} size={20} color={colors.text} />
      </Pressable>
    );
  };
  return (
    <SettingRow label={label} detail={detail}>
      <View style={styles.stepper}>
        {button(-1)}
        <Text
          style={[styles.stepValue, signed && value !== 0 && styles.stepValueSet]}
          accessibilityLabel={`${label} ${value} ${unit}`}
          numberOfLines={1}
          adjustsFontSizeToFit
        >
          {signed && value > 0 ? '+' : ''}
          {value.toFixed(digits)}
          <Text style={styles.stepUnit}> {unit}</Text>
        </Text>
        {button(1)}
      </View>
    </SettingRow>
  );
};

/** Reference material that stays folded until someone needs it. */
export const Disclosure: React.FC<{ label: string; children: React.ReactNode }> = ({
  label,
  children,
}) => {
  const [open, setOpen] = useState(false);
  return (
    <View>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen((current) => !current)}
        style={styles.row}
      >
        <Text style={[styles.label, styles.flex]}>{label}</Text>
        <Ionicons
          name={open ? 'chevron-up' : 'chevron-down'}
          color={colors.textMuted}
          size={18}
        />
      </Pressable>
      {open && <View style={styles.disclosed}>{children}</View>}
    </View>
  );
};

const styles = StyleSheet.create({
  flex: { flex: 1 },
  dim: { opacity: 0.4 },
  section: { gap: spacing.md },
  title: { ...heading, fontSize: 15, color: colors.textSecondary, fontFamily: fonts.medium },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.lg,
  },
  nextRow: { borderTopWidth: 1, borderTopColor: colors.border },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.lg,
    minHeight: 60,
    paddingVertical: spacing.md,
  },
  label: { color: colors.text, fontSize: 15, fontFamily: fonts.medium },
  detail: { ...body, marginTop: 2 },
  choice: { gap: spacing.md, paddingVertical: spacing.lg },
  segments: { backgroundColor: colors.bg },
  stepper: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  step: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surfaceElevated,
  },
  stepValue: { ...numeral, width: 78, fontSize: 15, textAlign: 'center', color: colors.text },
  stepValueSet: { color: colors.accentBright },
  stepUnit: { color: colors.textMuted, fontSize: 11, fontFamily: fonts.medium },
  disclosed: { paddingBottom: spacing.lg },
  steps: { gap: spacing.md },
  stepLine: { flexDirection: 'row', gap: spacing.md },
  marker: { ...numeral, color: colors.accent, lineHeight: 20, width: 12 },
  note: { ...body, color: colors.textMuted, fontSize: 12.5, lineHeight: 18 },
});
