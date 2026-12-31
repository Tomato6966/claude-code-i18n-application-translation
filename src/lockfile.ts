// A small file next to the generated JSON files. A host project can check with it, without this package,
// that nobody edited a JSON file by hand, and which texts equal the English ones on purpose.

import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { outputPath } from "./build";
import { loadSource, loadTranslations, statusOf } from "./format";
import type { TranslationConfig } from "./types";

export interface LockEntry {
    file: string;
    sha256: string;
    variantOf?: string;
    /** Keys whose translation was made or approved and reads like the English text, such as "Info". */
    sameAsSource?: string[];
}

export interface Lock {
    note: string;
    source: string;
    languages: Record<string, LockEntry>;
}

export const sha256 = (text: string): string => createHash("sha256").update(text, "utf8").digest("hex");

export function buildLock(config: TranslationConfig): Lock {
    const source = loadSource(config);
    const languages: Lock["languages"] = {};
    for (const [code, { file, variantOf }] of Object.entries(config.languages)) {
        if (file.includes("*")) throw new Error("--lock works only with one JSON file per language");
        const output = outputPath(config, code);
        if (!fs.existsSync(output)) continue;
        const entry: LockEntry = { file, sha256: sha256(fs.readFileSync(output, "utf8")) };
        if (variantOf) entry.variantOf = variantOf;
        else if (code !== config.source) {
            const translations = loadTranslations(config, code);
            entry.sameAsSource = [...source]
                .filter(([key, text]) => {
                    const translation = translations.get(key);
                    return translation?.value === text.text && ["machine", "reviewed"].includes(statusOf(text, translation));
                })
                .map(([key]) => key);
        }
        languages[code] = entry;
    }
    return { note: "Generated from the YAML files, do not edit", source: config.source, languages };
}

export function writeLock(config: TranslationConfig, file: string): void {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `${JSON.stringify(buildLock(config), null, 4)}\n`);
}
