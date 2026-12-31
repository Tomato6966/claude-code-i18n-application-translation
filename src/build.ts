// Turns the YAML sources back into the nested JSON files that programs read.

import fs from "node:fs";
import path from "node:path";
import { loadSource, loadTranslations } from "./format";
import { loadSpelling } from "./spelling";
import type { TranslationConfig } from "./types";

type Tree = Map<string, string | Tree>;
type Json = { [name: string]: unknown };

export function outputPath(config: TranslationConfig, code: string): string {
    const language = config.languages[code];
    if (!language) throw new Error(`Unknown language "${code}"`);
    return path.join(config.outputDir, language.file);
}

/** The current JSON file of a language, or `undefined` if there is none. */
export function readOutput(config: TranslationConfig, code: string): Json | undefined {
    const pattern = outputPath(config, code);
    if (!pattern.includes("*")) return readJson(pattern);
    const spaces = namespaces(pattern);
    if (!spaces.length) return undefined;
    return Object.fromEntries(spaces.map(name => [name, readJson(pattern.replace("*", name))]));
}

/** Names of the files that `folder/*.json` stands for. */
function namespaces(pattern: string): string[] {
    const [before, after] = pattern.split("*") as [string, string];
    const folder = path.dirname(`${before}x`);
    const start = before.slice(folder.length + 1);
    if (!fs.existsSync(folder)) return [];
    return fs
        .readdirSync(folder)
        .filter(file => file.startsWith(start) && file.endsWith(after))
        .map(file => file.slice(start.length, file.length - after.length))
        .sort();
}

function readJson(file: string): Json | undefined {
    if (!fs.existsSync(file)) return undefined;
    let data: unknown;
    try {
        data = JSON.parse(fs.readFileSync(file, "utf8"));
    } catch (error) {
        throw new Error(`${file}: invalid JSON (${(error as Error).message})`);
    }
    if (!isObject(data)) throw new Error(`${file}: expected a JSON object`);
    return data;
}

const isObject = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value);

function nest(values: Iterable<[string, string]>): Tree {
    const root: Tree = new Map();
    for (const [key, value] of values) {
        const segments = key.split(".");
        const leaf = segments.pop() as string;
        let node = root;
        for (const segment of segments) {
            let child = node.get(segment);
            if (child === undefined) node.set(segment, (child = new Map()));
            if (typeof child === "string") throw new Error(`Key "${key}" conflicts with a text at one of its parents`);
            node = child;
        }
        if (node.has(leaf)) throw new Error(`Key "${key}" is both a text and a group of keys`);
        node.set(leaf, value);
    }
    return root;
}

const hasTexts = (value: unknown): boolean => !isObject(value) || Object.values(value).some(hasTexts);

/** Keys that the old file already has keep their place; new ones follow in YAML order. */
function ordered(tree: Tree, previous: unknown): Json {
    const old = isObject(previous) ? previous : {};
    const result: [string, unknown][] = [];
    const add = (name: string, node: string | Tree) =>
        result.push([name, typeof node === "string" ? node : ordered(node, old[name])]);

    for (const [name, value] of Object.entries(old)) {
        const node = tree.get(name);
        if (node !== undefined) add(name, node);
        // Groups that never held a text are not keys, so they stay as they were.
        else if (!hasTexts(value)) result.push([name, value]);
    }
    for (const [name, node] of tree) if (!Object.hasOwn(old, name)) add(name, node);
    return Object.fromEntries(result);
}

/** The text a language shows per key: its translation (even an outdated one), else the English text. */
function textsOf(config: TranslationConfig, code: string): [string, string][] {
    const source = loadSource(config);
    if (config.languages[code]?.variantOf) {
        const respell = loadSpelling(config, code);
        return [...source].map(([key, entry]) => [key, respell(entry.text)]);
    }
    const translations = code === config.source ? undefined : loadTranslations(config, code);
    return [...source].map(([key, entry]) => [key, translations?.get(key)?.value ?? entry.text]);
}

export function buildLanguage(config: TranslationConfig, code: string): string {
    // A new language gets the order of the source file.
    const previous = readOutput(config, code) ?? readOutput(config, config.source);
    return `${JSON.stringify(ordered(nest(textsOf(config, code)), previous), null, config.indent)}\n`;
}

/** Every JSON file of a language with the content it should have. */
export function renderLanguage(config: TranslationConfig, code: string): [file: string, text: string][] {
    const pattern = outputPath(config, code);
    const text = buildLanguage(config, code);
    if (!pattern.includes("*")) return [[pattern, text]];
    return Object.entries(JSON.parse(text) as Json).map(([name, texts]) => {
        if (!isObject(texts)) throw new Error(`Key "${name}" needs a namespace: with ${pattern} the first part is the file name`);
        return [pattern.replace("*", name), `${JSON.stringify(texts, null, config.indent)}\n`];
    });
}

const isCurrent = ([file, text]: [string, string]): boolean => fs.existsSync(file) && fs.readFileSync(file, "utf8") === text;

export const isUpToDate = (config: TranslationConfig, code: string): boolean => renderLanguage(config, code).every(isCurrent);

/** Writes the JSON files of a language. Returns false when they were already up to date. */
export function writeLanguage(config: TranslationConfig, code: string): boolean {
    const stale = renderLanguage(config, code).filter(item => !isCurrent(item));
    for (const [file, text] of stale) {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, text);
    }
    return stale.length > 0;
}
