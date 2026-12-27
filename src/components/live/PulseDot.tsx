import React, { useEffect, useRef } from 'react';
import { AccessibilityInfo, Animated, StyleProp, ViewStyle } from 'react-native';

/** Recording indicator. Breathes slowly, and holds still when the system asks for less motion. */
export const PulseDot: React.FC<{ color: string; size: number; style?: StyleProp<ViewStyle> }> = ({
  color,
  size,
  style,
}) => {
  const opacity = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(opacity, { toValue: 0.3, duration: 900, useNativeDriver: true }),
        Animated.timing(opacity, { toValue: 1, duration: 900, useNativeDriver: true }),
      ])
    );
    let mounted = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((reduced) => {
        if (mounted && !reduced) loop.start();
      })
      .catch(() => {});
    return () => {
      mounted = false;
      loop.stop();
    };
  }, [opacity]);
  return (
    <Animated.View
      style={[
        { width: size, height: size, borderRadius: size / 2, backgroundColor: color, opacity },
        style,
      ]}
    />
  );
};
