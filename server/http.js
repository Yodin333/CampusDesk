'use strict';

const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { HttpError } = require('./util');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Content-Security-Policy': [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    "connect-src 'self'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "object-src 'none'",
  ].join('; '),
};

function baseHeaders(extra = {}) {
  return { ...SECURITY_HEADERS, ...extra };
}

function sendJson(res, status, data) {
  if (status === 204) {
    res.writeHead(204, baseHeaders({ 'Cache-Control': 'no-store' }));
    return res.end();
  }
  const body = JSON.stringify(data);
  res.writeHead(
    status,
    baseHeaders({
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': Buffer.byteLength(body),
      'Cache-Control': 'no-store',
    })
  );
  res.end(body);
}

function sendError(res, err) {
  if (err instanceof HttpError) {
    return sendJson(res, err.status, {
      error: err.message,
      ...(err.fields ? { fields: err.fields } : {}),
    });
  }
  console.error('[api]', err);
  return sendJson(res, 500, { error: 'Something went wrong on the server. Please try again.' });
}

// Restores can legitimately be several megabytes (notes are stored as text).
const MAX_BODY = 25 * 1024 * 1024;

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const type = String(req.headers['content-type'] || '');
    if (type && !/^application\/json\b/i.test(type)) {
      return reject(new HttpError(415, 'Send JSON with Content-Type: application/json'));
    }
    let raw = '';
    let size = 0;
    let done = false;
    req.on('data', (chunk) => {
      if (done) return;
      size += chunk.length;
      if (size > MAX_BODY) {
        done = true;
        reject(new HttpError(413, 'Request body is too large'));
        req.destroy();
        return;
      }
      raw += chunk;
    });
    req.on('end', () => {
      if (done) return;
      if (!raw.trim()) return resolve({});
      try {
        const parsed = JSON.parse(raw);
        if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
          throw new Error('not an object');
        }
        resolve(parsed);
      } catch {
        reject(new HttpError(400, 'Body must be a valid JSON object'));
      }
    });
    req.on('error', reject);
  });
}

function createStaticServer(publicDir) {
  const cache = new Map();

  function load(filePath) {
    const stat = fs.statSync(filePath);
    const key = `${filePath}:${stat.mtimeMs}:${stat.size}`;
    const cached = cache.get(key);
    if (cached) return cached;
    const raw = fs.readFileSync(filePath);
    const etag = `"${stat.size.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}"`;
    const payload = { raw, etag, mtime: stat.mtimeMs };
    if (cache.size > 200) cache.clear();
    cache.set(key, payload);
    return payload;
  }

  function serve(req, res, pathname) {
    let decoded;
    try {
      decoded = decodeURIComponent(pathname);
    } catch {
      return sendJson(res, 400, { error: 'Invalid URL' });
    }
    if (decoded.includes('\0')) return sendJson(res, 400, { error: 'Invalid URL' });

    const relative = decoded === '/' ? 'index.html' : decoded.replace(/^\/+/, '');
    let filePath = path.normalize(path.join(publicDir, relative));

    // Never serve anything outside /public.
    if (filePath !== publicDir && !filePath.startsWith(publicDir + path.sep)) {
      return sendJson(res, 403, { error: 'Forbidden' });
    }

    if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      // Client-side routes fall back to the app shell. Missing assets stay 404.
      if (path.extname(relative)) return sendJson(res, 404, { error: 'Not found' });
      filePath = path.join(publicDir, 'index.html');
      if (!fs.existsSync(filePath)) return sendJson(res, 404, { error: 'Not found' });
    }

    let payload;
    try {
      payload = load(filePath);
    } catch {
      return sendJson(res, 404, { error: 'Not found' });
    }

    const headers = baseHeaders({
      'Content-Type': MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
      ETag: payload.etag,
      'Last-Modified': new Date(payload.mtime).toUTCString(),
    });

    const ifNoneMatch = req.headers['if-none-match'];
    if (ifNoneMatch && ifNoneMatch.split(/\s*,\s*/).includes(payload.etag)) {
      res.writeHead(304, headers);
      return res.end();
    }

    let body = payload.raw;
    const wantsGzip = /\bgzip\b/.test(String(req.headers['accept-encoding'] || ''));
    if (wantsGzip && body.length > 1400 && /text|javascript|json|svg|manifest/.test(headers['Content-Type'])) {
      headers['Content-Encoding'] = 'gzip';
      headers.Vary = 'Accept-Encoding';
      body = zlib.gzipSync(body, { level: 6 });
    }
    headers['Content-Length'] = body.length;

    res.writeHead(200, headers);
    if (req.method === 'HEAD') return res.end();
    res.end(body);
  }

  return { serve };
}

function sendDownload(res, { filename, contentType, body }) {
  res.writeHead(200, baseHeaders({
    'Content-Type': contentType || 'application/octet-stream',
    'Content-Disposition': `attachment; filename="${String(filename).replace(/["\r\n]/g, '_')}"`,
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  }));
  res.end(body);
}

module.exports = {
  baseHeaders,
  sendJson,
  sendError,
  readJsonBody,
  createStaticServer,
  sendDownload,
  SECURITY_HEADERS,
};
