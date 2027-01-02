import { definePlugin } from 'clyde/plugin';
import { fnm } from './fnm';
import { nvm } from './nvm';
import { detectPackageJson } from './package-json';

/** Node.js projects: services and scripts from package.json, and Node versions from fnm or nvm. */
export default definePlugin({
    name: 'node',
    apiVersion: 1,
    detect: ({ dir }) => detectPackageJson(dir),
    integrations: [fnm, nvm],
});
