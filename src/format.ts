// The YAML source files: one flat map of entry -> value per file.

import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Document, Pair, Scalar, YAMLMap, isMap, isNode, isScalar, parseDocument } from "yaml";
import { fileToKey, isDataFile, keyToFile } from "./keys";
import type { EntryStatus, SourceEntry, TranslationConfig, TranslationEntry, TranslationState } from "./types";

const STATES: readonly string[] = ["imported", "machine", "reviewed"] satisfies TranslationState[];

export function fingerprint(text: string): string {
    return createHash("sha256").update(text, "utf8").digest("hex").slice(0, 8);
}

export function statusOf(source: SourceEntry, translation?: TranslationEntry): EntryStatus {
    if (!translation) return "missing";
    return translation.source === fingerprint(source.text) ? translation.state : "outdated";
}

export function languageDir(config: TranslationConfig, code: string): string {
    if (!config.languages[code]) throw new Error(`Unknown language "${code}"`);
    return path.join(config.dir, "languages", code);
}

// ---------------------------------------------------------------------------------------------------------------------
// Reading

interface Codec<T> {
    read(node: unknown, where: string): T;
    /** Returns the new YAML node, reusing `previous` where that keeps comments. */
    write(value: T, previous: unknown, quoted: boolean): Scalar | YAMLMap;
    /** Stable form of a value, used to detect changes. */
    signature(value: T): string;
}

interface ParsedEntry<T> {
    entry: string;
    pair: Pair;
    value: T;
}

interface ParsedFile<T> {
    doc: Document;
    entries: ParsedEntry<T>[];
}

/** The text of a key or of a value that must stay a string even when YAML reads it as a number. */
function rawText(node: unknown): string | undefined {
    if (!isScalar(node)) return undefined;
    if (typeof node.value === "string") return node.value;
    return node.source;
}

function readString(node: unknown, where: string, field: string): string {
    if (isScalar(node) && typeof node.value === "string") return node.value;
    throw new Error(`${where}: \`${field}\` must be text (put quotes around numbers, true, false and null)`);
}

function readFields(map: YAMLMap, allowed: string[], where: string): Map<string, unknown> {
    const fields = new Map<string, unknown>();
    for (const pair of map.items) {
        const name = rawText(pair.key);
        if (name === undefined || !allowed.includes(name))
            throw new Error(`${where}: unknown field \`${String(pair.key)}\``);
        if (fields.has(name)) throw new Error(`${where}: field \`${name}\` appears twice`);
        fields.set(name, pair.value);
    }
    return fields;
}

