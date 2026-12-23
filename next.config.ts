import type { NextConfig } from 'next';
import { readFileSync } from 'fs';

const pkg = JSON.parse(readFileSync('./package.json', 'utf-8'));

/** Local databases, the Git history, installers and tooling must not end up in the app bundle. */
const NEVER_SHIPPED = [
    './.git/**',
    './dist-electron/**',
    './pleper_chrome_extension/**',
    './electron/**',
    './data/**',
    './tests/**',
    './.omc/**',
    './**/*.db',
    './response.json',
    './node_modules/electron/**',
    './node_modules/typescript/**',
    './node_modules/sharp/**',
    './node_modules/@img/**',
];

const projectRoot = process.cwd();

const nextConfig: NextConfig = {
    output: 'standalone',
    agentRules: false,
    // Without this, Next.js takes a parent folder with a lockfile (a home folder,
    // for example) as the root and puts server.js in the wrong place.
    outputFileTracingRoot: projectRoot,
    turbopack: { root: projectRoot },
    // The interface has no next/image; this keeps its image library (28 MB) out.
    images: { unoptimized: true },
    serverExternalPackages: ['better-sqlite3', 'playwright-core', 'exceljs'],
    // playwright-core reads files such as browsers.json at runtime with computed
    // paths that file tracing cannot see. Ship the whole package, or every scan
    // fails in the packaged app while `next dev` keeps working.
    outputFileTracingIncludes: {
        '/api/**': ['./node_modules/playwright-core/**/*'],
    },
    outputFileTracingExcludes: {
        '/**': NEVER_SHIPPED,
        'next-server': ['**/node_modules/sharp/**', '**/node_modules/@img/**'],
    },
    env: {
        NEXT_PUBLIC_APP_VERSION: pkg.version,
        NEXT_PUBLIC_IS_ELECTRON: process.env.GEORANKER_IS_ELECTRON || '',
    },
};

export default nextConfig;
