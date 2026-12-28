import { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import ObdBluetooth, { type ShareCapabilities } from '@/../modules/obd-bluetooth';
import { SheetRow } from '@/components/live/BottomSheet';
import { errorText, SegmentedControl, type IconName, type SegmentOption } from '@/components/live/shared';
import { exportAndShareRide, type RideExportFormat } from '@/export/rideExporter';
import {
  buildShareCardSpec,
  type ShareCardFormat,
  type ShareCardStyle,
  type ShareRouteColorMode,
} from '@/export/shareCard';
import { hasMeasuredObdSpeed } from '@/telemetry/rideStats';
import { colors, radii, spacing } from '@/theme/colors';
import { body, heading, label } from '@/theme/typography';
import type { RideDetail, UnitSystem } from '@/types';
import { ShareCardPreview } from './ShareCardPreview';

type ShareMode = 'social' | 'files';
type SocialAction = 'ig_story' | 'x_post' | 'save' | 'more';

const MODE_OPTIONS: ReadonlyArray<SegmentOption<ShareMode>> = [
  { value: 'social', label: 'Social Card' },
  { value: 'files', label: 'Export Data' },
];

const FORMAT_OPTIONS: ReadonlyArray<SegmentOption<ShareCardFormat>> = [
  { value: 'ig_story', label: 'IG Story · 9:16' },
  { value: 'x_post', label: 'X Post · 16:9' },
];

const STYLE_OPTIONS: ReadonlyArray<{ id: ShareCardStyle; label: string; icon: IconName }> = [
  { id: 'obsidian', label: 'Obsidian', icon: 'moon-outline' },
  { id: 'photo', label: 'Photo', icon: 'image-outline' },
  { id: 'transparent', label: 'Sticker', icon: 'layers-outline' },
];

const ROUTE_COLORS: ReadonlyArray<{ id: ShareRouteColorMode; label: string; swatch: string }> = [
  { id: 'heatmap', label: 'Speed', swatch: colors.accent },
  { id: 'cyan', label: 'Cyan', swatch: '#38BDF8' },
  { id: 'white', label: 'White', swatch: '#F8FAFC' },
];

const FILE_FORMATS: ReadonlyArray<{ format: RideExportFormat; label: string; detail: string }> = [
  { format: 'gpx', label: 'GPX', detail: 'Route for maps and fitness apps' },
  { format: 'csv', label: 'CSV', detail: 'Every sample as a spreadsheet row' },
  { format: 'json', label: 'JSON', detail: 'The complete ride for your own tools' },
];

export function ExportSheet({
  ride,
  hasTrack,
  units,
  visible,
  onClose,
}: {
  ride: RideDetail;
  hasTrack: boolean;
  units: UnitSystem;
  visible: boolean;
  onClose: () => void;
}) {
  const { width: screenW, height: screenH } = useWindowDimensions();
  const [mode, setMode] = useState<ShareMode>('social');
  const [format, setFormat] = useState<ShareCardFormat>('ig_story');
  const [style, setStyle] = useState<ShareCardStyle>('obsidian');
  const [routeColorMode, setRouteColorMode] = useState<ShareRouteColorMode>('heatmap');
  const [hideTopSpeed, setHideTopSpeed] = useState(false);
  const [showHeartRate, setShowHeartRate] = useState(true);
  const [showDynamics, setShowDynamics] = useState(true);
  const [photoUri, setPhotoUri] = useState<string | null>(null);
  const [caps, setCaps] = useState<ShareCapabilities>({ instagramInstalled: false, xInstalled: false });
  const [busyAction, setBusyAction] = useState<SocialAction | null>(null);
  const [exportingFile, setExportingFile] = useState<RideExportFormat | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const hasSpeed = hasMeasuredObdSpeed(ride.stats);
  const hasHeartRate = ride.stats.avgHeartRateBpm != null;

  useEffect(() => {
    if (!visible) return;
    setStatusMessage(null);
    void ObdBluetooth.getShareCapabilities()
      .then(setCaps)
      .catch(() => {});
  }, [visible]);

  const spec = useMemo(
    () =>
      buildShareCardSpec(ride, {
        format,
        style,
        routeColorMode,
        units,
        hideTopSpeed,
        showHeartRate: hasHeartRate && showHeartRate,
        showDynamics: hasSpeed && showDynamics,
        backgroundPhotoUri: photoUri,
      }),
    [ride, format, style, routeColorMode, units, hideTopSpeed, hasHeartRate, showHeartRate, hasSpeed, showDynamics, photoUri]
  );

  const pickPhoto = async () => {
    try {
      const uri = await ObdBluetooth.pickSharePhoto();
      if (uri) {
        setPhotoUri(uri);
        setStyle('photo');
        setStatusMessage(null);
      }
    } catch (error) {
      Alert.alert('Could not pick photo', errorText(error));
    }
  };

  const selectStyle = (next: ShareCardStyle) => {
    setStyle(next);
    setStatusMessage(null);
    if (next === 'photo' && !photoUri) {
      void pickPhoto();
    }
  };

  const runSocialShare = async (action: SocialAction) => {
    setBusyAction(action);
    setStatusMessage(null);
    try {
      const targetFormat: ShareCardFormat =
        action === 'ig_story' ? 'ig_story' : action === 'x_post' ? 'x_post' : format;
      const renderSpec =
        targetFormat === spec.format
          ? spec
          : buildShareCardSpec(ride, {
              format: targetFormat,
              style,
              routeColorMode,
              units,
              hideTopSpeed,
              showHeartRate: hasHeartRate && showHeartRate,
              showDynamics: hasSpeed && showDynamics,
              backgroundPhotoUri: photoUri,
            });

      const rendered = await ObdBluetooth.renderShareCard(JSON.stringify(renderSpec));

      if (action === 'ig_story') {
        const res = await ObdBluetooth.shareToInstagramStory(
          rendered.path,
          renderSpec.style === 'transparent',
          '#080A0F',
          '#141D2E'
        );
        if (res.fallback) {
          setStatusMessage('Instagram not installed — opened Android share sheet.');
        } else if (res.directStory === false) {
          setStatusMessage('Opened Instagram — pick Stories to post.');
        }
      } else if (action === 'x_post') {
        const res = await ObdBluetooth.shareToX(rendered.path, renderSpec.caption);
        if (res.fallback) {
          setStatusMessage('X not installed — opened Android share sheet with caption.');
        }
      } else if (action === 'save') {
        await ObdBluetooth.saveShareCardToGallery(
          rendered.path,
          `${ride.title}-${targetFormat}`
        );
        setStatusMessage('Saved PNG to Pictures / Dicey Wheels.');
      } else {
        await ObdBluetooth.shareImageFile(
          rendered.path,
          targetFormat === 'x_post' ? renderSpec.caption : null
        );
      }
    } catch (error) {
      Alert.alert('Share failed', errorText(error));
    } finally {
      setBusyAction(null);
    }
  };

  const shareFile = async (fileFormat: RideExportFormat) => {
    setExportingFile(fileFormat);
    try {
      await exportAndShareRide(ride, fileFormat);
      onClose();
    } catch (error) {
      Alert.alert('Export failed', errorText(error));
    } finally {
      setExportingFile(null);
    }
  };

  const previewMaxW = Math.min(screenW - spacing.lg * 2, 420);
  const previewMaxH = format === 'ig_story' ? Math.min(screenH * 0.42, 360) : Math.min(screenH * 0.30, 240);
  const busy = busyAction !== null;

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="fullScreen" onRequestClose={onClose}>
      <SafeAreaView style={styles.screen} edges={['top', 'bottom', 'left', 'right']}>
        <View style={styles.header}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close share studio"
            onPress={onClose}
            hitSlop={12}
            style={styles.closeBtn}
          >
            <Ionicons name="close" size={24} color={colors.text} />
          </Pressable>
          <View style={styles.headerText}>
            <Text style={styles.headerTitle} numberOfLines={1}>Share ride</Text>
            <Text style={styles.headerSub} numberOfLines={1}>{ride.title}</Text>
          </View>
          <View style={styles.closeSpacer} />
        </View>

        <View style={styles.topSwitch}>
          <SegmentedControl options={MODE_OPTIONS} value={mode} onChange={setMode} />
        </View>

        {mode === 'social' ? (
          <>
            <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
              <SegmentedControl options={FORMAT_OPTIONS} value={format} onChange={setFormat} />

              <View style={styles.previewStage}>
                <ShareCardPreview spec={spec} maxWidth={previewMaxW} maxHeight={previewMaxH} />
              </View>

              {/* Style & route color controls */}
              <View style={styles.controlsCard}>
                <View style={styles.controlRow}>
                  <Text style={styles.controlLabel}>Style</Text>
                  <View style={styles.chipRow}>
                    {STYLE_OPTIONS.map((opt) => {
                      const active = style === opt.id;
                      return (
                        <Pressable
                          key={opt.id}
                          accessibilityRole="button"
                          accessibilityState={{ selected: active }}
                          onPress={() => selectStyle(opt.id)}
                          style={[styles.chip, active && styles.chipActive]}
                        >
                          <Ionicons name={opt.icon} size={14} color={active ? colors.accentBright : colors.textSecondary} />
                          <Text style={[styles.chipText, active && styles.chipTextActive]}>{opt.label}</Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>

                {style === 'photo' && (
                  <Pressable onPress={() => void pickPhoto()} style={styles.photoPickerBtn}>
                    <Ionicons name="images-outline" size={16} color={colors.accent} />
                    <Text style={styles.photoPickerText}>
                      {photoUri ? 'Change background photo' : 'Choose photo from gallery'}
                    </Text>
                  </Pressable>
                )}

                {hasTrack && (
                  <View style={styles.controlRow}>
                    <Text style={styles.controlLabel}>Route</Text>
                    <View style={styles.chipRow}>
                      {ROUTE_COLORS.map((opt) => {
                        const disabled = opt.id === 'heatmap' && !hasSpeed;
                        const active = (disabled ? 'cyan' : routeColorMode) === opt.id && !disabled;
                        return (
                          <Pressable
                            key={opt.id}
                            disabled={disabled}
                            accessibilityRole="button"
                            accessibilityState={{ selected: active, disabled }}
                            onPress={() => setRouteColorMode(opt.id)}
                            style={[styles.chip, active && styles.chipActive, disabled && styles.chipDisabled]}
                          >
                            <View style={[styles.swatch, { backgroundColor: opt.swatch }]} />
                            <Text style={[styles.chipText, active && styles.chipTextActive]}>{opt.label}</Text>
                          </Pressable>
                        );
                      })}
                    </View>
                  </View>
                )}

                <View style={styles.controlRow}>
                  <Text style={styles.controlLabel}>Stats</Text>
                  <View style={styles.chipRow}>
                    {hasSpeed && (
                      <Pressable
                        accessibilityRole="switch"
                        accessibilityState={{ checked: hideTopSpeed }}
                        onPress={() => setHideTopSpeed((v) => !v)}
                        style={[styles.chip, hideTopSpeed && styles.chipWarn]}
                      >
                        <Ionicons
                          name={hideTopSpeed ? 'eye-off-outline' : 'speedometer-outline'}
                          size={14}
                          color={hideTopSpeed ? colors.amber : colors.textSecondary}
                        />
                        <Text style={[styles.chipText, hideTopSpeed && styles.chipTextWarn]}>
                          {hideTopSpeed ? 'Top speed hidden' : 'Hide top speed'}
                        </Text>
                      </Pressable>
                    )}
                    {hasSpeed && (
                      <Pressable
                        accessibilityRole="switch"
                        accessibilityState={{ checked: showDynamics }}
                        onPress={() => setShowDynamics((v) => !v)}
                        style={[styles.chip, showDynamics && styles.chipActive]}
                      >
                        <Text style={[styles.chipText, showDynamics && styles.chipTextActive]}>Accel / Brake</Text>
                      </Pressable>
                    )}
                    {hasHeartRate && (
                      <Pressable
                        accessibilityRole="switch"
                        accessibilityState={{ checked: showHeartRate }}
                        onPress={() => setShowHeartRate((v) => !v)}
                        style={[styles.chip, showHeartRate && styles.chipHr]}
                      >
                        <Ionicons name="heart" size={13} color={showHeartRate ? colors.hr : colors.textMuted} />
                        <Text style={[styles.chipText, showHeartRate && styles.chipTextHr]}>HR</Text>
                      </Pressable>
                    )}
                  </View>
                </View>
              </View>

              {format === 'x_post' && (
                <View style={styles.captionBox}>
                  <Text style={styles.captionLabel}>X POST CAPTION</Text>
                  <Text style={styles.captionText}>{spec.caption}</Text>
                </View>
              )}

              {style === 'transparent' && (
                <Text style={styles.hint}>
                  Sticker exports a transparent PNG that drops straight onto an Instagram Story background or your camera roll.
                </Text>
              )}

              {statusMessage && (
                <View style={styles.statusBanner}>
                  <Ionicons name="checkmark-circle" size={16} color={colors.green} />
                  <Text style={styles.statusText}>{statusMessage}</Text>
                </View>
              )}
            </ScrollView>

            {/* Primary share action dock */}
            <View style={styles.dock}>
              <View style={styles.primaryActions}>
                <Pressable
                  accessibilityRole="button"
                  disabled={busy}
                  onPress={() => void runSocialShare('ig_story')}
                  style={({ pressed }) => [
                    styles.actionBtn,
                    format === 'ig_story' ? styles.actionPrimary : styles.actionSecondary,
                    pressed && styles.pressed,
                    busy && styles.disabled,
                  ]}
                >
                  {busyAction === 'ig_story' ? (
                    <ActivityIndicator color={format === 'ig_story' ? colors.primaryText : colors.text} size="small" />
                  ) : (
                    <Ionicons
                      name="logo-instagram"
                      size={18}
                      color={format === 'ig_story' ? colors.primaryText : colors.text}
                    />
                  )}
                  <Text
                    style={[
                      styles.actionText,
                      format === 'ig_story' ? styles.actionPrimaryText : styles.actionSecondaryText,
                    ]}
                    numberOfLines={1}
                  >
                    IG Story
                  </Text>
                </Pressable>

                <Pressable
                  accessibilityRole="button"
                  disabled={busy}
                  onPress={() => void runSocialShare('x_post')}
                  style={({ pressed }) => [
                    styles.actionBtn,
                    format === 'x_post' ? styles.actionPrimary : styles.actionSecondary,
                    pressed && styles.pressed,
                    busy && styles.disabled,
                  ]}
                >
                  {busyAction === 'x_post' ? (
                    <ActivityIndicator color={format === 'x_post' ? colors.primaryText : colors.text} size="small" />
                  ) : (
                    <Ionicons
                      name="logo-twitter"
                      size={18}
                      color={format === 'x_post' ? colors.primaryText : colors.text}
                    />
                  )}
                  <Text
                    style={[
                      styles.actionText,
                      format === 'x_post' ? styles.actionPrimaryText : styles.actionSecondaryText,
                    ]}
                    numberOfLines={1}
                  >
                    Post on X
                  </Text>
                </Pressable>
              </View>

              <View style={styles.utilityRow}>
                <Pressable
                  accessibilityRole="button"
                  disabled={busy}
                  onPress={() => void runSocialShare('save')}
                  style={({ pressed }) => [styles.utilityBtn, pressed && styles.pressed]}
                >
                  {busyAction === 'save' ? (
                    <ActivityIndicator color={colors.accent} size="small" />
                  ) : (
                    <Ionicons name="download-outline" size={16} color={colors.accent} />
                  )}
                  <Text style={styles.utilityText}>Save PNG</Text>
                </Pressable>

                <Pressable
                  accessibilityRole="button"
                  disabled={busy}
                  onPress={() => void runSocialShare('more')}
                  style={({ pressed }) => [styles.utilityBtn, pressed && styles.pressed]}
                >
                  {busyAction === 'more' ? (
                    <ActivityIndicator color={colors.textSecondary} size="small" />
                  ) : (
                    <Ionicons name="share-social-outline" size={16} color={colors.textSecondary} />
                  )}
                  <Text style={styles.utilityText}>More apps</Text>
                </Pressable>
              </View>

              {(!caps.instagramInstalled || !caps.xInstalled) && (
                <Text style={styles.capsHint}>
                  {!caps.instagramInstalled && !caps.xInstalled
                    ? 'Instagram / X not detected — buttons open Android share sheet.'
                    : !caps.instagramInstalled
                    ? 'Instagram not detected — IG Story falls back to Android share sheet.'
                    : 'X not detected — Post on X falls back to Android share sheet.'}
                </Text>
              )}
            </View>
          </>
        ) : (
          <ScrollView contentContainerStyle={styles.filesContent}>
            <View style={styles.filesCard}>
              {FILE_FORMATS.map(({ format: fileFmt, label: fileLabel, detail }) => {
                const noRoute = fileFmt === 'gpx' && !hasTrack;
                return (
                  <SheetRow
                    key={fileFmt}
                    label={fileLabel}
                    icon="download-outline"
                    detail={
                      noRoute
                        ? 'Unavailable. This ride has no GPS route; CSV and JSON still have everything else.'
                        : detail
                    }
                    busy={exportingFile === fileFmt}
                    disabled={noRoute || (exportingFile !== null && exportingFile !== fileFmt)}
                    onPress={() => void shareFile(fileFmt)}
                  />
                );
              })}
            </View>
          </ScrollView>
        )}
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  closeBtn: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  closeSpacer: { width: 44 },
  headerText: { flex: 1, alignItems: 'center' },
  headerTitle: heading,
  headerSub: { color: colors.textSecondary, fontSize: 12 },
  topSwitch: { paddingHorizontal: spacing.lg, paddingTop: spacing.md },
  scrollContent: { padding: spacing.lg, gap: spacing.md, paddingBottom: 20 },
  previewStage: { paddingVertical: spacing.xs, alignItems: 'center', justifyContent: 'center' },
  controlsCard: {
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    gap: spacing.md,
  },
  controlRow: { gap: 8 },
  controlLabel: label,
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: radii.pill,
    backgroundColor: colors.surfaceElevated,
    borderWidth: 1,
    borderColor: colors.border,
  },
  chipActive: { backgroundColor: colors.accentMuted, borderColor: colors.accent },
  chipWarn: { backgroundColor: colors.amberMuted, borderColor: colors.amber },
  chipHr: { backgroundColor: colors.hrMuted, borderColor: colors.hr },
  chipDisabled: { opacity: 0.4 },
  chipText: { color: colors.textSecondary, fontSize: 12.5, fontWeight: '600' },
  chipTextActive: { color: colors.accentBright },
  chipTextWarn: { color: colors.amber },
  chipTextHr: { color: colors.hr },
  swatch: { width: 8, height: 8, borderRadius: 4 },
  photoPickerBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 10,
    borderRadius: radii.md,
    backgroundColor: colors.surfaceElevated,
    borderWidth: 1,
    borderColor: colors.border,
  },
  photoPickerText: { color: colors.accent, fontSize: 13, fontWeight: '600' },
  captionBox: {
    backgroundColor: colors.surface,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    gap: 4,
  },
  captionLabel: label,
  captionText: { color: colors.textSecondary, fontSize: 12.5, lineHeight: 18 },
  hint: { ...body, fontSize: 12, textAlign: 'center' },
  statusBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: colors.greenMuted,
    borderWidth: 1,
    borderColor: colors.green,
    borderRadius: radii.md,
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
  },
  statusText: { color: colors.text, fontSize: 13, fontWeight: '600', flex: 1 },
  dock: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    paddingBottom: spacing.md,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    backgroundColor: colors.surface,
    gap: spacing.sm,
  },
  primaryActions: { flexDirection: 'row', gap: spacing.sm },
  actionBtn: {
    flex: 1,
    minHeight: 50,
    borderRadius: radii.md,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 14,
  },
  actionPrimary: { backgroundColor: colors.accent },
  actionSecondary: {
    backgroundColor: colors.surfaceElevated,
    borderWidth: 1,
    borderColor: colors.border,
  },
  actionText: { fontSize: 14.5, fontWeight: '700' },
  actionPrimaryText: { color: colors.primaryText },
  actionSecondaryText: { color: colors.text },
  utilityRow: { flexDirection: 'row', gap: spacing.sm },
  utilityBtn: {
    flex: 1,
    minHeight: 40,
    borderRadius: radii.md,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: colors.bg,
    borderWidth: 1,
    borderColor: colors.border,
  },
  utilityText: { color: colors.textSecondary, fontSize: 13, fontWeight: '600' },
  capsHint: { color: colors.textMuted, fontSize: 11, textAlign: 'center' },
  filesContent: { padding: spacing.lg },
  filesCard: {
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.md,
  },
  pressed: { opacity: 0.78 },
  disabled: { opacity: 0.5 },
});
