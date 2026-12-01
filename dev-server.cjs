'use strict';
// Development preview accepts the port argument supplied by the preview host.
// Production keeps using server-v4.js and Render's PORT unchanged.
const args = process.argv.slice(2);
const index = args.indexOf('--port');
if (index >= 0) {
  const port = Number(args[index + 1]);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid preview port');
  process.env.PORT = String(port);
}
require('./server-v4');
