import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach } from "bun:test";
import { loadConfig } from "../index";
import type { TranslationConfig } from "../index";

const created: string[] = [];

afterEach(() => {
    for (const dir of created.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

/** A throw-away package folder with English and German. */
export function project(files: Record<string, string> = {}): TranslationConfig & { configPath: string } {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "translations-"));
    created.push(dir);
    const all = {
        "translations.config.yml": [
            "source: en-US",
            "output: out",
            "languages:",
            "  en-US: { file: en.json, name: English }",
            "  de: { file: de.json, name: Deutsch }",
            "",
        ].join("\n"),
        ...files,
    };
    for (const [name, content] of Object.entries(all)) write(dir, name, content);
    const configPath = path.join(dir, "translations.config.yml");
    return { ...loadConfig(configPath), configPath };
}

export function write(dir: string, name: string, content: string): void {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), content);
}

export const read = (dir: string, name: string): string => fs.readFileSync(path.join(dir, name), "utf8");

export const json = (data: unknown): string => `${JSON.stringify(data, null, 4)}\n`;