function parseFile<T>(text: string, label: string, codec: Codec<T>): ParsedFile<T> {
    const doc = parseDocument(text.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n"), { uniqueKeys: false });
    const [error] = doc.errors;
    if (error) throw new Error(`${label}: ${error.message}`);
    if (doc.contents === null || (isScalar(doc.contents) && doc.contents.value === null)) return { doc, entries: [] };
    if (!isMap(doc.contents)) throw new Error(`${label}: expected a map of entries`);

    const seen = new Set<string>();
    const entries = doc.contents.items.map(item => {
        const pair = item as Pair;
        const entry = rawText(pair.key);
        if (entry === undefined) throw new Error(`${label}: entry names must be plain text`);
        if (seen.has(entry)) throw new Error(`${label}: entry \`${entry}\` appears twice`);
        seen.add(entry);
        return { entry, pair, value: codec.read(pair.value, `${label}: entry \`${entry}\``) };
    });
    return { doc, entries };
}

/** Data files of one language, relative with `/`; `_index` comes first in its folder. */
export function listDataFiles(config: TranslationConfig, code: string): string[] {
    const root = languageDir(config, code);
    if (!fs.existsSync(root)) return [];
    const files: string[] = [];
    const walk = (relative: string): void => {
        for (const item of fs.readdirSync(path.join(root, relative), { withFileTypes: true })) {
            const child = relative ? `${relative}/${item.name}` : item.name;
            if (item.isDirectory()) walk(child);
            else if (isDataFile(child)) files.push(child);
        }
    };
    walk("");
    return files.sort(compareFiles);
}

function compareFiles(a: string, b: string): number {
    const rank = (file: string) => file.replaceAll("_index.yml", "\u0000").replaceAll("/", "\u0001");
    const left = rank(a);
    const right = rank(b);
    return left < right ? -1 : left > right ? 1 : 0;
}

const labelOf = (code: string, file: string): string => `languages/${code}/${file}`;

function loadEntries<T>(config: TranslationConfig, code: string, codec: Codec<T>): Map<string, T> {
    const root = languageDir(config, code);
    const result = new Map<string, T>();
    for (const file of listDataFiles(config, code)) {
        const label = labelOf(code, file);
        const { entries } = parseFile(fs.readFileSync(path.join(root, file), "utf8"), label, codec);
        for (const { entry, value } of entries) {
            const key = fileToKey(file, entry);
            // One key has exactly one place; this also rules out duplicates across files.
            const home = keyToFile(key);
            if (home.file !== file || home.entry !== entry)
                throw new Error(`${label}: entry \`${entry}\` belongs in ${home.file} as \`${home.entry}\``);
            result.set(key, value);
        }
    }
    return result;
}

// ---------------------------------------------------------------------------------------------------------------------
// Writing

function scalar(value: string | number, previous?: unknown, quoted = false): Scalar {
    const node = new Scalar<string | number>(value);
    if (typeof value === "string") {
        if (quoted) node.type = Scalar.QUOTE_DOUBLE;
        else if (value.includes("\n")) node.type = Scalar.BLOCK_LITERAL;
    }
    keepComments(previous, node);
    return node;
}

function keepComments(from: unknown, to: Scalar | YAMLMap): void {
    if (!isNode(from)) return;
    to.comment = from.comment;
    to.commentBefore = from.commentBefore;
    to.spaceBefore = from.spaceBefore;
}

/** The map to edit: the old one if the entry already was a map, otherwise a new one that keeps its comments. */
function asMap(previous: unknown): YAMLMap {
    if (isMap(previous)) {
        previous.flow = false;
        return previous;
    }
    const map = new YAMLMap();
    keepComments(previous, map);
    return map;
}

function setField(map: YAMLMap, name: string, node: Scalar | YAMLMap | undefined): void {
    const items = map.items as Pair[];
    const index = items.findIndex(pair => rawText(pair.key) === name);
    if (node === undefined) {
        if (index >= 0) items.splice(index, 1);
        return;
    }
    const existing = items[index];
    if (!existing) items.push(new Pair(new Scalar(name), node));
    else {
        keepComments(existing.value, node);
        existing.value = node;
    }
}

const fieldValue = (map: YAMLMap, name: string): unknown => (map.items as Pair[]).find(p => rawText(p.key) === name)?.value;

/** Leaves a field alone when it already says the right thing, so hand formatting survives. */
function setText(map: YAMLMap, name: string, value: string | undefined, quoted: boolean): void {
    const current = fieldValue(map, name);
    if (value !== undefined && !quoted && isScalar(current) && current.value === value) return;
    setField(map, name, value === undefined ? undefined : scalar(value, undefined, quoted));
}

const sourceCodec: Codec<SourceEntry> = {
    read(node, where) {
        if (isScalar(node)) return { text: readString(node, where, "text") };
        if (!isMap(node)) throw new Error(`${where}: expected text or a map with \`text\``);
        const fields = readFields(node, ["text", "note", "vars", "max"], where);
        if (!fields.has("text")) throw new Error(`${where}: \`text\` is missing`);

        const entry: SourceEntry = { text: readString(fields.get("text"), where, "text") };
        if (fields.has("note")) entry.note = readString(fields.get("note"), where, "note");
        if (fields.has("vars")) {
            const vars = fields.get("vars");
            if (!isMap(vars)) throw new Error(`${where}: \`vars\` must be a map of name: example`);
            entry.vars = {};
            for (const pair of vars.items) {
                const name = rawText(pair.key);
                const example = rawText(pair.value);
                if (name === undefined || example === undefined)
                    throw new Error(`${where}: \`vars\` must be a map of name: example`);
                if (Object.hasOwn(entry.vars, name)) throw new Error(`${where}: variable \`${name}\` appears twice`);
                entry.vars[name] = example;
            }
        }
        if (fields.has("max")) {
            const max = fields.get("max");
            const value = isScalar(max) ? max.value : undefined;
            if (typeof value !== "number" || !Number.isInteger(value) || value < 1)
                throw new Error(`${where}: \`max\` must be a positive whole number`);
            entry.max = value;
        }
        return entry;
    },
    write(entry, previous, quoted) {
        const plain = entry.note === undefined && !hasVars(entry) && entry.max === undefined;
        if (plain && !isMap(previous)) return scalar(entry.text, previous, quoted);

        const map = asMap(previous);
        setText(map, "text", entry.text, quoted);
        setText(map, "note", entry.note, quoted);
        if (!hasVars(entry)) setField(map, "vars", undefined);
        else if (quoted || varsSignature(map) !== JSON.stringify(Object.entries(entry.vars ?? {}))) {
            const vars = new YAMLMap();
            vars.flow = true;
            for (const [name, example] of Object.entries(entry.vars ?? {}))
                vars.items.push(new Pair(new Scalar(name), scalar(example, undefined, quoted)));
            setField(map, "vars", vars);
        }
        const max = fieldValue(map, "max");
        if (entry.max === undefined) setField(map, "max", undefined);
        else if (!isScalar(max) || max.value !== entry.max) setField(map, "max", scalar(entry.max));
        return map;
    },
    signature: e => JSON.stringify([e.text, e.note ?? null, Object.entries(e.vars ?? {}), e.max ?? null]),
};

const hasVars = (entry: SourceEntry): boolean => Object.keys(entry.vars ?? {}).length > 0;

function varsSignature(map: YAMLMap): string {
    const vars = fieldValue(map, "vars");
    return isMap(vars) ? JSON.stringify(vars.items.map(pair => [rawText(pair.key), rawText(pair.value)])) : "";
}

const translationCodec: Codec<TranslationEntry> = {
    read(node, where) {
        if (!isMap(node)) throw new Error(`${where}: expected a map with \`source\`, \`state\` and \`value\``);
        const fields = readFields(node, ["source", "state", "value"], where);
        for (const name of ["source", "state", "value"])
            if (!fields.has(name)) throw new Error(`${where}: \`${name}\` is missing`);

        const source = rawText(fields.get("source"));
        if (source === undefined) throw new Error(`${where}: \`source\` must be a fingerprint`);
        const state = readString(fields.get("state"), where, "state");
        if (!STATES.includes(state)) throw new Error(`${where}: invalid state \`${state}\` (use ${STATES.join(", ")})`);
        return { source, state: state as TranslationState, value: readString(fields.get("value"), where, "value") };
    },
    write(entry, previous, quoted) {
        const map = asMap(previous);
        setText(map, "source", entry.source, quoted);
        setText(map, "state", entry.state, quoted);
        setText(map, "value", entry.value, quoted);
        return map;
    },
    signature: e => JSON.stringify([e.source, e.state, e.value]),
};

type Wanted<T> = [entry: string, value: T];

const signatureOf = <T>(entries: Wanted<T>[], codec: Codec<T>): string =>
    JSON.stringify(entries.map(([entry, value]) => [entry, codec.signature(value)]));

/** New content for one file, or `undefined` when it already holds exactly these entries. */
function renderFile<T>(
    previous: string | undefined,
    label: string,
    wanted: Wanted<T>[],
    codec: Codec<T>
): string | undefined {
    const parsed: ParsedFile<T> =
        previous === undefined ? { doc: new Document(), entries: [] } : parseFile(previous, label, codec);
    const current = parsed.entries.map(({ entry, value }): Wanted<T> => [entry, value]);
    if (previous !== undefined && signatureOf(current, codec) === signatureOf(wanted, codec)) return undefined;

    const old = new Map(parsed.entries.map(item => [item.entry, item]));
    const map = isMap(parsed.doc.contents) ? (parsed.doc.contents as YAMLMap) : new YAMLMap();
    map.flow = false;
    const quoted = new Set<string>();

    // yaml cannot write every text as a literal block (whitespace-only lines, for one), so read the result back and
    // quote whatever did not survive.
    for (let attempt = 0; attempt < 2; attempt++) {
        map.items = wanted.map(([entry, value]) => {
            const item = old.get(entry);
            const pair = item?.pair ?? new Pair(new Scalar(entry), null);
            const unchanged = item && !quoted.has(entry) && codec.signature(item.value) === codec.signature(value);
            if (!unchanged) pair.value = codec.write(value, pair.value, quoted.has(entry));
            return pair;
        });
        parsed.doc.contents = map as Document["contents"];
        const text = parsed.doc.toString({ lineWidth: 0, indent: 2, doubleQuotedAsJSON: true });

        const written = new Map(parseFile(text, label, codec).entries.map(e => [e.entry, codec.signature(e.value)]));
        const broken = wanted.filter(([entry, value]) => written.get(entry) !== codec.signature(value));
        if (!broken.length) return text;
        for (const [entry] of broken) quoted.add(entry);
    }
    throw new Error(`${label}: cannot write ${[...quoted].join(", ")} without changing the text`);
}

function removeEmptyFolders(folder: string, root: string): void {
    while (folder !== root && folder.startsWith(root) && fs.readdirSync(folder).length === 0) {
        fs.rmdirSync(folder);
        folder = path.dirname(folder);
    }
}

/** Makes the data files hold exactly `entries`. Returns every file that was written or removed. */
function saveEntries<T>(config: TranslationConfig, code: string, entries: Iterable<[string, T]>, codec: Codec<T>): string[] {
    const root = languageDir(config, code);
    const wanted = new Map<string, Wanted<T>[]>();
    for (const [key, value] of entries) {
        const { file, entry } = keyToFile(key);
        const list = wanted.get(file);
        if (list) list.push([entry, value]);
        else wanted.set(file, [[entry, value]]);
    }

    const existing = new Set(listDataFiles(config, code));
    // Render everything before touching the disk, so one broken file cannot leave half a save behind.
    const writes: [string, string][] = [];
    for (const [file, list] of wanted) {
        const target = path.join(root, file);
        const previous = existing.has(file) ? fs.readFileSync(target, "utf8") : undefined;
        const text = renderFile(previous, labelOf(code, file), list, codec);
        if (text !== undefined) writes.push([target, text]);
    }

    const changed: string[] = [];
    for (const file of existing) {
        if (wanted.has(file)) continue;
        const target = path.join(root, file);
        fs.rmSync(target);
        removeEmptyFolders(path.dirname(target), root);
        changed.push(target);
    }
    for (const [target, text] of writes) {
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, text);
        changed.push(target);
    }
    return changed;
}

export function loadSource(config: TranslationConfig): Map<string, SourceEntry> {
    return loadEntries(config, config.source, sourceCodec);
}

export function saveSource(config: TranslationConfig, entries: Map<string, SourceEntry>): string[] {
    return saveEntries(config, config.source, entries, sourceCodec);
}

function assertTarget(config: TranslationConfig, code: string): void {
    if (code === config.source) throw new Error(`"${code}" is the source language, it has no translations`);
}

export function loadTranslations(config: TranslationConfig, code: string): Map<string, TranslationEntry> {
    assertTarget(config, code);
    return loadEntries(config, code, translationCodec);
}

export function saveTranslations(config: TranslationConfig, code: string, entries: Map<string, TranslationEntry>): string[] {
    assertTarget(config, code);
    const order = new Map([...loadSource(config).keys()].map((key, index) => [key, index]));
    const rank = (key: string) => order.get(key) ?? order.size;
    const sorted = [...entries].sort(([a], [b]) => rank(a) - rank(b));
    return saveEntries(config, code, sorted, translationCodec);
}
