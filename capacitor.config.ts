interface CapacitorConfigShape {
  appId: string;
  appName: string;
  webDir: string;
  bundledWebRuntime?: boolean;
  backgroundColor?: string;
  server?: {
    androidScheme?: 'http' | 'https';
    hostname?: string;
    cleartext?: boolean;
    allowNavigation?: string[];
  };
  android?: {
    allowMixedContent?: boolean;
    captureInput?: boolean;
    webContentsDebuggingEnabled?: boolean;
    backgroundColor?: string;
  };
  plugins?: Record<string, Record<string, unknown>>;
}

const config: CapacitorConfigShape = {
  appId: 'xyz.wzdong.skychainparkour',
  appName: 'Sky Chain Parkour',
  webDir: 'dist',
  backgroundColor: '#12151e',
  server: {
    androidScheme: 'https',
    hostname: 'app.skychain.local',
    cleartext: false,
    allowNavigation: ['play.wzdong.xyz', 'ws.wzdong.xyz'],
  },
  android: {
    allowMixedContent: false,
    captureInput: true,
    webContentsDebuggingEnabled: false,
    backgroundColor: '#12151e',
  },
  plugins: {
    SplashScreen: {
      launchShowDuration: 900,
      launchAutoHide: true,
      backgroundColor: '#12151e',
      showSpinner: false,
      splashFullScreen: true,
      splashImmersive: true,
    },
  },
};

export default config;
