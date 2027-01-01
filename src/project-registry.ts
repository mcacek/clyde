import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

/** Remembers the config files of opened projects, most recently opened first. */
export class ProjectRegistry {
    constructor(private readonly file: string) {}

    list(): string[] {
        try {
            const json: unknown = JSON.parse(readFileSync(this.file, 'utf8'));
            return Array.isArray(json) ? json.filter((entry) => typeof entry === 'string') : [];
        } catch {
            return []; // missing or damaged: it only costs the user a shortcut
        }
    }

    add(configFile: string): void {
        this.write([configFile, ...this.list().filter((file) => file !== configFile)]);
    }

    remove(configFile: string): void {
        this.write(this.list().filter((file) => file !== configFile));
    }

    private write(files: string[]): void {
        mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 });
        const temp = `${this.file}.${process.pid}.tmp`;
        writeFileSync(temp, `${JSON.stringify(files, null, 4)}\n`, { mode: 0o600 });
        renameSync(temp, this.file);
    }
}
