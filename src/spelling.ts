// British, Australian and Canadian English: the source text with other spellings, no translation to maintain.

import fs from "node:fs";
import path from "node:path";
import { parse } from "yaml";
import { languageDir } from "./format";
import { mapProse } from "./prose";
import type { TranslationConfig } from "./types";

const inCaseOf = (original: string, word: string): string => {
    if (original.length > 1 && original === original.toUpperCase()) return word.toUpperCase();
    if (original[0] !== original[0]!.toLowerCase()) return word[0]!.toUpperCase() + word.slice(1);
    return word;
};

/** Replaces whole words, keeps their capitals and leaves code, links and variables alone. */
export function speller(words: Record<string, string>): (text: string) => string {
    const known = new Map(Object.entries(words).map(([from, to]) => [from.toLowerCase(), to]));
    return text =>
        mapProse(text, prose => prose.replace(/[A-Za-z]+/g, word => inCaseOf(word, known.get(word.toLowerCase()) ?? word)));
}

export function loadSpelling(config: TranslationConfig, code: string): (text: string) => string {
    const file = path.join(languageDir(config, code), "_spelling.yml");
    const words: unknown = fs.existsSync(file) ? parse(fs.readFileSync(file, "utf8")) : {};
    if (typeof words !== "object" || words === null || !Object.values(words).every(word => typeof word === "string"))
        throw new Error(`${file}: expected a list of \`american: other spelling\``);
    return speller(words as Record<string, string>);
}
