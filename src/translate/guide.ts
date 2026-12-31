// First step for a new language: style rules and one fixed translation per term, so all texts use the same words.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parse, stringify } from "yaml";

import { languageDir } from "../../index.ts";
import type { TextRules, TranslationConfig } from "../../index.ts";
import type { AskModel } from "./claudeCli.ts";
import { parseGuide } from "./glossary.ts";
import type { Term } from "./glossary.ts";

const SCHEMA = {
    type: "object",
    properties: {
        style: { type: "string" },
        terms: {
            type: "array",
            items: {
                type: "object",
                properties: {
                    term: { type: "string" },
                    use: { type: "string" },
                    avoid: { type: "array", items: { type: "string" } },
                    note: { type: "string" },
                },
                required: ["term", "use", "avoid", "note"],
                additionalProperties: false,
            },
        },
    },
    required: ["style", "terms"],
    additionalProperties: false,
} as const;

const system = ({ app, markup }: TextRules, name: string) => {
    const discord = markup === "discord";
    const readers = discord ? "Discord users" : "users of such an app";
    return `You are a native speaker of ${name} and the lead translator of ${app.name}, ${app.description}. You write the guide that all translators of the ${discord ? "bot" : "app"} follow.${app.audience ? ` Its readers: ${app.audience}.` : ""}

"style": a style guide in English, Markdown, at most 45 lines, with short examples in ${name}. Sections:
## Address - formal or informal; choose what ${discord ? "Discord's own app and gaming communities" : "well-known apps of this kind"} use in this language, and say how verbs look then
## Sentences - natural and short, active verbs, meaning before words; how to build a sentence around a variable whose gender, case or number is unknown; do not copy mistakes of the source text
## Spelling - capital letters, compounds, quotation marks, spaces before units and punctuation, script to use, mixing with English words
${discord ? "## Slash command descriptions - which verb form they start with, how options are described; at most 100 characters, no full stop at the end\n" : ""}## Labels - buttons, field names and titles as short as in the source language

"terms": one entry for each term you are given, "term" copied exactly.
- "use": the word that ${readers} really say in this language. Keep the English word when they do${discord ? "; use Discord's official wording for Discord's own features" : ""}.
- "avoid": words a careless translator would pick and that are wrong EVERYWHERE in this app, each in the inflected forms that are likely, at most 8. A program rejects every text that contains one of them, so leave out words that can be right in another sentence. Empty list if there are none. Never list a word that appears in a "use".
- "note": one short hint in English about gender, plural or usage if it helps, else an empty string.`;
};

export interface GuideAnswer {
    style: string;
    terms: ({ term: string } & Required<Term>)[];
}

/** Keeps what the program can trust: known terms, and no forbidden word that another term prescribes. */
export function cleanTerms(answer: GuideAnswer, wanted: string[]): Record<string, Term> {
    const given = new Map(answer.terms.map(entry => [entry.term, entry]));
    const missing = wanted.filter(term => !given.get(term)?.use.trim());
    if (missing.length) throw new Error(`The guide has no translation for: ${missing.join(", ")}`);

    const prescribed = wanted.map(term => given.get(term)!.use);
    const contradicts = (word: string) => {
        const { lint } = parseGuide("", stringify({ terms: { x: { use: "x", avoid: [word] } } }));
        return prescribed.some(use => lint(use).length > 0);
    };
    return Object.fromEntries(
        wanted.map(term => {
            const { use, avoid, note } = given.get(term)!;
            const kept = [...new Set(avoid.map(word => word.trim()))].filter(word => word && !contradicts(word));
            return [term, { use, ...(kept.length && { avoid: kept }), ...(note.trim() && { note: note.trim() }) }];
        })
    );
}

const GLOSSARY_HEAD = `# Fixed terms. use: always say it like this. avoid: words the check reports. note: help for translators.
# Correct this file when a word is wrong, then run \`translate <language> --fix\`.
`;

/** Writes `_style.md` and `_glossary.yml` of a language. Files that exist are kept: people may have edited them. */
export async function writeGuide(config: TranslationConfig, code: string, ask: AskModel): Promise<number> {
    const { name } = config.languages[code]!;
    const terms = parse(readFileSync(path.join(config.dir, "languages", "_terms.yml"), "utf8")) as Record<string, string>;
    const { data, cost } = await ask({ system: system(config, name), prompt: JSON.stringify(terms, null, 1), schema: SCHEMA });
    const answer = data as GuideAnswer;
    const glossary = cleanTerms(answer, Object.keys(terms));

    const folder = languageDir(config, code);
    mkdirSync(folder, { recursive: true });
    const write = (file: string, text: string) => {
        if (!existsSync(path.join(folder, file))) writeFileSync(path.join(folder, file), text);
    };
    write("_style.md", `# Style guide: ${name}\n\n${answer.style.trim().replace(/^# .*\n+/, "")}\n`);
    write("_glossary.yml", GLOSSARY_HEAD + stringify({ terms: glossary }, { lineWidth: 120, indent: 4 }));
    return cost;
}
