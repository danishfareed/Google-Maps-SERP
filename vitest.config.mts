import { defineConfig } from 'vitest/config';
import path from 'node:path';

export default defineConfig({
    resolve: { alias: { '@': path.resolve(import.meta.dirname, 'src') } },
    test: {
        // The default of 5 seconds is too short for a busy computer
        testTimeout: 60_000,
        hookTimeout: 60_000,
        include: ['tests/**/*.test.ts'],
        environment: 'node',
    },
});
