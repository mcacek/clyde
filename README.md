# curated-tui

A terminal dashboard for a project's local services and scripts. Start, stop and
watch them, read their logs, and edit their settings.

## Install

Requires [bun](https://bun.sh) and [pnpm](https://pnpm.io). From this folder:

```
pnpm install
pnpm build
pnpm add -g .
```

Then run `curated` in any project folder. It offers to create a `curated.json` if
there isn't one. Once you have opened a project, running `curated` in a folder without
one lists the projects you know. Press `o` in a dashboard to get to that list. The command runs the build in this folder, so keep the folder in
place and run `pnpm install` and `pnpm build` after pulling or changing the source.

To uninstall, run `pnpm remove -g curated-tui`.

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

Only `command` is required. `cwd` is relative to the config file. A service with a
`port` counts as running once that port accepts connections.

Services and scripts keep running when the dashboard closes, and it picks them up
again next time. Their logs are in `~/.local/state/curated-tui`.

## Development

```
pnpm dev curated.example.json
pnpm test
```
