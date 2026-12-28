import { createServer } from './app.js';
import { deploymentMetadata } from './deployment-metadata.js';

const config = {
  baseUrl: process.env.WALLTAKER_BASE_URL || 'http://localhost:3000',
  backendUrl: process.env.BROWSER_BACKEND_URL || 'http://wallpaper_api:3002',
  accountsUrl: process.env.ACCOUNTS_BACKEND_URL || 'http://accounts:3003',
  secretKeyBase: process.env.SECRET_KEY_BASE,
  trustProxyHops: Number(process.env.NODE_WEB_TRUST_PROXY_HOPS || 0),
  allowedHosts: (process.env.WALLTAKER_HOST || '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean),
  liveReload: process.env.WALLTAKER_LIVE_RELOAD === 'true',
  assetsDirectory: process.env.NODE_WEB_ASSET_DIR,
  angularDiscovery: process.env.WALLTAKER_ANGULAR_DISCOVERY !== 'false',
  angularLinks: process.env.WALLTAKER_ANGULAR_LINKS !== 'false',
  angularWallpaper: process.env.WALLTAKER_ANGULAR_WALLPAPER !== 'false',
  angularDashboard: process.env.WALLTAKER_ANGULAR_DASHBOARD !== 'false',
  angularProfiles: process.env.WALLTAKER_ANGULAR_PROFILES !== 'false',
  angularShell: process.env.WALLTAKER_ANGULAR_SHELL !== 'false',
  publicEnv: deploymentMetadata(),
};

const required = ['SECRET_KEY_BASE'];
for (const key of required) {
  if (!process.env[key]) {
    throw new Error(`Missing required environment variable: ${key}`);
  }
}

const server = createServer(config);
server.listen(Number(process.env.PORT || 3004), '0.0.0.0', () =>
  console.log('Node web service listening on port ' + server.address().port),
);
let stopping = false;
for (const signal of ['SIGTERM', 'SIGINT'])
  process.on(signal, () => {
    if (stopping) return;
    stopping = true;
    server.close(() => process.exit(0));
    setTimeout(() => {
      server.closeAllConnections();
      process.exit(1);
    }, 10000).unref();
  });
