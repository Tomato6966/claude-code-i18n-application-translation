// Checks a text by the rules of the app: how its variables look and which markup it uses.
//
// `checks.ts` knows only {name}. Other notations are rewritten to it before the check and back in the messages.

import { checkSource, checkTranslation } from "./checks";
import type { Issue, Placeholders, SourceEntry, TextRules } from "./types";

const DISCORD_DESCRIPTION_LIMIT = 100;

const plainName = (text: string): string => text.trim().replace(/[^A-Za-z0-9_]+/g, "_");

const DOUBLE = /\{\{\s*([^{}]+?)\s*\}\}|\$t\(([^()]*)\)/g;
const PERCENT = /%(?:\{(\w+)\}|\((\w+)\)[sdif]|(?:(\d+)\$)?(?:\.\d+)?[sdif](?![A-Za-z]))/g;
const TAG = /<\/?([A-Za-z0-9][\w.-]*)(?:\s[^<>]*)?\/?>/g;

interface Masked {
    text: string;
    /** `{name}` in the rewritten text -> how the app writes it. */
    names: Map<string, string>;
    problems: string[];
}

/** Replaces `{x, plural, ...}` and the like by `{x_plural}`, because their inner parts differ between languages. */
function maskIcu(text: string): Masked {
    const names = new Map<string, string>();
    const problems: string[] = [];
    let result = "";
    for (let index = 0; index < text.length; index++) {
        if (text[index] !== "{") {
            result += text[index];
            continue;
        }
        let depth = 0;
        let end = index;
        for (; end < text.length; end++) {
            if (text[end] === "{") depth++;
            else if (text[end] === "}" && --depth === 0) break;
        }
        // Unbalanced: leave the rest, the check of the braces reports it.
        if (end === text.length) return { text: result + text.slice(index), names, problems };

        const [name = "", type, ...rest] = text.slice(index + 1, end).split(",");
        const token = type === undefined ? `{${name.trim()}}` : `{${plainName(name)}_${plainName(type)}}`;
        if (type !== undefined) {
            names.set(token, `{${name.trim()}, ${type.trim()}, ...}`);
            const hasOther = /(?:^|[\s,}])other\s*\{/.test(rest.join(","));
            if (/^\s*(plural|select|selectordinal)\s*$/.test(type) && !hasOther)
                problems.push(`{${name.trim()}, ${type.trim()}, ...} needs the form \`other\``);
        }
        result += token;
        index = end;
    }
    return { text: result, names, problems };
}

function mask(text: string, style: Placeholders): Masked {
    if (style === "icu") return maskIcu(text);
    const names = new Map<string, string>();
    if (style === "single") return { text, names, problems: [] };
    const masked = text.replace(style === "double" ? DOUBLE : PERCENT, (whole: string, ...groups: unknown[]) => {
        const name = groups.slice(0, 3).find(group => typeof group === "string") as string | undefined;
        const token = `{${plainName(name ?? whole.slice(1)) || "x"}}`;
        names.set(token, whole);
        return token;
    });
    return { text: masked, names, problems: [] };
}

/** The longest text allowed at this place, or `undefined`. */
export const lengthLimit = ({ markup }: Pick<TextRules, "markup">, key: string, source: SourceEntry): number | undefined =>
    source.max ?? (markup === "discord" && key.split(".").includes("localization") ? DISCORD_DESCRIPTION_LIMIT : undefined);

const tagsOf = (text: string): string[] =>
    [...text.matchAll(TAG)].map(([tag, name]) => `<${tag.startsWith("</") ? "/" : ""}${name}${tag.endsWith("/>") ? "/" : ""}>`).sort();

function withRules(rules: TextRules, key: string, source: SourceEntry, value: string | undefined): Issue[] {
    const english = mask(source.text, rules.placeholders);
    const own = value === undefined ? english : mask(value, rules.placeholders);
    // Lengths are compared below, with the text as it really is.
    const entry = { text: english.text };
    const found = value === undefined ? checkSource("text", entry) : checkTranslation("text", entry, own.text);

    const names = new Map([...english.names, ...own.names]);
    const issues = found
        .filter(issue => issue.code !== "discord-token")
        .map(issue => ({ ...issue, key, message: issue.message.replace(/\{\w+\}/g, token => names.get(token) ?? token) }));
    if (rules.placeholders === "double")
        for (const issue of issues) if (issue.code === "double-braces") issue.message = "a `{{` or `}}` has no partner";
    const report = (code: string, message: string) => issues.push({ key, code, level: "error", message });

    for (const problem of own.problems) report("plural", problem);
    const text = value ?? source.text;
    if (source.max !== undefined && text.length > source.max)
        report("too-long", `${text.length} characters, the limit is ${source.max}`);
    if (value !== undefined) {
        const wanted = tagsOf(english.text).join(" ");
        const actual = tagsOf(own.text).join(" ");
        if (wanted !== actual) report("tags", `tags are ${actual || "missing"}, the source text has ${wanted || "none"}`);
    }
    return issues;
}

const isPlainDiscord = (rules: TextRules) => rules.markup === "discord" && rules.placeholders === "single";

export const checkText = (rules: TextRules, key: string, source: SourceEntry, value: string): Issue[] =>
    isPlainDiscord(rules) ? checkTranslation(key, source, value) : withRules(rules, key, source, value);

export const checkSourceText = (rules: TextRules, key: string, source: SourceEntry): Issue[] =>
    isPlainDiscord(rules) ? checkSource(key, source) : withRules(rules, key, source, undefined);
