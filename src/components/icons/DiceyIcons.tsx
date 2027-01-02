import React from 'react';
import Svg, { Circle, Line, Path, Polyline, Rect } from 'react-native-svg';

export interface IconProps {
  size?: number;
  color?: string;
  strokeWidth?: number;
}

/** Custom motorcycle silhouette emblem */
export const MotorcycleIcon: React.FC<IconProps> = ({
  size = 22,
  color = '#F3F4F6',
  strokeWidth = 1.8,
}) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Circle cx="5.5" cy="16.5" r="3.2" stroke={color} strokeWidth={strokeWidth} />
    <Circle cx="18.5" cy="16.5" r="3.2" stroke={color} strokeWidth={strokeWidth} />
    <Path
      d="M5.5 16.5L9.5 10.5H14.5L18.5 16.5M14.5 10.5L16.2 6.5H18.5M9.5 10.5L7.5 10.5M10.5 15.5H14"
      stroke={color}
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </Svg>
);

/** Precision tachometer arc icon for Record tab */
export const TachIcon: React.FC<IconProps> = ({
  size = 22,
  color = '#F3F4F6',
  strokeWidth = 1.9,
}) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path
      d="M4.93 18.07A9.5 9.5 0 1 1 19.07 18.07"
      stroke={color}
      strokeWidth={strokeWidth}
      strokeLinecap="round"
    />
    <Line
      x1="12"
      y1="13"
      x2="16.5"
      y2="8.5"
      stroke={color}
      strokeWidth={strokeWidth}
      strokeLinecap="round"
    />
    <Circle cx="12" cy="13" r="1.6" fill={color} />
  </Svg>
);

/** Live telemetry pulse waveform icon */
export const TelemetryPulseIcon: React.FC<IconProps> = ({
  size = 22,
  color = '#F3F4F6',
  strokeWidth = 1.9,
}) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Polyline
      points="2.5,12.5 6.5,12.5 9.2,5.5 13.5,18.5 16.4,10.5 18.5,12.5 21.5,12.5"
      stroke={color}
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </Svg>
);

/** Winding mountain route ribbon icon for Rides tab */
export const RouteRibbonIcon: React.FC<IconProps> = ({
  size = 22,
  color = '#F3F4F6',
  strokeWidth = 1.9,
}) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Circle cx="6" cy="18.5" r="2.2" stroke={color} strokeWidth={strokeWidth} />
    <Circle cx="18" cy="5.5" r="2.2" stroke={color} strokeWidth={strokeWidth} />
    <Path
      d="M8.2 18.5H14.5C16.8 18.5 16.8 13.5 13.5 13.5H10.5C7.2 13.5 7.2 8.5 10.5 8.5H15.8"
      stroke={color}
      strokeWidth={strokeWidth}
      strokeLinecap="round"
    />
  </Svg>
);

/** Pitched-roof garage with a shutter */
export const GarageIcon: React.FC<IconProps> = ({
  size = 22,
  color = '#FFFFFF',
  strokeWidth = 1.8,
}) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path
      d="M3.5 20V9.6L12 4.5L20.5 9.6V20M7 20V12.5H17V20M7 16.2H17"
      stroke={color}
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </Svg>
);

/** Floating HUD picture-in-picture overlay icon */
export const FloatHudIcon: React.FC<IconProps> = ({
  size = 20,
  color = '#F3F4F6',
  strokeWidth = 1.8,
}) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Rect
      x="3"
      y="4"
      width="18"
      height="16"
      rx="3"
      stroke={color}
      strokeWidth={strokeWidth}
      strokeOpacity={0.5}
    />
    <Rect
      x="10.5"
      y="10.5"
      width="9.5"
      height="7"
      rx="2"
      fill={color}
      fillOpacity={0.22}
      stroke={color}
      strokeWidth={strokeWidth}
    />
  </Svg>
);

/** OBD-II connector / garage icon */
export const ObdPlugIcon: React.FC<IconProps> = ({
  size = 22,
  color = '#F3F4F6',
  strokeWidth = 1.8,
}) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path
      d="M4.5 7.5C4.5 6.4 5.4 5.5 6.5 5.5H17.5C18.6 5.5 19.5 6.4 19.5 7.5L18.2 16.5C18 17.7 17 18.5 15.8 18.5H8.2C7 18.5 6 17.7 5.8 16.5L4.5 7.5Z"
      stroke={color}
      strokeWidth={strokeWidth}
      strokeLinejoin="round"
    />
    <Line x1="8.5" y1="10" x2="8.5" y2="12" stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" />
    <Line x1="12" y1="10" x2="12" y2="12" stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" />
    <Line x1="15.5" y1="10" x2="15.5" y2="12" stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" />
    <Line x1="9.5" y1="14.5" x2="14.5" y2="14.5" stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" />
  </Svg>
);

/** Fullscreen expand icon */
export const ExpandMapIcon: React.FC<IconProps> = ({
  size = 18,
  color = '#F3F4F6',
  strokeWidth = 1.9,
}) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path
      d="M15 3H21V9M9 21H3V15M21 3L14 10M3 21L10 14"
      stroke={color}
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </Svg>
);

/** Map layers / style switcher icon */
export const MapLayersIcon: React.FC<IconProps> = ({
  size = 18,
  color = '#F3F4F6',
  strokeWidth = 1.8,
}) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path
      d="M12 3L21 7.8L12 12.6L3 7.8L12 3Z"
      stroke={color}
      strokeWidth={strokeWidth}
      strokeLinejoin="round"
    />
    <Path
      d="M3 12.2L12 17L21 12.2"
      stroke={color}
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <Path
      d="M3 16.5L12 21.3L21 16.5"
      stroke={color}
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </Svg>
);
