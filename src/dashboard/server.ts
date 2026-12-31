// A small website on this computer to read, correct and comment translations. It only changes the files of the project
// and never calls a model: comments wait in `_feedback.json` for the next run.

import fs from "node:fs";
import path from "node:path";
import { parse } from "yaml";

import { isUpToDate, writeLanguage } from "../build";
import { translatedCodes } from "../config";
import { readFeedback, setFeedback } from "../feedback";
import { fingerprint, languageDir, listDataFiles, loadSource, loadTranslations, saveSource, saveTranslations, statusOf } from "../format";
import { keyToFile } from "../keys";
import { isRunning } from "../orchestrate";
import { checkText, lengthLimit } from "../syntax";
import page from "./page.html" with { type: "text" };
import { loadGuide, parseGuide } from "../translate/glossary";
import { groupOf, readGroups } from "../translate/learn";
import type { EntryStatus, SourceEntry, TranslationConfig } from "../types";

// Imported as text, so the tool also works as one bundled file.
const PAGE = page as unknown as string;

/** A mistake of the person or a conflict: shown on the page, not logged. */
class Refused extends Error {
    constructor(
        message: string,
        readonly status = 422
    ) {
        super(message);
    }
}

type Body = Record<string, unknown>;

const textOf = (body: Body, name: string): string => {
    const value = body[name];
    if (typeof value !== "string") throw new Refused(`\`${name}\` is missing`, 400);
    return value;
};

const languageOf = (config: TranslationConfig, code: string | null): string => {
    if (!code || !translatedCodes(config).includes(code)) throw new Refused(`Unknown language "${code}"`, 404);
    return code;
};

const entryOf = (source: Map<string, SourceEntry>, key: string): SourceEntry => {
    const entry = source.get(key);
    if (!entry) throw new Refused(`There is no text "${key}" any more. Reload the page.`, 404);
    return entry;
};

type Counts = Record<EntryStatus, number>;

/** Changes whenever a file of the language is written, added or removed. */
const stampOf = (config: TranslationConfig, code: string): string => {
    const root = languageDir(config, code);
    return listDataFiles(config, code)
        .map(file => {
            const { mtimeMs, size } = fs.statSync(path.join(root, file));
            return `${file}:${mtimeMs}:${size}`;
        })
        .join("\n");
};

const counted = new Map<string, { stamp: string; counts: Counts }>();

/** Reading 40 languages takes seconds, so only changed ones are read again. */
function countStatuses(config: TranslationConfig, source: Map<string, SourceEntry>, sourceStamp: string, code: string): Counts {
    const folder = languageDir(config, code);
    const stamp = `${sourceStamp}\n\n${stampOf(config, code)}`;
    const known = counted.get(folder);
    if (known?.stamp === stamp) return known.counts;
    const translations = loadTranslations(config, code);
    const counts: Counts = { missing: 0, outdated: 0, imported: 0, machine: 0, reviewed: 0 };
    for (const [key, entry] of source) counts[statusOf(entry, translations.get(key))]++;
    counted.set(folder, { stamp, counts });
    return counts;
}

export function overview(config: TranslationConfig) {
    const source = loadSource(config);
    const sourceStamp = stampOf(config, config.source);
    const languages = translatedCodes(config).map(code => {
        const counts = countStatuses(config, source, sourceStamp, code);
        const { name, native, flag } = config.languages[code]!;
        return { code, name, native, flag, counts, comments: Object.keys(readFeedback(config, code)).length, running: isRunning(config, code) };
    });
    return { app: config.app.name, source: config.languages[config.source]!.name, texts: source.size, languages };
}

const readGuideFile = (config: TranslationConfig, code: string, name: string): string => {
    const file = path.join(languageDir(config, code), name);
    return fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
};

const issuesOf = (config: TranslationConfig, code: string, key: string, entry: SourceEntry, value: string) => [
    ...checkText(config, key, entry, value, code).map(({ level, message }) => ({ level, message })),
    ...loadGuide(config, code).lint(value).map(message => ({ level: "warning" as const, message })),
];

export function language(config: TranslationConfig, code: string) {
    const translations = loadTranslations(config, code);
    const feedback = readFeedback(config, code);
    const groups = readGroups(config);
    const guide = loadGuide(config, code);
    const texts = [...loadSource(config)].map(([key, entry]) => {
        const translation = translations.get(key);
        const { file } = keyToFile(key);
        const group = groupOf(groups, file) ?? file.replace(/\.yml$/, "").replace(/\/_index$/, "");
        const issues = translation
            ? [
                  ...checkText(config, key, entry, translation.value, code).map(({ level, message }) => ({ level, message })),
                  ...guide.lint(translation.value).map(message => ({ level: "warning" as const, message })),
              ]
            : [];
        return {
            ...{ key, group, en: entry.text, note: entry.note, max: lengthLimit(config, key, entry) },
            ...{ value: translation?.value ?? "", status: statusOf(entry, translation), comment: feedback[key], issues },
        };
    });
    return {
        ...{ code, name: config.languages[code]!.name, rtl: config.languages[code]!.rtl ?? false, texts },
        contexts: Object.fromEntries(Object.entries(groups).map(([name, { context }]) => [name, context])),
        style: readGuideFile(config, code, "_style.md"),
        glossary: readGuideFile(config, code, "_glossary.yml"),
    };
}

