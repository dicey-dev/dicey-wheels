import { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator, Alert, type LayoutChangeEvent, Modal, Pressable, ScrollView, StyleSheet, Text,
  useWindowDimensions, View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import ObdBluetooth from '@/../modules/obd-bluetooth';
import { BottomSheet, SheetRow } from '@/components/live/BottomSheet';
import { errorText, type IconName, SegmentedControl, type SegmentOption, tapHaptic } from '@/components/live/shared';
import { exportAndShareRide, type RideExportFormat } from '@/export/rideExporter';
import {
  buildShareCardSpec, type ShareCardFormat, type ShareCardStyle, type ShareRouteColorMode,
} from '@/export/shareCard';
import { hasMeasuredObdSpeed } from '@/telemetry/rideStats';
import { colors, radii, spacing } from '@/theme/colors';
import { body, fonts, heading } from '@/theme/typography';
import type { RideDetail, UnitSystem } from '@/types';
import { ShareCardPreview } from './ShareCardPreview';

/** The card is the point of this screen, so it takes most of it. */
const STAGE_SHARE = 0.58;

const FORMATS: ReadonlyArray<SegmentOption<ShareCardFormat>> = [
  { value: 'story_9_16', label: '9:16' },
  { value: 'wide_16_9', label: '16:9' },
];
const LOOKS: ReadonlyArray<SegmentOption<ShareCardStyle>> = [
  { value: 'obsidian', label: 'Real Map' },
  { value: 'photo', label: 'Photo' },
  { value: 'transparent', label: 'Sticker' },
];
const ROUTES: ReadonlyArray<SegmentOption<ShareRouteColorMode>> = [
  { value: 'heatmap', label: 'Heat' },
  { value: 'cyan', label: 'Emerald' },
  { value: 'white', label: 'White' },
];

type Target = 'instagram' | 'x' | 'save';

const TARGETS: ReadonlyArray<{ target: Target; label: string; icon: IconName; hint: string }> = [
  { target: 'instagram', label: 'Instagram', icon: 'camera-outline', hint: 'Opens the share menu with the card' },
  { target: 'x', label: 'X', icon: 'share-social-outline', hint: 'Opens the share menu with the card and a caption' },
  { target: 'save', label: 'Save PNG', icon: 'download-outline', hint: 'Saves the card to your gallery' },
];

const FILES: ReadonlyArray<{ format: RideExportFormat; label: string; detail: string }> = [
  { format: 'gpx', label: 'GPX', detail: 'Route for maps and fitness apps' },
  { format: 'csv', label: 'CSV', detail: 'Every sample as a spreadsheet row' },
  { format: 'json', label: 'JSON', detail: 'The complete ride for your own tools' },
];

function Toggle({ label, on, onChange }: { label: string; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <Pressable accessibilityRole="switch" accessibilityState={{ checked: on }} accessibilityLabel={label}
      onPress={() => { tapHaptic(); onChange(!on); }} style={[styles.toggle, on && styles.toggleOn]}>
      <Ionicons name={on ? 'checkmark' : 'add'} size={14} color={on ? colors.accent : colors.textMuted} />
      <Text style={[styles.toggleText, on && styles.toggleTextOn]} maxFontSizeMultiplier={1.15}>{label}</Text>
    </Pressable>
  );
}

export function ExportSheet({ ride, hasTrack, units, visible, onClose }: {
  ride: RideDetail;
  hasTrack: boolean;
  units: UnitSystem;
  visible: boolean;
  onClose: () => void;
}) {
  const window = useWindowDimensions();
  const [stage, setStage] = useState({ width: 0, height: 0 });
  const [format, setFormat] = useState<ShareCardFormat>('story_9_16');
  const [style, setStyle] = useState<ShareCardStyle>('obsidian');
  const [routeColor, setRouteColor] = useState<ShareRouteColorMode>('heatmap');
  const [hideTopSpeed, setHideTopSpeed] = useState(false);
  const [showHeartRate, setShowHeartRate] = useState(false);
  const [showDynamics, setShowDynamics] = useState(false);
  const [photoUri, setPhotoUri] = useState<string | null>(null);
  const [busy, setBusy] = useState<Target | null>(null);
  const [filesOpen, setFilesOpen] = useState(false);
  const [exporting, setExporting] = useState<RideExportFormat | null>(null);
  const [saved, setSaved] = useState(false);

  const hasSpeed = hasMeasuredObdSpeed(ride.stats);
  const hasHeartRate = ride.stats.avgHeartRateBpm != null;
  const route = !hasSpeed && routeColor === 'heatmap' ? 'cyan' : routeColor;

  const spec = useMemo(
    () => buildShareCardSpec(ride, {
      format, style, routeColorMode: route, units, hideTopSpeed, showHeartRate, showDynamics, backgroundPhotoUri: photoUri,
    }),
    [ride, format, style, route, units, hideTopSpeed, showHeartRate, showDynamics, photoUri]
  );
  // The saved note belongs to the card it was said about.
  useEffect(() => setSaved(false), [spec, visible]);

  const selectLook = async (next: ShareCardStyle) => {
    if (next !== 'photo') {
      setStyle(next);
      return;
    }
    if (photoUri && style !== 'photo') {
      setStyle('photo');
      return;
    }
    try {
      const uri = await ObdBluetooth.pickSharePhoto();
      // Backing out of the picker leaves the card as it was.
      if (uri) {
        setPhotoUri(uri);
        setStyle('photo');
      }
    } catch (error) {
      Alert.alert('Could not pick photo', errorText(error));
    }
  };

  const send = async (target: Target) => {
    tapHaptic();
    setBusy(target);
    setSaved(false);
    try {
      const { path } = await ObdBluetooth.renderShareCard(JSON.stringify(spec));
      if (target === 'save') {
        await ObdBluetooth.saveShareCardToGallery(path, `${ride.title}-${format}`);
        setSaved(true);
      } else {
        await ObdBluetooth.shareImageFile(path, target === 'x' ? spec.caption : null);
      }
    } catch (error) {
      Alert.alert(target === 'save' ? 'Could not save card' : 'Could not share card', errorText(error));
    } finally {
      setBusy(null);
    }
  };

  const exportFile = async (file: RideExportFormat) => {
    setExporting(file);
    try {
      await exportAndShareRide(ride, file);
      setFilesOpen(false);
    } catch (error) {
      Alert.alert('Export failed', errorText(error));
    } finally {
      setExporting(null);
    }
  };

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="fullScreen" onRequestClose={onClose}>
      <SafeAreaView style={styles.screen}>
        <View style={styles.header}>
          <Pressable accessibilityRole="button" accessibilityLabel="Close share studio" onPress={onClose} style={styles.close}>
            <Ionicons name="close" size={24} color={colors.text} />
          </Pressable>
          <Text style={styles.title} numberOfLines={1} accessibilityRole="header">Share ride</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="Export data as GPX, CSV or JSON"
            onPress={() => setFilesOpen(true)} style={({ pressed }) => [styles.export, pressed && styles.pressed]}>
            <Text style={styles.exportText} maxFontSizeMultiplier={1.15}>Export Data</Text>
          </Pressable>
        </View>

        <View style={[styles.stage, { flexBasis: window.height * STAGE_SHARE }]}
          onLayout={({ nativeEvent: { layout } }: LayoutChangeEvent) =>
            setStage({ width: Math.round(layout.width), height: Math.round(layout.height) })}>
          <ShareCardPreview spec={spec} maxWidth={stage.width} maxHeight={stage.height} />
          {saved && (
            <View style={styles.toast} accessibilityLiveRegion="polite">
              <Ionicons name="checkmark-circle" size={16} color={colors.accent} />
              <Text style={styles.toastText}>Saved to Pictures / Dicey Wheels</Text>
            </View>
          )}
        </View>

        <View style={styles.controls}>
          <View style={styles.line}>
            <SegmentedControl options={FORMATS} value={format} onChange={setFormat} style={styles.format} />
            <View style={styles.flex}>
              <SegmentedControl options={LOOKS} value={style} onChange={(next) => void selectLook(next)} />
            </View>
          </View>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.bleed} contentContainerStyle={styles.row}>
            {hasTrack && (
              <SegmentedControl options={hasSpeed ? ROUTES : ROUTES.slice(1)} value={route} onChange={setRouteColor}
                style={hasSpeed ? styles.route : styles.routeShort} />
            )}
            {style === 'photo' && (
              <Pressable accessibilityRole="button" onPress={() => void selectLook('photo')} style={styles.toggle}>
                <Ionicons name="image-outline" size={14} color={colors.textSecondary} />
                <Text style={styles.toggleText} maxFontSizeMultiplier={1.15}>Change photo</Text>
              </Pressable>
            )}
            {hasSpeed && <Toggle label="Hide top speed" on={hideTopSpeed} onChange={setHideTopSpeed} />}
            {hasHeartRate && <Toggle label="Heart rate" on={showHeartRate} onChange={setShowHeartRate} />}
            {hasSpeed && <Toggle label="G-force" on={showDynamics} onChange={setShowDynamics} />}
          </ScrollView>
        </View>

        <View style={styles.dock}>
          {TARGETS.map(({ target, label, icon, hint }, index) => (
            <Pressable key={target} accessibilityRole="button" accessibilityLabel={label} accessibilityHint={hint}
              accessibilityState={{ busy: busy === target, disabled: busy !== null }} disabled={busy !== null}
              onPress={() => void send(target)}
              style={({ pressed }) => [styles.target, index > 0 && styles.divided, pressed && styles.pressed,
                busy !== null && busy !== target && styles.dim]}>
              {busy === target ? <ActivityIndicator size="small" color={colors.accent} />
                : <Ionicons name={icon} size={20} color={colors.text} />}
              <Text style={styles.targetText} numberOfLines={1} maxFontSizeMultiplier={1.15}>{label}</Text>
            </Pressable>
          ))}
        </View>

        <BottomSheet visible={filesOpen} onClose={() => setFilesOpen(false)} title="Export data"
          subtitle="Files include the full recorded route and telemetry.">
          <View>
            {FILES.map(({ format: file, label, detail }) => {
              const noRoute = file === 'gpx' && !hasTrack;
              return (
                <SheetRow key={file} label={label} icon="document-outline" busy={exporting === file}
                  detail={noRoute ? 'This ride has no GPS route. CSV and JSON still have everything else.' : detail}
                  disabled={noRoute || (exporting !== null && exporting !== file)} onPress={() => void exportFile(file)} />
              );
            })}
          </View>
        </BottomSheet>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  flex: { flex: 1 },
  pressed: { opacity: 0.65 },
  dim: { opacity: 0.4 },
  header: { flexDirection: 'row', alignItems: 'center', height: 56, paddingLeft: 4, paddingRight: spacing.lg },
  close: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  title: { ...heading, flex: 1, fontFamily: fonts.medium },
  export: {
    minHeight: 36, justifyContent: 'center', paddingHorizontal: 14, borderRadius: radii.pill, borderWidth: 1,
    borderColor: colors.border, backgroundColor: colors.surface,
  },
  exportText: { color: colors.text, fontFamily: fonts.medium, fontSize: 14 },
  // May shrink on a short screen, so the share buttons always stay in view.
  stage: { flexGrow: 1, flexShrink: 1, marginHorizontal: spacing.lg, alignItems: 'center', justifyContent: 'center' },
  toast: {
    position: 'absolute', bottom: spacing.md, flexDirection: 'row', alignItems: 'center', gap: spacing.sm,
    paddingHorizontal: 14, minHeight: 40, borderRadius: radii.pill, borderWidth: 1, borderColor: colors.edge,
    backgroundColor: colors.dock,
  },
  toastText: { ...body, color: colors.text },
  controls: { gap: spacing.sm, paddingHorizontal: spacing.lg, paddingVertical: spacing.md },
  line: { flexDirection: 'row', gap: spacing.sm },
  format: { width: 108 },
  route: { width: 212 },
  routeShort: { width: 150 },
  bleed: { marginHorizontal: -spacing.lg, flexGrow: 0 },
  row: { gap: spacing.sm, paddingHorizontal: spacing.lg, alignItems: 'center' },
  toggle: {
    flexDirection: 'row', alignItems: 'center', gap: 5, height: 42, paddingHorizontal: 12, borderRadius: 10,
    borderWidth: 1, borderColor: colors.border, backgroundColor: '#0A0C0F',
  },
  toggleOn: { borderColor: colors.accent, backgroundColor: colors.accentMuted },
  toggleText: { color: colors.textSecondary, fontFamily: fonts.medium, fontSize: 13 },
  toggleTextOn: { color: colors.text },
  dock: {
    flexDirection: 'row', marginHorizontal: spacing.md, marginBottom: spacing.md, borderRadius: radii.lg,
    borderWidth: 1, borderColor: colors.edge, backgroundColor: colors.dock,
  },
  target: { flex: 1, minHeight: 62, alignItems: 'center', justifyContent: 'center', gap: 4 },
  divided: { borderLeftWidth: 1, borderLeftColor: colors.border },
  targetText: { color: colors.text, fontFamily: fonts.medium, fontSize: 13 },
});
