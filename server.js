'use strict';

/**
 * CampusDesk server entry point.
 *
 * Environment:
 *   PORT            HTTP port (default 3000)
 *   HOST            Interface to bind (default 127.0.0.1, local only)
 *   CAMPUSDESK_DB   Optional path to a different SQLite database file
 *
 * Run: node server.js   (or npm start)
 */

const { createApp } = require('./server/app');

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '127.0.0.1';

if (!['127.0.0.1', 'localhost', '::1'].includes(HOST)) {
  console.warn(
    '[security] HOST is not localhost. CampusDesk has no login; make sure only people you trust can reach it.'
  );
}

const app = createApp();

app.listen(PORT, HOST, () => {
  const shown = HOST === '0.0.0.0' || HOST === '::' ? 'localhost' : HOST;
  console.log(`CampusDesk is running at http://${shown}:${PORT}`);
  console.log('Press Ctrl+C to stop.');
});

let closing = false;
async function shutdown(signal) {
  if (closing) return;
  closing = true;
  console.log(`\n${signal} received, saving data and shutting down...`);
  try {
    await app.close();
  } catch (err) {
    console.error(err);
  }
  process.exit(0);
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