/** Changes texts and writes the JSON file, unless somebody edited that file by hand: then it is left alone. */
function saveAndBuild(config: TranslationConfig, codes: string[], change: () => void): { notice?: string } {
    const clean = codes.filter(code => isUpToDate(config, code));
    change();
    for (const code of clean) writeLanguage(config, code);
    const kept = codes.filter(code => !clean.includes(code));
    return kept.length
        ? { notice: `Saved. The JSON of ${kept.join(", ")} was not written, because it differs from the YAML: run \`build\` or \`import\`.` }
        : {};
}

function save(config: TranslationConfig, body: Body) {
    const code = languageOf(config, textOf(body, "code"));
    const key = textOf(body, "key");
    const value = textOf(body, "value");
    const entry = entryOf(loadSource(config), key);
    if (textOf(body, "en") !== entry.text) throw new Refused("The source text has changed. Reload the page.", 409);
    const translations = loadTranslations(config, code);
    if (textOf(body, "before") !== (translations.get(key)?.value ?? ""))
        throw new Refused("This translation was changed meanwhile, for example by a run. Reload the page.", 409);
    const issues = issuesOf(config, code, key, entry, value);
    const errors = issues.filter(issue => issue.level === "error");
    if (errors.length) throw new Refused(errors.map(issue => issue.message).join("; "));

    const result = saveAndBuild(config, [code], () => {
        translations.set(key, { value, source: fingerprint(entry.text), state: "reviewed" });
        saveTranslations(config, code, translations);
        setFeedback(config, code, key, "");
    });
    return { ...result, status: "reviewed", issues };
}

function comment(config: TranslationConfig, body: Body) {
    const code = languageOf(config, textOf(body, "code"));
    const key = textOf(body, "key");
    entryOf(loadSource(config), key);
    setFeedback(config, code, key, textOf(body, "comment").slice(0, 1_000));
    return {};
}

function note(config: TranslationConfig, body: Body) {
    const source = loadSource(config);
    const key = textOf(body, "key");
    const { note: _, ...entry } = entryOf(source, key);
    const text = textOf(body, "note").trim();
    source.set(key, { ...entry, ...(text && { note: text }) });
    saveSource(config, source);
    return {};
}

function guide(config: TranslationConfig, body: Body) {
    const code = languageOf(config, textOf(body, "code"));
    const style = textOf(body, "style");
    const glossary = textOf(body, "glossary");
    try {
        const terms = ((parse(glossary) ?? {}) as { terms?: Record<string, { use?: unknown; avoid?: unknown }> }).terms ?? {};
        for (const [term, rule] of Object.entries(terms)) {
            const avoid = rule?.avoid ?? [];
            if (typeof rule?.use !== "string" || !Array.isArray(avoid) || !avoid.every(word => typeof word === "string"))
                throw new Error(`"${term}" needs \`use\` as text, and \`avoid\` as a list of words`);
        }
        parseGuide(style, glossary);
    } catch (error) {
        throw new Refused(`Fixed terms: ${(error as Error).message}`);
    }
    const folder = languageDir(config, code);
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, "_style.md"), style);
    fs.writeFileSync(path.join(folder, "_glossary.yml"), glossary);
    return {};
}

const ACTIONS: Record<string, (config: TranslationConfig, body: Body) => object> = { save, comment, note, guide };

const HEADERS = {
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
};

/** Other websites must not reach this server through the browser: neither with a form nor with a renamed address. */
function isForeign(request: Request): boolean {
    const host = request.headers.get("host") ?? "";
    if (!/^(?:127\.0\.0\.1|localhost)(?::\d+)?$/.test(host)) return true;
    const origin = request.headers.get("origin");
    if (origin && origin !== `http://${host}`) return true;
    return request.method !== "GET" && !request.headers.get("content-type")?.startsWith("application/json");
}

export async function handle(request: Request, load: () => TranslationConfig): Promise<Response> {
    if (isForeign(request)) return new Response("Forbidden", { status: 403, headers: HEADERS });
    const url = new URL(request.url);
    try {
        if (request.method === "GET" && url.pathname === "/")
            return new Response(PAGE, {
                headers: {
                    ...HEADERS,
                    "Content-Type": "text/html; charset=utf-8",
                    "Content-Security-Policy":
                        "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
                },
            });
        if (request.method === "GET" && url.pathname === "/api/overview") return Response.json(overview(load()), { headers: HEADERS });
        if (request.method === "GET" && url.pathname === "/api/language") {
            const config = load();
            return Response.json(language(config, languageOf(config, url.searchParams.get("code"))), { headers: HEADERS });
        }
        const name = url.pathname.replace("/api/", "");
        if (request.method === "POST" && Object.hasOwn(ACTIONS, name)) {
            const body = (await request.json()) as Body;
            return Response.json(ACTIONS[name]!(load(), body ?? {}), { headers: HEADERS });
        }
        return new Response("Not found", { status: 404, headers: HEADERS });
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (!(error instanceof Refused)) console.error(message);
        return Response.json({ error: message }, { status: error instanceof Refused ? error.status : 500, headers: HEADERS });
    }
}

/** Reads the config for every request, so changes to it show up after a reload. Only this computer can connect. */
export const startDashboard = (load: () => TranslationConfig, port: number) =>
    Bun.serve({ hostname: "127.0.0.1", port, idleTimeout: 60, fetch: request => handle(request, load) });
