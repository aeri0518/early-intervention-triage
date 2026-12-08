import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST_DIR = path.join(__dirname, 'dist');
const PORT = Number(process.env.PORT || 8080);

const METADATA_BASE = 'http://metadata.google.internal/computeMetadata/v1';
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

let cachedToken = null; // { token: string, expiresAt: number }
let cachedProjectId = process.env.GOOGLE_CLOUD_PROJECT || process.env.GCP_PROJECT || '';
let cachedSession = null; // { session: string, expiresAt: number }

async function getMetadata(subpath) {
  const res = await fetch(`${METADATA_BASE}/${subpath}`, {
    headers: { 'Metadata-Flavor': 'Google' },
    signal: AbortSignal.timeout(1500),
  });
  if (!res.ok) throw new Error(`Metadata HTTP ${res.status}`);
  return res;
}

async function getProjectId() {
  if (cachedProjectId) return cachedProjectId;
  const res = await getMetadata('project/project-id');
  cachedProjectId = (await res.text()).trim();
  return cachedProjectId;
}

async function getAccessToken() {
  if (process.env.GOOGLE_OAUTH_ACCESS_TOKEN) return process.env.GOOGLE_OAUTH_ACCESS_TOKEN.trim();
  const now = Date.now();
  if (cachedToken && cachedToken.expiresAt - 60_000 > now) return cachedToken.token;
  const res = await getMetadata('instance/service-accounts/default/token');
  const data = await res.json();
  if (!data.access_token) throw new Error('No access_token in metadata response');
  cachedToken = {
    token: data.access_token,
    expiresAt: now + (Number(data.expires_in || 300) * 1000),
  };
  return cachedToken.token;
}

async function getAuthHeadersAndQuery() {
  const apiKey = (process.env.GOOGLE_MAPS_API_KEY || '').trim();
  if (apiKey) {
    return { querySuffix: `&key=${encodeURIComponent(apiKey)}`, createQuery: `?key=${encodeURIComponent(apiKey)}`, headers: {} };
  }
  const [token, projectId] = await Promise.all([getAccessToken(), getProjectId()]);
  if (!projectId) throw new Error('Missing GCP project id for X-Goog-User-Project');
  return {
    querySuffix: '',
    createQuery: '',
    headers: {
      Authorization: `Bearer ${token}`,
      'X-Goog-User-Project': projectId,
    },
  };
}

async function getMapTilesSession(forceRefresh = false) {
  const now = Date.now();
  if (!forceRefresh && cachedSession && cachedSession.expiresAt - 300_000 > now) {
    return { session: cachedSession.session, ...(await getAuthHeadersAndQuery()) };
  }
  const auth = await getAuthHeadersAndQuery();
  const res = await fetch(`https://tile.googleapis.com/v1/createSession${auth.createQuery}`, {
    method: 'POST',
    headers: { ...auth.headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ mapType: 'roadmap', language: 'en-US', region: 'US' }),
    signal: AbortSignal.timeout(4000),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`createSession HTTP ${res.status}: ${body.slice(0, 160)}`);
  }
  const data = await res.json();
  if (!data.session) throw new Error('No session returned from Map Tiles API');
  const expiryMs = Number(data.expiry) ? Number(data.expiry) * 1000 : now + 3600_000;
  cachedSession = { session: data.session, expiresAt: expiryMs };
  return { session: data.session, ...auth };
}

async function fetchGoogleTile(z, x, y, retried = false) {
  const { session, headers, querySuffix } = await getMapTilesSession(retried);
  const url = `https://tile.googleapis.com/v1/2dtiles/${z}/${x}/${y}?session=${encodeURIComponent(session)}${querySuffix}`;
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(5000) });
  if ((res.status === 400 || res.status === 401 || res.status === 403) && !retried) {
    cachedToken = null;
    cachedSession = null;
    return fetchGoogleTile(z, x, y, true);
  }
  return res;
}

async function serveStatic(reqPath, res) {
  const clean = decodeURIComponent(reqPath.split('?')[0]);
  let filePath = path.normalize(path.join(DIST_DIR, clean === '/' ? 'index.html' : clean));
  if (!filePath.startsWith(DIST_DIR)) {
    res.writeHead(403).end('Forbidden');
    return;
  }
  try {
    const stat = await fs.stat(filePath);
    if (stat.isDirectory()) filePath = path.join(filePath, 'index.html');
  } catch {
    filePath = path.join(DIST_DIR, 'index.html');
  }
  try {
    const body = await fs.readFile(filePath);
    const ext = path.extname(filePath).toLowerCase();
    const headers = { 'Content-Type': MIME[ext] || 'application/octet-stream' };
    if (clean.startsWith('/assets/')) headers['Cache-Control'] = 'public, max-age=604800, immutable';
    else if (clean === '/ui_data_bundle.json') headers['Cache-Control'] = 'public, max-age=300';
    res.writeHead(200, headers).end(body);
  } catch {
    res.writeHead(404).end('Not found');
  }
}

const server = http.createServer(async (req, res) => {
  const urlPath = (req.url || '/').split('?')[0];

  if (urlPath === '/api/maptiles/status') {
    try {
      await getMapTilesSession();
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ ok: true, provider: 'google_map_tiles' }));
    } catch (err) {
      res.writeHead(503, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ ok: false, reason: err instanceof Error ? err.message : 'unavailable' }));
    }
    return;
  }

  const tileMatch = /^\/api\/maptiles\/(\d+)\/(\d+)\/(\d+)$/.exec(urlPath);
  if (tileMatch) {
    const z = Number(tileMatch[1]);
    const x = Number(tileMatch[2]);
    const y = Number(tileMatch[3]);
    if (z < 0 || z > 22) {
      res.writeHead(400).end('Invalid zoom');
      return;
    }
    try {
      const tileRes = await fetchGoogleTile(z, x, y);
      if (!tileRes.ok) {
        res.writeHead(tileRes.status).end('Tile fetch failed');
        return;
      }
      const buf = Buffer.from(await tileRes.arrayBuffer());
      res.writeHead(200, {
        'Content-Type': tileRes.headers.get('content-type') || 'image/png',
        'Cache-Control': 'public, max-age=86400',
      });
      res.end(buf);
    } catch {
      res.writeHead(503).end('Map tiles unavailable');
    }
    return;
  }

  await serveStatic(urlPath, res);
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`First Milestones UI server listening on :${PORT}`);
});
