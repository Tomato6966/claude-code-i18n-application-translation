// Connects an app: finds its JSON files, writes the config and takes the existing texts over.

import fs from "node:fs";
import path from "node:path";
import { stringify } from "yaml";
import type { Placeholders } from "./types";

const PLACES = [
    ...["public/locales", "public/i18n", "src/locales", "src/i18n/locales", "src/i18n/messages", "src/i18n", "src/messages"],
    ...["src/lang", "src/assets/i18n", "app/i18n/locales", "app/locales", "locales", "messages", "lang", "i18n/locales", "i18n"],
];
const CODE = /^[a-z]{2,3}(?:[-_][A-Za-z0-9]{2,8})*$/;
const SKIPPED = new Set(["languages"]);

/** Language code -> its JSON file, relative to the folder; `de/*.json` for one file per namespace. */
export function findLanguages(folder: string): Map<string, string> {
    const found = new Map<string, string>();
    if (!fs.existsSync(folder)) return found;
    for (const item of fs.readdirSync(folder, { withFileTypes: true })) {
        const code = item.isDirectory() ? item.name : item.name.replace(/\.json$/, "");
        if (!CODE.test(code) || SKIPPED.has(code) || (!item.isDirectory() && !item.name.endsWith(".json"))) continue;
        if (!item.isDirectory()) found.set(code, item.name);
        else if (fs.readdirSync(path.join(folder, code)).some(name => name.endsWith(".json"))) found.set(code, `${code}/*.json`);
    }
    return new Map([...found].sort(([a], [b]) => (a < b ? -1 : 1)));
}

export function guessPlaceholders(texts: string): Placeholders {
    if (/\{\{\s*[\w.]/.test(texts)) return "double";
    if (/\{\s*\w+\s*,\s*(?:plural|select|selectordinal|number|date|time)\b/.test(texts)) return "icu";
    if (/%\{\w+\}|%\(\w+\)[sdif]|%(?:\d+\$)?[sd](?![A-Za-z])/.test(texts) && !/(?<!%)\{\w+\}/.test(texts)) return "percent";
    return "single";
}

const nameOf = (code: string, language: string): string => {
    try {
        return new Intl.DisplayNames([language], { type: "language" }).of(code.replaceAll("_", "-")) ?? code;
    } catch {
        return code;
    }
};

const RTL = /^(?:ar|he|fa|ur|ps|sd|ug|yi|dv|ckb)\b/;

export interface InitOptions {
    /** Folder of the app. */
    cwd: string;
    locales?: string;
    source?: string;
    /** More languages to translate into. */
    languages?: string[];
    name?: string;
    engine?: string;
}

export interface InitResult {
    configPath: string;
    source: string;
    languages: string[];
    existing: string[];
    placeholders: Placeholders;
}

function readPackage(cwd: string): { name?: string; description?: string } {
    const file = path.join(cwd, "package.json");
    try {
        return fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, "utf8")) as { name?: string; description?: string }) : {};
    } catch {
        return {};
    }
}

export function writeConfig(options: InitOptions): InitResult {
    const { cwd } = options;
    const target = path.join(cwd, "i18n");
    const configPath = path.join(target, "translations.config.yml");
    for (const place of [configPath, path.join(cwd, "translations.config.yml")])
        if (fs.existsSync(place)) throw new Error(`${place} exists already. Edit it, or delete it to start over.`);

    const candidates = options.locales ? [options.locales] : PLACES;
    const place = candidates.find(candidate => findLanguages(path.join(cwd, candidate)).size > 0);
    if (!place)
        throw new Error(`No JSON files such as en.json or en/common.json in ${candidates.join(", ")}. Pass the folder: init --locales <folder>`);
    const found = findLanguages(path.join(cwd, place));

    const source = options.source ?? ["en", "en-US", "en_US", "en-GB"].find(code => found.has(code)) ?? [...found.keys()][0]!;
    const pattern = found.get(source);
    if (!pattern) throw new Error(`There is no ${source} in ${place}. Found: ${[...found.keys()].join(", ")}`);
    const added = options.languages ?? [];
    const wrong = added.find(code => !CODE.test(code));
    if (wrong !== undefined) throw new Error(`"${wrong}" is not a language code such as de or pt-BR`);

    const folder = path.join(cwd, place);
    const files = pattern.includes("*")
        ? fs.readdirSync(path.join(folder, source)).filter(name => name.endsWith(".json")).map(name => path.join(folder, source, name))
        : [path.join(folder, pattern)];
    const texts = files.map(file => fs.readFileSync(file, "utf8"));
    const placeholders = guessPlaceholders(texts.join("\n"));
    const indent = texts.map(text => /^\{\r?\n( +)"/.exec(text)?.[1]?.length).find(Boolean) ?? 2;

    const codes = [source, ...new Set([...found.keys(), ...added].filter(code => code !== source))];
    const languages = Object.fromEntries(
        codes.map(code => [
            code,
            {
                file: found.get(code) ?? pattern.replace(source, code),
                name: nameOf(code, "en"),
                native: nameOf(code, code.replaceAll("_", "-")),
                ...(RTL.test(code) && { rtl: true }),
            },
        ])
    );
    const own = readPackage(cwd);
    const config = {
        app: {
            name: options.name ?? own.name?.replace(/^@[^/]+\//, "") ?? path.basename(path.resolve(cwd)),
            description: own.description?.trim() || "a software product",
            audience: "",
            keep: [],
            rules: [],
        },
        source,
        output: path.relative(target, folder).replaceAll("\\", "/"),
        indent,
        placeholders,
        ...(options.engine && { engine: options.engine }),
        languages,
    };
    fs.mkdirSync(target, { recursive: true });
    fs.writeFileSync(
        configPath,
        `# app: what the translator is told. "description" completes the sentence "<name> is ...". Say what the app does and for whom:
#      this improves every translation. "keep" lists names that are never translated, "rules" extra instructions.
# placeholders: single {name} | double {{name}} | icu {n, plural, ...} | percent %s %(name)s %{name}
# engine: claude | codex | opencode | antigravity
# All options: https://github.com/Tomato6966/claude-code-i18n-application-translation#configuration
${stringify(config, { lineWidth: 120 })}`
    );
    const ignore = path.join(target, ".gitignore");
    if (!fs.existsSync(ignore)) fs.writeFileSync(ignore, ".runs/\n");
    return { configPath, source, languages: codes, existing: [...found.keys()], placeholders };
}
