// Rules a text must pass. Errors break the program or the display; warnings are worth a look.

import type { Issue, SourceEntry } from "./types";

const DISCORD_DESCRIPTION_LIMIT = 100;

const VARIABLE = /\{[a-zA-Z0-9_]+\}/g;
const URL_PATTERN = /https?:\/\/[^\s`"'<>)\]]+/g;
const CODE_SPAN = /`[^`]*`/g;
const DISCORD_TOKEN = /<(?:@[!&]?|#|t:|a?:\w+:)[^<>\s]*>/g;
const PRIVATE_USE = /[\uE000-\uF8FF]/;
const CONTROL = /[\u0000-\u0008\u000B-\u001F\u007F]/;
// Left behind when a translation tool hid variables behind tokens and did not restore them.
const MASK_TOKEN = /\[\[\d+\]\]|_{0,2}(?:VAR|वर|วาร์)_{0,2}[०-९0-9]{1,2}_{1,2}/;
const BROKEN_AUTOLINK = /<\s+https?:\/\//;
const LEADING_NUMERAL = /^[०-९]{1,3}\.\s*\n/;
const LEADING_NUMBER = /^[०-९0-9]{1,3}\.\s*\n/;
const LONE_NUMERAL = /(?<!\S)[०-९]{1,3}\.(?!\S)/;
const LONE_NUMBER = /(?<!\S)\d{1,3}\.(?!\S)/;

type Report = (code: string, message: string, level?: Issue["level"]) => void;

function collect(key: string): [Issue[], Report] {
    const issues: Issue[] = [];
    return [issues, (code, message, level = "error") => issues.push({ key, code, level, message })];
}

const count = (value: string, part: string): number => value.split(part).length - 1;

const counts = (matches: string[]): Map<string, number> =>
    matches.reduce((map, match) => map.set(match, (map.get(match) ?? 0) + 1), new Map<string, number>());

/** Rules that need no English text to compare with. */
function checkText(value: string, report: Report): void {
    if (value.trim() === "") report("empty", "the text is empty");
    if (value.includes("{{") || value.includes("}}")) report("double-braces", "variables use single braces: {name}");
    else if (count(value, "{") !== count(value, "}")) report("braces", "`{` and `}` do not pair up");
    if (PRIVATE_USE.test(value)) report("private-use", "contains a private-use character");
    if (CONTROL.test(value)) report("control-character", "contains a control character");
    if (MASK_TOKEN.test(value)) report("mask-token", "contains a leftover placeholder token of a translation tool");
    if (value.endsWith("…") && (count(value, "(") !== count(value, ")") || count(value, "[") !== count(value, "]")))
        report("cut-bracket", "shortened text ends inside an open bracket");
}

const isLocalization = (key: string): boolean => key.split(".").includes("localization");

function checkLength(key: string, source: SourceEntry, value: string, report: Report): void {
    if (source.max !== undefined && value.length > source.max)
        report("too-long", `${value.length} characters, the limit is ${source.max}`);
    // A translation cannot be asked to be shorter than an English text that is already too long.
    else if (isLocalization(key) && value.length > DISCORD_DESCRIPTION_LIMIT) {
        if (value === source.text || source.text.length <= DISCORD_DESCRIPTION_LIMIT)
            report("too-long", `${value.length} characters, Discord allows ${DISCORD_DESCRIPTION_LIMIT}`);
    }
}

export function checkSource(key: string, source: SourceEntry): Issue[] {
    const [issues, report] = collect(key);
    const { text } = source;
    checkText(text, report);
    if (LONE_NUMERAL.test(text) && !LONE_NUMBER.test(text)) report("numeral", "stray numbering in the text");
    checkLength(key, source, text, report);
    return issues;
}

/** Words a translator could translate: variables, links and command examples do not count. */
const wordCount = (value: string): number =>
    value
        .replace(VARIABLE, " ")
        .replace(URL_PATTERN, " ")
        .replace(CODE_SPAN, " ")
        .split(/\s+/)
        .filter(word => /\p{L}/u.test(word)).length;

export function checkTranslation(key: string, source: SourceEntry, value: string): Issue[] {
    const [issues, report] = collect(key);
    const english = source.text;
    checkText(value, report);

    const expected = counts(english.match(VARIABLE) ?? []);
    const actual = counts(value.match(VARIABLE) ?? []);
    for (const name of new Set([...expected.keys(), ...actual.keys()]))
        if (expected.get(name) !== actual.get(name))
            report("variables", `${name} appears ${actual.get(name) ?? 0}x, English has it ${expected.get(name) ?? 0}x`);

    for (const span of english.match(CODE_SPAN) ?? [])
        if (span.slice(1, -1).trim().startsWith("/") && !value.includes(span))
            report("command", `command example ${span} must stay exactly as in English`);
    for (const url of english.match(URL_PATTERN) ?? [])
        if (!value.includes(url)) report("url", `link ${url} must stay exactly as in English`);
    if (BROKEN_AUTOLINK.test(value) && !BROKEN_AUTOLINK.test(english)) report("autolink", "space after `<` breaks the link");
    if (value.startsWith("\n") && !english.startsWith("\n")) report("leading-newline", "starts with a line break");
    if (LEADING_NUMERAL.test(value) && !LEADING_NUMBER.test(english)) report("numeral", "stray numbering at the start");
    else if (LONE_NUMERAL.test(value) && !LONE_NUMBER.test(english)) report("numeral", "stray numbering in the text");
    checkLength(key, source, value, report);

    for (const mark of ["**", "`", "__", "~~", "||"])
        if (count(english, mark) !== count(value, mark))
            report("markdown", `${count(value, mark)}x ${mark}, English has ${count(english, mark)}x`, "warning");

    const lines = english.split("\n");
    const translated = value.split("\n");
    if (lines.length !== translated.length)
        report("line-count", `${translated.length} lines, English has ${lines.length}`, "warning");
    const quoted = (list: string[]) => list.filter(line => line.startsWith(">")).length;
    if (quoted(lines) !== quoted(translated))
        report("quote-lines", `${quoted(translated)} quoted lines, English has ${quoted(lines)}`, "warning");

    const edges = (text: string) => JSON.stringify([/^\s*/.exec(text)?.[0], /\s*$/.exec(text)?.[0]]);
    if (edges(english) !== edges(value)) report("whitespace", "spaces or line breaks at the start or end differ", "warning");

    for (const token of english.match(DISCORD_TOKEN) ?? [])
        if (!value.includes(token)) report("discord-token", `${token} is not kept as in English`, "warning");
    if (value === english && wordCount(english) >= 3) report("untranslated", "same as the English text", "warning");

    return issues;
}
