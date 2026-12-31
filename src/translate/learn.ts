// The model reads the source texts once and decides which of them belong together and which words need one fixed
// translation. People can correct both files: languages/_groups.yml and languages/_terms.yml.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parse, stringify } from "yaml";

import { keyToFile, loadSource } from "../../index.ts";
import type { TranslationConfig } from "../../index.ts";
import type { AskModel } from "./claudeCli.ts";

export type Groups = Record<string, { context: string; files: string[] }>;

const SAMPLES_PER_FILE = 8;
const SAMPLE_LENGTH = 90;
/** Large projects show fewer samples per file instead of a longer prompt. */
const MAX_SAMPLES = 1_500;

const SCHEMA = {
    type: "object",
    properties: {
        groups: {
            type: "array",
            items: {
                type: "object",
                properties: {
                    name: { type: "string" },
                    context: { type: "string" },
                    files: { type: "array", items: { type: "string" } },
                },
                required: ["name", "context", "files"],
                additionalProperties: false,
            },
        },
        terms: {
            type: "array",
            items: {
                type: "object",
                properties: { term: { type: "string" }, meaning: { type: "string" } },
                required: ["term", "meaning"],
                additionalProperties: false,
            },
        },
    },
    required: ["groups", "terms"],
    additionalProperties: false,
} as const;

const system = ({ app }: TranslationConfig) => `You prepare the translation of ${app.name}, ${app.description}. You get the source texts as a JSON object: file -> sample texts. Files follow the structure of the keys, which is not always the structure of the app.

"groups": put files together that a user sees in the same place or in one flow, so a translator reads them together and uses the same words. Every file belongs to exactly one group; copy file names exactly. Prefer groups of about 10 to 60 texts. "name": one to three lowercase words with hyphens. "context": one sentence for the translator: where the texts appear, who reads them and when.

"terms": 5 to 60 words of the app that must be translated the same way everywhere: its features, objects, roles and actions, above all words with more than one possible translation. "term" in lowercase as used in the texts, "meaning": what it means in this app, in a few words. Leave out ordinary words and product names.`;

const file = (config: TranslationConfig, name: string) => path.join(config.dir, "languages", name);

export const hasTerms = (config: TranslationConfig): boolean => existsSync(file(config, "_terms.yml"));

export function readGroups(config: TranslationConfig): Groups {
    const place = file(config, "_groups.yml");
    const data = existsSync(place) ? (parse(readFileSync(place, "utf8")) as Record<string, Partial<Groups[string]>> | null) : null;
    return Object.fromEntries(
        Object.entries(data ?? {}).map(([name, group]) => [name, { context: group?.context ?? "", files: group?.files ?? [] }])
    );
}

/** Name of the group of a YAML file, given as `checkout/form.yml`. */
export const groupOf = (groups: Groups, yamlFile: string): string | undefined =>
    Object.keys(groups).find(name => groups[name]!.files.includes(yamlFile.replace(/\.yml$/, "")));

interface Answer {
    groups: { name: string; context: string; files: string[] }[];
    terms: { term: string; meaning: string }[];
}

/** Keeps what the program can trust: files that exist, each of them once. */
export function cleanGroups(answer: Answer["groups"], known: string[]): Groups {
    const left = new Set(known);
    const groups: Groups = {};
    for (const { name, context, files } of answer) {
        const own = files.filter(item => left.delete(item));
        if (!own.length) continue;
        const previous = groups[name];
        groups[name] = { context: previous?.context ?? context.trim(), files: [...(previous?.files ?? []), ...own] };
    }
    return groups;
}

const GROUPS_HEAD = `# Texts that belong together. They are translated in one call, and "context" is told to the translator.
# Correct this file whenever something is in the wrong place. \`learn --force\` writes it anew.
`;
const TERMS_HEAD = `# Words that must be translated the same way everywhere, and what they mean in this app.
# Every new language gets one fixed translation per word (languages/<code>/_glossary.yml).
`;

export interface Learned {
    groups: number;
    terms: number;
    cost: number;
}

/** Files that exist are kept unless `force` is set: people may have edited them. */
export async function learn(config: TranslationConfig, ask: AskModel, force = false): Promise<Learned> {
    const samples: Record<string, string[]> = {};
    for (const [key, { text }] of loadSource(config)) (samples[keyToFile(key).file.replace(/\.yml$/, "")] ??= []).push(text);
    const files = Object.keys(samples);
    if (!files.length) throw new Error("There are no source texts yet");

    const perFile = Math.max(1, Math.min(SAMPLES_PER_FILE, Math.floor(MAX_SAMPLES / files.length)));
    const short = Object.fromEntries(
        Object.entries(samples).map(([name, texts]) => [name, texts.slice(0, perFile).map(text => text.slice(0, SAMPLE_LENGTH))])
    );
    const { data, cost } = await ask({ system: system(config), prompt: JSON.stringify(short, null, 1), schema: SCHEMA });
    const answer = data as Answer;
    const groups = cleanGroups(answer.groups, files);
    const terms = Object.fromEntries(answer.terms.filter(({ term }) => term.trim()).map(({ term, meaning }) => [term.trim(), meaning.trim()]));

    const write = (name: string, head: string, content: object) => {
        if (!force && existsSync(file(config, name))) return;
        mkdirSync(path.join(config.dir, "languages"), { recursive: true });
        writeFileSync(file(config, name), head + stringify(content, { lineWidth: 120 }));
    };
    write("_groups.yml", GROUPS_HEAD, groups);
    write("_terms.yml", TERMS_HEAD, terms);
    return { groups: Object.keys(groups).length, terms: Object.keys(terms).length, cost };
}
