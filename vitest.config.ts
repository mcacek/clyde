import { realpathSync } from 'node:fs';
import { defineConfig } from 'vitest/config';

export default defineConfig({
    test: {
        environment: 'node',
        env: {
            // The UI draws plain borders in a dumb terminal, as on CI.
            TERM: 'xterm-256color',
            // On macOS, the default is a symlink to a path too long for the test screens.
            TMPDIR: realpathSync('/tmp'),
        },
        include: ['src/**/*.test.ts', 'src/**/*.test.tsx', 'plugins/**/*.test.ts'],
    },
});
