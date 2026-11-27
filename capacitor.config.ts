import type { CapacitorConfig } from '@capacitor/cli'

const config: CapacitorConfig = {
  appId: 'dev.saias_omni.app',
  appName: 'OMNI',
  webDir: 'dist',
  server: { hostname: 'omni.localhost', androidScheme: 'https' },
  android: { backgroundColor: '#01060c' },
}

export default config
