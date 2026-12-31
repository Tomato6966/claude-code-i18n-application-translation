import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { parse } from "yaml";

import type { TranslationConfig } from "../../index.ts";
import { NOT_PROSE } from "../prose.ts";

export interface Term {
    use: string;
    avoid?: string[];
    note?: string;
}

export interface GlossaryFile {
    terms?: Record<string, Term>;
    patterns?: { match: string; hint: string }[];
}

export interface LanguageGuide {
    /** Style rules as written by people, passed to the model unchanged. */
    style: string;
    /** One line per fixed term. */
    terms: string;
    /** Names the words and phrases that are never right in this language. */
    lint(value: string): string[];
}

// These scripts put no spaces between words, so a word has no visible borders.
const NO_WORD_BORDERS = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u;

const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** \b knows only ASCII letters, so umlauts and the vowel signs (\p{M}) of Indic scripts need their own word borders. */
const wordRegex = (word: string) =>
    NO_WORD_BORDERS.test(word)
        ? new RegExp(escapeRegex(word), "u")
        : new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])${escapeRegex(word)}(?![\\p{L}\\p{M}\\p{N}])`, "iu");

const readOptional = (file: string) => (existsSync(file) ? readFileSync(file, "utf8") : "");

export function parseGuide(style: string, glossaryYaml: string): LanguageGuide {
    const glossary = (parse(glossaryYaml) ?? {}) as GlossaryFile;
    const terms = Object.entries(glossary.terms ?? {});

    const rules = terms.flatMap(([term, { use, avoid = [] }]) =>
        avoid.map(word => ({
            regex: wordRegex(word),
            message: `do not use "${word}"; "${term}" is "${use}"`,
        }))
    );
    for (const { match, hint } of glossary.patterns ?? []) rules.push({ regex: new RegExp(match, "u"), message: hint });

    return {
        style: style.trim(),
        terms: terms
            .map(([term, { use, avoid, note }]) =>
                [`- ${term} = ${use}`, avoid?.length ? `never: ${avoid.join(", ")}` : "", note ?? ""]
                    .filter(Boolean)
                    .join(" | ")
            )
            .join("\n"),
        lint(value) {
            const prose = value.replace(NOT_PROSE, " ");
            return rules.filter(rule => rule.regex.test(prose)).map(rule => rule.message);
        },
    };
}

/** True when a language has its own style rules or fixed terms. */
export const hasGuide = (config: TranslationConfig, code: string): boolean =>
    ["_style.md", "_glossary.yml"].every(name => existsSync(path.join(config.dir, "languages", code, name)));

export function loadGuide(config: TranslationConfig, code: string): LanguageGuide {
    const folder = path.join(config.dir, "languages", code);
    return parseGuide(readOptional(path.join(folder, "_style.md")), readOptional(path.join(folder, "_glossary.yml")));
}
