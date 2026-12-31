// JSON -> YAML: for the first conversion, and whenever someone changed a JSON file by hand.

import { outputPath, readOutput } from "./build";
import { translatedCodes } from "./config";
import { fingerprint, loadSource, loadTranslations, saveSource, saveTranslations } from "./format";
import type { SourceEntry, TranslationConfig, TranslationEntry } from "./types";

export interface ImportResult {
    code: string;
    added: number;
    changed: number;
    removed: number;
    /** Keys of a translation file that have no English entry and were therefore left out. */
    skipped: number;
    /** YAML files that were written or removed. */
    files: string[];
}

/** All texts of a JSON file as dot keys, in file order. */
function readTexts(config: TranslationConfig, code: string): Map<string, string> {
    const data = readOutput(config, code);
    const file = outputPath(config, code);
    if (!data) throw new Error(`${file}: not found, nothing to import`);

    const texts = new Map<string, string>();
    const walk = (node: object, prefix: string[]): void => {
        for (const [name, value] of Object.entries(node)) {
            const segments = [...prefix, name];
            const key = segments.join(".");
            if (name.includes(".")) throw new Error(`${file}: "${key}" has a dot inside a name`);
            if (typeof value === "string") texts.set(key, value);
            else if (typeof value === "object" && value !== null && !Array.isArray(value)) walk(value, segments);
            else throw new Error(`${file}: "${key}" must be text or a group`);
        }
    };
    walk(data, []);
    return texts;
}

export function importSource(config: TranslationConfig): ImportResult {
    const current = loadSource(config);
    const next = new Map<string, SourceEntry>();
    let added = 0;
    let changed = 0;
    for (const [key, text] of readTexts(config, config.source)) {
        const entry = current.get(key);
        if (!entry) added++;
        else if (entry.text !== text) changed++;
        next.set(key, { ...entry, text });
    }
    const removed = [...current.keys()].filter(key => !next.has(key)).length;
    return { code: config.source, added, changed, removed, skipped: 0, files: saveSource(config, next) };
}

export function importTranslations(config: TranslationConfig, code: string): ImportResult {
    if (config.languages[code]?.variantOf)
        throw new Error(`${code} is built from English and languages/${code}/_spelling.yml, there is nothing to import`);
    const source = loadSource(config);
    const current = loadTranslations(config, code);
    // Entries that the JSON does not mention stay: they may simply not be built yet.
    const next = new Map<string, TranslationEntry>([...current].filter(([key]) => source.has(key)));
    const result = { code, added: 0, changed: 0, removed: current.size - next.size, skipped: 0 };

    for (const [key, value] of readTexts(config, code)) {
        const english = source.get(key);
        if (!english) {
            result.skipped++;
            continue;
        }
        const entry = current.get(key);
        // An unchanged value keeps its fingerprint and state, so it can still show up as outdated.
        if (entry?.value === value) continue;
        // `build` fills a missing translation with the English text, so this is no translation.
        if (!entry && value === english.text) continue;
        if (entry) result.changed++;
        else result.added++;
        next.set(key, { value, source: fingerprint(english.text), state: "imported" });
    }
    return { ...result, files: saveTranslations(config, code, next) };
}

/** Imports one language, or all of them with the source language first. */
export function importLanguages(config: TranslationConfig, code?: string): ImportResult[] {
    const codes = code ? [code] : [config.source, ...translatedCodes(config)];
    return codes.map(c => (c === config.source ? importSource(config) : importTranslations(config, c)));
}
