/**
 * Loaded into the server process before server.js. The channel to the main
 * process closes when that ends for any reason, including a crash. Exiting then
 * keeps the server from running on unnoticed; Playwright closes its browsers
 * when the process exits.
 */
if (process.channel) {
  process.on('disconnect', () => process.exit(0));
  process.channel.unref();
}
