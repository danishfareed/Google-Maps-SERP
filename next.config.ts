import type { NextConfig } from 'next';
import { readFileSync } from 'fs';

const pkg = JSON.parse(readFileSync('./package.json', 'utf-8'));

const nextConfig: NextConfig = {
    output: 'standalone',
    serverExternalPackages: ['better-sqlite3', 'playwright-core', 'exceljs'],
    // playwright-core reads files such as browsers.json at runtime with computed
    // paths that file tracing cannot see. Ship the whole package, or every scan
    // fails in the packaged app while `next dev` keeps working.
    outputFileTracingIncludes: {
        '/api/**': ['./node_modules/playwright-core/**/*'],
    },
    // Never sweep local databases, installers or tooling into the app bundle.
    outputFileTracingExcludes: {
        '/**': [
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
        ],
    },
    env: {
        NEXT_PUBLIC_APP_VERSION: pkg.version,
        NEXT_PUBLIC_IS_ELECTRON: process.env.GEORANKER_IS_ELECTRON || '',
    },
};

export default nextConfig;
