import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'org.novahub.app',
  appName: 'Nova Hub',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
  },
  plugins: {
    LocalNotifications: {
      smallIcon: 'ic_stat_nova',
      iconColor: '#0F172A',
    },
    // Capacitor 9 core plugin: 'native' pads the window by the system bars, so env(safe-area-inset-*) stays 0 and nothing draws under them.
    SystemBars: {
      insetsHandling: 'native',
      style: 'LIGHT',
    },
    // The launch splash is hidden from JS as soon as React has rendered; the duration is only the safety net.
    SplashScreen: {
      launchShowDuration: 2500,
      launchAutoHide: true,
      launchFadeOutDuration: 200,
      backgroundColor: '#FFFFFF',
      showSpinner: false,
    },
  },
  android: {
    allowMixedContent: false,
  },
};

export default config;
