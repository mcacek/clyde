# clyde

A terminal dashboard for a project's local services and scripts. Start, stop and
watch them, read their logs, and edit their settings.

## Install

Requires [bun](https://bun.sh) and [pnpm](https://pnpm.io). From this folder:

```
pnpm install
pnpm build
pnpm add -g .
```

Then run `clyde` in any project folder. It offers to create a `clyde.json` if
there isn't one. Once you have opened a project, running `clyde` in a folder without
one lists the projects you know. Press `o` in a dashboard to get to that list. The command runs the build in this folder, so keep the folder in
place and run `pnpm install` and `pnpm build` after pulling or changing the source.

To uninstall, run `pnpm remove -g clyde`.

## Creating a config

```
clyde init [folder]            # an empty clyde.json
clyde init [folder] --detect   # with the services and scripts it finds
```

Detection is up to [plugins](#plugins). For Node, it adds each package.json script by name,
run with the package manager the project uses:

- `dev`, `develop`, `watch`, `worker` and `storybook` become services, also in names
  like `dev:api` or `api:dev`. So do `start`, `serve` and `preview` if there is no dev
  script. Everything else becomes a script, including `build:*` and `test:*`.
- A service gets a `port` only if its command spells one out, as in `--port 3000`. The
  dashboard finds the others once they run.
- Install hooks and `pre`/`post` scripts are left out.

It goes by names, so check the result. An existing `clyde.json` is never changed.

## Config

```json
{
    "name": "Shop",
    "services": {
        "api": { "command": "pnpm dev", "cwd": "./api", "port": 3000, "env": { "LOG": "debug" } }
    },
    "scripts": {
        "seed": { "command": "pnpm db:seed", "cwd": "./api" }
    }
}
```

Only `command` is required. `name` defaults to the folder's name. `cwd` is relative to the config file. A service with a
`port` counts as running once that port accepts connections.

`port` is optional. While a service runs, the dashboard shows the port it really listens
on, and all of them for the selected service if there are several. That does not work
for servers in a container, so set `port` for those.

### Editor support

Configs created by clyde start with a `$schema` line, which gives editors such as
VS Code completion, descriptions and validation. Add it to an existing file to get the same:

```json
"$schema": "https://raw.githubusercontent.com/mcacek/clyde/main/clyde.schema.json"
```

Editors also flag unknown keys, which are often typos. Clyde itself ignores those.

### Includes

A project can be composed from the `clyde.json` files of other folders, so each repo
can commit its own services and scripts:

```json
{
    "name": "Shop",
    "include": ["./api", "~/Code/auth", { "path": "./legacy/api", "as": "old-api" }],
    "services": {
        "tunnel": { "command": "ngrok http 3000" }
    }
}
```

- Every file has the same format, so an included folder can also be opened by itself.
- A path is a folder or a config file, relative to the including file.
- Included entries are listed as `api/dev`. The prefix is the included file's `name`,
  or `as` if given, and must be unique.
- Editing or deleting an included entry changes the file that defines it. New entries
  go in the project's own file.
- An include that cannot be loaded is reported in the dashboard and left out. After
  fixing it, press `o` and open the project again to reload.
- An included file cannot have includes of its own.
- Each project tracks its own processes. If two projects include the same service,
  neither sees the one the other started.

Services and scripts keep running when the dashboard closes, and it picks them up
again next time. Their logs are in `~/.local/state/clyde`.

## Keys

The bottom line shows the main keys for the selected entry. Press `?` for all of them. `x`
stops all running services, after asking. The counts at the top are running (`●`) and failed
(`×`) entries, for both tabs.

The terminal needs at least 60 columns and 12 rows.

## Logs

On a terminal of at least 100 columns, the log of the selected service or script is shown
next to the list. `PgUp`, `PgDn`, `Home` and `End` scroll it, and `End` follows new output
again. On a narrower one the list takes the whole width, with more columns.

Press `l` for the log on the whole screen, or `/` to open it with a search. There:

- `/` searches as you type, starting from the newest match. An uppercase letter makes it
  match case. `enter` keeps the matches marked, `esc` goes back to where you were.
- `e` marks lines that look like errors, by words such as `TypeError`, `failed` or `fatal`.
- `n` goes to an older match and `N` to a newer one. `End` follows new output again.

Logs keep the colors of the output. Many tools only use color in a terminal, so clyde sets
`FORCE_COLOR=1` for everything it starts, unless you have set it yourself or use `NO_COLOR`.
This also applies to commands whose output a script reads. If that causes trouble, add
`"env": { "FORCE_COLOR": "0" }` to the service or script.

## Tool integrations

Tools such as version managers often rely on a shell hook that runs when you `cd`.
Clyde starts processes without your interactive shell, so it has integrations that do
the same job for the folder each process runs in:

- **fnm**: uses the Node version from the closest `.node-version` or `.nvmrc`, or from
  `engines` in package.json if fnm is set up for that (`FNM_RESOLVE_ENGINES=true`).
  Corepack's `pnpm` and `yarn` come along with it. If the version is not installed, the
  process does not start and the dashboard says why.
- **nvm**: uses the Node version from the closest `.nvmrc`, in the same way. It is skipped
  where fnm applies, so if you have both and prefer nvm, turn fnm off in the settings.
  Loading nvm adds a fraction of a second to every start.

An integration only acts if the tool is installed and the folder uses it. A service's own
`env` always wins. All are on by default, and can be turned off in the settings.

These two come from the built-in Node plugin, see below.

## Plugins

Everything that is specific to a technology lives in a plugin. A plugin can:

- **detect** services and scripts for `clyde init --detect`
- add **integrations**, which set up the environment of each process
- name **tool processes**, such as a build tool that starts the service, so that ports they
  open for themselves are not shown

The one for Node ships with clyde, in `plugins/node`. To support something else, write a
plugin in a folder of your own, such as `~/clyde-python/index.ts`:

```ts
import { definePlugin, findUp } from 'clyde/plugin';

export default definePlugin({
    name: 'python',
    apiVersion: 1,
    integrations: [
        {
            name: 'venv',
            description: 'Use the closest .venv',
            provides: 'python',
            environment: async ({ cwd, env }) => {
                const venv = findUp(cwd, ['.venv']);
                if (!venv) return undefined; // does not apply here
                return { VIRTUAL_ENV: venv, PATH: `${venv}/bin:${env.PATH}` };
            },
        },
    ],
});
```

Then add it to your settings under the same name. The path can be a file or a folder, and
is relative to the settings file unless it starts with `/` or `~`:

```json
{
    "plugins": {
        "python": { "path": "~/clyde-python" }
    }
}
```

**A plugin runs with your full permissions, so only add those you trust.** That is why
only your own settings can add plugins, and a project's `clyde.json` cannot. A plugin that
is turned off is not loaded.

- There is no build step. TypeScript and imports of other files work, and clyde provides
  `clyde/plugin` itself. What it offers is in `src/plugin.ts`.
- For types in your editor, point to that file in the plugin's `tsconfig.json`:
  `"paths": { "clyde/plugin": ["/path/to/clyde/src/plugin.ts"] }`. It also needs `@types/bun`.
- Restart clyde after changing a plugin's code.
- If a plugin cannot be loaded, the dashboard says why and works without it.

## Settings

Press `,` in the dashboard or the project list to change your settings. They apply to all
your projects and are saved in `~/.config/clyde/settings.json` (or under
`$XDG_CONFIG_HOME`), which you can also edit by hand:

```json
{
    "$schema": "https://raw.githubusercontent.com/mcacek/clyde/main/clyde-settings.schema.json",
    "plugins": {
        "python": { "path": "~/clyde-python", "enabled": false }
    },
    "integrations": {
        "fnm": { "enabled": false }
    }
}
```

A change applies from the next start of a service or script. If the file is broken, clyde
says so, uses the defaults and leaves the file alone.

## Development

```
pnpm dev clyde.example.json
pnpm test
pnpm lint        # oxlint, or lint:fix
pnpm format      # oxfmt, or format:check
pnpm typecheck
```

`pnpm install` sets up git hooks with [lefthook](https://lefthook.dev):

- **commit**: fixes and formats the staged files, and checks that the message follows
  [Conventional Commits](https://www.conventionalcommits.org), such as `feat: add a thing`
- **push**: checks linting, formatting and types, and runs the tests

GitHub runs the same checks on every pull request, with the tests on Linux and macOS.
