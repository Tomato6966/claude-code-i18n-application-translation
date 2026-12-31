// Takes suggestions that a person has accepted (exported by the dashboard) into the YAML files.

import fs from "node:fs";
import { checkText } from "./syntax";
import { translatedCodes } from "./config";
import { fingerprint, loadSource, loadTranslations, saveTranslations } from "./format";
import type { TranslationConfig } from "./types";

export interface Suggestion {
    language: string;
    key: string;
    value: string;
    /** Fingerprint of the English text the person saw. */
    source: string;
}

export interface ApplyResult {
    applied: number;
    skipped: { language: string; key: string; reason: string }[];
}

export function readSuggestions(file: string): Suggestion[] {
    const data = JSON.parse(fs.readFileSync(file, "utf8")) as { version?: unknown; changes?: unknown };
    if (data.version !== 1 || !Array.isArray(data.changes)) throw new Error(`${file}: expected { version: 1, changes: [...] }`);
    return data.changes.map((change: Partial<Record<keyof Suggestion, unknown>>, index) => {
        const { language, key, value, source } = change ?? {};
        if (typeof language !== "string" || typeof key !== "string" || typeof value !== "string" || typeof source !== "string")
            throw new Error(`${file}: change ${index + 1} needs language, key, value and source as text`);
        return { language, key, value, source };
    });
}

export function applySuggestions(config: TranslationConfig, suggestions: Suggestion[]): ApplyResult {
    const english = loadSource(config);
    const known = translatedCodes(config);
    const result: ApplyResult = { applied: 0, skipped: [] };

    for (const language of new Set(suggestions.map(suggestion => suggestion.language))) {
        const own = suggestions.filter(suggestion => suggestion.language === language);
        const skip = (key: string, reason: string) => result.skipped.push({ language, key, reason });
        if (!known.includes(language)) {
            for (const { key } of own) skip(key, "unknown language");
            continue;
        }
        const translations = loadTranslations(config, language);
        for (const { key, value, source } of own) {
            const entry = english.get(key);
            if (!entry) skip(key, "the text no longer exists");
            else if (fingerprint(entry.text) !== source) skip(key, "the English text has changed since");
            else {
                const errors = checkText(config, key, entry, value, language).filter(issue => issue.level === "error");
                if (errors.length) skip(key, errors.map(issue => issue.message).join("; "));
                else {
                    translations.set(key, { value, source, state: "reviewed" });
                    result.applied++;
                }
            }
        }
        saveTranslations(config, language, translations);
    }
    return result;
}
