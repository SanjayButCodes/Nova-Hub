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
  },
  android: {
    allowMixedContent: false,
  },
};

export default config;
