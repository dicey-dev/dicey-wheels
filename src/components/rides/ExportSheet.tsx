import { useState } from 'react';
import { Alert, View } from 'react-native';
import { BottomSheet, SheetRow } from '@/components/live/BottomSheet';
import { errorText } from '@/components/live/shared';
import { exportAndShareRide, type RideExportFormat } from '@/export/rideExporter';
import type { RideDetail } from '@/types';

const FORMATS: ReadonlyArray<{ format: RideExportFormat; label: string; detail: string }> = [
  { format: 'gpx', label: 'GPX', detail: 'Route for maps and fitness apps' },
  { format: 'csv', label: 'CSV', detail: 'Every sample as a spreadsheet row' },
  { format: 'json', label: 'JSON', detail: 'The complete ride for your own tools' },
];

export function ExportSheet({ ride, hasTrack, visible, onClose }: {
  ride: RideDetail;
  hasTrack: boolean;
  visible: boolean;
  onClose: () => void;
}) {
  const [exporting, setExporting] = useState<RideExportFormat | null>(null);
  const share = async (format: RideExportFormat) => {
    setExporting(format);
    try {
      await exportAndShareRide(ride, format);
      onClose();
    } catch (error) {
      Alert.alert('Export failed', errorText(error));
    } finally {
      setExporting(null);
    }
  };
  return (
    <BottomSheet visible={visible} onClose={onClose} title="Share ride" subtitle={ride.title}>
      <View>
        {FORMATS.map(({ format, label, detail }) => {
          const noRoute = format === 'gpx' && !hasTrack;
          return (
            <SheetRow key={format} label={label} icon="download-outline"
              detail={noRoute ? 'Unavailable. This ride has no GPS route; CSV and JSON still have everything else.' : detail}
              busy={exporting === format} disabled={noRoute || (exporting !== null && exporting !== format)}
              onPress={() => void share(format)} />
          );
        })}
      </View>
    </BottomSheet>
  );
}
