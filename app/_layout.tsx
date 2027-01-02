import { useFonts } from 'expo-font';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AppProvider } from '@/state/AppContext';
import { colors } from '@/theme/colors';
import { fonts } from '@/theme/typography';

export default function RootLayout() {
  const [fontsLoaded] = useFonts({
    [fonts.regular]: require('../assets/fonts/Barlow-Regular.ttf'),
    [fonts.medium]: require('../assets/fonts/Barlow-Medium.ttf'),
    [fonts.semibold]: require('../assets/fonts/Barlow-SemiBold.ttf'),
    [fonts.bold]: require('../assets/fonts/Barlow-Bold.ttf'),
  });
  return (
    <SafeAreaProvider style={{ backgroundColor: colors.bg }}>
      <AppProvider>
        <StatusBar style="light" backgroundColor={colors.bg} />
        {/* Screens draw at once in the system font. Text measured with it keeps that font, so the
            screens mount once more when Barlow arrives; navigation state and the ride live above. */}
        <Stack key={fontsLoaded ? 'barlow' : 'system'}
          screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bg } }}>
          <Stack.Screen name="(tabs)" />
          <Stack.Screen name="ride/[id]" options={{ animation: 'slide_from_right' }} />
          <Stack.Screen name="diagnostics" options={{ animation: 'slide_from_right' }} />
        </Stack>
      </AppProvider>
    </SafeAreaProvider>
  );
}
