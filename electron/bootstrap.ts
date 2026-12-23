/**
 * Must be the first import of main.ts: other modules read the user-data path
 * while they load, so it has to be final before that.
 *
 * GBP_USER_DATA_DIR  keep all data in another folder (testing, portable use)
 * GBP_SMOKE_TEST=1   or --smoke-test: start, check the app, exit (smoke-test.ts)
 */
import { app } from 'electron';
import fs from 'fs';
import os from 'os';
import path from 'path';

export const isSmokeTest = process.env.GBP_SMOKE_TEST === '1' || process.argv.includes('--smoke-test');

const override = process.env.GBP_USER_DATA_DIR
  || (isSmokeTest ? fs.mkdtempSync(path.join(os.tmpdir(), 'gbp-smoke-')) : '');

/** The app does not run on the user's own data folder. */
export const usesSeparateData = Boolean(override);

if (override) {
  const dir = path.resolve(override);
  fs.mkdirSync(dir, { recursive: true });
  app.setPath('userData', dir);
  app.setPath('sessionData', dir);
}
