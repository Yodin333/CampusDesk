'use strict';

const http = require('node:http');
const path = require('node:path');
const { openDatabase } = require('./db');
const { createRouter } = require('./router');
const { sendJson, sendError, readJsonBody, createStaticServer, sendDownload } = require('./http');
const { HttpError } = require('./util');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');

function createApp({ db } = {}) {
  const database = db || openDatabase();
  const router = createRouter();

  // Route modules only receive the router and the database. They never import
  // app state, which keeps them easy to test and re-use.
  require('./routes/tasks')(router, database);
  require('./routes/notes')(router, database);
  require('./routes/finance')(router, database);
  require('./routes/search')(router, database);
  require('./routes/dashboard')(router, database);
  require('./routes/system')(router, database);

  const staticServer = createStaticServer(PUBLIC_DIR);

  const server = http.createServer(async (req, res) => {
    try {
      const host = req.headers.host || 'localhost';
      const url = new URL(req.url, `http://${host}`);

      if (url.pathname.startsWith('/api/') || url.pathname === '/api') {
        if (req.method === 'OPTIONS') {
          res.writeHead(204, { Allow: 'GET, POST, PUT, PATCH, DELETE' });
          return res.end();
        }
        const route = router.match(req.method, url.pathname);
        if (!route) {
          const wrongMethod = router.routes.some(
            (r) => r.pattern === url.pathname && r.method !== req.method
          );
          if (wrongMethod) throw new HttpError(405, 'Method not allowed');
          throw new HttpError(404, 'API route not found');
        }
        const body = ['POST', 'PUT', 'PATCH'].includes(req.method) ? await readJsonBody(req) : {};
        const result = await route.handler({
          req,
          res,
          body,
          params: route.params,
          query: url.searchParams,
        });

        if (result && typeof result === 'object' && result.download) {
          return sendDownload(res, result.download);
        }
        if (
          result &&
          typeof result === 'object' &&
          Number.isInteger(result.status) &&
          (result.status === 204 || Object.prototype.hasOwnProperty.call(result, 'data'))
        ) {
          return sendJson(res, result.status, result.data);
        }
        if (res.headersSent) return;
        return sendJson(res, 200, result === undefined ? null : result);
      }

      if (req.method !== 'GET' && req.method !== 'HEAD') {
        throw new HttpError(405, 'Method not allowed');
      }
      return staticServer.serve(req, res, url.pathname);
    } catch (err) {
      return sendError(res, err);
    }
  });

  server.on('clientError', (err, socket) => {
    if (socket.writable) {
      socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
    }
  });

  return {
    server,
    db: database,
    listen(port, host, callback) {
      server.listen(port, host, callback);
    },
    close() {
      return new Promise((resolve) => {
        server.close(() => {
          try {
            database.close();
          } catch {
            /* already closed */
          }
          resolve();
        });
      });
    },
  };
}

module.exports = { createApp, PUBLIC_DIR };
