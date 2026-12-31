import type { Placeholders, TextRules } from "../types.ts";
import type { LanguageGuide } from "./glossary.ts";

export interface PromptItem {
    id: number;
    key: string;
    en: string;
    note?: string;
    vars?: Record<string, string>;
    max?: number;
    /** An existing translation, possibly of an older English text. */
    earlier?: string;
    translation?: string;
    problems?: string[];
}

export const ANSWER_SCHEMA = {
    type: "object",
    properties: {
        translations: {
            type: "array",
            items: {
                type: "object",
                properties: { id: { type: "integer" }, value: { type: "string" } },
                required: ["id", "value"],
                additionalProperties: false,
            },
        },
    },
    required: ["translations"],
    additionalProperties: false,
} as const;

const VARIABLE_RULES: Record<Placeholders, string> = {
    single: "Keep every {variable} exactly as written and use each one as often as the source text does. You may move it to where the sentence needs it.",
    double: "Keep every {{variable}} and $t(reference) exactly as written and use each one as often as the source text does. You may move it to where the sentence needs it.",
    icu: "The texts are ICU messages. Keep every {variable} exactly as written. In {count, plural, ...} and {x, select, ...} keep the variable, the keyword, # and the select options; translate only the words inside the inner braces. Use exactly the plural forms (zero, one, two, few, many, other) that your language needs; `other` is always required. Every form keeps the # and the variables and tags of the source text.",
    percent: "Keep every placeholder such as %s, %d, %1$s, %(name)s and %{name} exactly as written and use each one as often as the source text does. Keep unnumbered ones (%s, %d) in the same order.",
};

const DISCORD_RULES = [
    'Variables ending in "Emoji" are icons. Keep them where they are, normally at the start.',
    'Keep Discord Markdown: **bold**, *italic*, __underline__, ~~strike~~, ||spoiler||, `code`, "> " quotes, "-# " small text, "#" headings, lists. Same number of markers and same number of lines.',
    "Keep links, emoji and mentions unchanged. In [text](link) translate only the text.",
    "Inside `code`: leave commands (/play) and IDs unchanged. Translate it only when it is ordinary wording such as `{amount} minutes`.",
];

const TEXT_RULES = [
    "Keep HTML and component tags such as <b>, <br/>, <1> and <link> exactly, and as many of them. Translate the words between them.",
    "Keep Markdown marks, links, emoji and the number of lines. In [text](link) translate only the text. Leave `code` unchanged.",
];

const formatRules = ({ app, placeholders, markup }: TextRules) =>
    [
        "# Format rules (checked by a program, a violation is rejected)",
        ...[
            VARIABLE_RULES[placeholders],
            ...(markup === "discord" ? DISCORD_RULES : TEXT_RULES),
            `Words a person must type or pick exactly ('none', \`off\`, "drop") stay as they are, in code or in quotes. The program compares them.`,
            "Keep leading and trailing spaces and line breaks. The program joins such texts with others.",
            '"max" is the highest number of characters allowed.',
            `Keep product names: ${[...new Set([app.name, ...app.keep])].join(", ")}.`,
            ...app.rules,
        ].map(rule => `- ${rule}`),
    ].join("\n");

const intro = ({ app }: TextRules, name: string) => `${app.name} is ${app.description}. You work on its ${name} texts.`;

const whereUsed = ({ markup }: TextRules) =>
    markup === "discord"
        ? '"localization" keys are descriptions of slash commands and their options, "title" and "text" are parts of a message, short ones are usually buttons or labels'
        : "the last parts of a key usually say what it is (title, button, label, error), short texts are usually buttons or labels";

const guideText = (guide: LanguageGuide) =>
    [guide.style && `# Style guide\n${guide.style}`, guide.terms && `# Fixed terms\n${guide.terms}`]
        .filter(Boolean)
        .join("\n\n");

export const translateSystem = (rules: TextRules, name: string, guide: LanguageGuide) => `${intro(rules, name)}

You get a JSON list of texts from one part of the app; "en" is the source text. "key" shows where a text is used: ${whereUsed(rules)}. Read the whole list first, so texts that belong together use the same words.

Write each text the way a native speaker would have written it for this app. Translate the meaning, not word by word. The source text may contain mistakes: work out what is meant. If an item has "problems", your earlier "translation" was rejected; fix exactly those problems. When a person asked for a change, the new text must follow it and differ from the old one. If an item has "earlier", that is an existing translation, possibly of an older source text: keep its wording where it is still right, sounds natural and follows the style guide and the fixed terms; otherwise write it anew.

${formatRules(rules)}

${guideText(guide)}

Answer with one entry per id, containing only the translated text.`;

export const reviewSystem = (rules: TextRules, name: string, guide: LanguageGuide) => `${intro(rules, name)}

You are the native-speaking editor. You get a JSON list with the source text "en" and its "translation". Find translations a native speaker would stumble over: wrong meaning, word-for-word phrasing, wrong grammar or gender, words left untranslated without need, different words for the same thing within the list, breaches of the style guide or the fixed terms.

Return only entries you improve, with the complete corrected text. Leave good translations out; do not change a text only because it could also be said another way. If everything is good, return an empty list.

${formatRules(rules)}

${guideText(guide)}`;
