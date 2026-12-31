import fs from "node:fs";
import path from "node:path";
import { parse } from "yaml";
import type { App, EngineName, Markup, Placeholders, TranslationConfig } from "./types";

const CONFIG_NAME = "translations.config.yml";
const OWN_CONFIG = path.resolve(import.meta.dirname, "..", CONFIG_NAME);

/** Looks in the current folder and its parents (also in `i18n/`), then next to this program. */
export function findConfig(cwd: string = process.cwd()): string {
    for (let folder = path.resolve(cwd); ; folder = path.dirname(folder)) {
        for (const place of [path.join(folder, "i18n", CONFIG_NAME), path.join(folder, CONFIG_NAME)])
            if (fs.existsSync(place)) return place;
        if (folder === path.dirname(folder)) break;
    }
    if (fs.existsSync(OWN_CONFIG)) return OWN_CONFIG;
    throw new Error(`No ${CONFIG_NAME} found here. Run \`init\` in the folder of your app to create one.`);
}

const PLACEHOLDERS: readonly string[] = ["single", "double", "icu", "percent"] satisfies Placeholders[];
const MARKUPS: readonly string[] = ["text", "discord"] satisfies Markup[];
export const ENGINES: readonly string[] = ["claude", "codex", "opencode", "antigravity"] satisfies EngineName[];

/** `output` replaces the output folder of the config file: a host project keeps the JSON files in its own tree. */
export function loadConfig(configPath: string = findConfig(), output?: string): TranslationConfig {
    const file = path.resolve(configPath);
    const raw: unknown = parse(fs.readFileSync(file, "utf8"));
    const fail = (message: string): never => {
        throw new Error(`${file}: ${message}`);
    };

    const data = isRecord(raw) ? raw : fail("expected a map with source, output and languages");
    const { source, output: ownOutput, languages } = data;
    if (typeof source !== "string") return fail("`source` must be a language code");
    if (typeof ownOutput !== "string") return fail("`output` must be a folder path");
    if (!isRecord(languages)) return fail("`languages` must be a map");

    const checked: TranslationConfig["languages"] = {};
    for (const [code, language] of Object.entries(languages)) {
        if (!isRecord(language) || typeof language.file !== "string" || typeof language.name !== "string")
            return fail(`language \`${code}\` needs \`file\` and \`name\``);
        const { native, flag, variantOf } = language;
        if (variantOf !== undefined && variantOf !== source)
            return fail(`language \`${code}\` can only be a variant of the source language \`${source}\``);
        checked[code] = {
            file: language.file,
            name: language.name,
            ...(typeof native === "string" && { native }),
            ...(typeof flag === "string" && { flag }),
            ...(language.rtl === true && { rtl: true }),
            ...(variantOf !== undefined && { variantOf: source }),
        };
    }
    if (!checked[source]) fail(`the source language \`${source}\` is not listed under \`languages\``);

    const oneOf = <T extends string>(name: string, allowed: readonly string[], fallback: T): T => {
        const value = data[name] ?? fallback;
        return allowed.includes(value as string) ? (value as T) : fail(`\`${name}\` must be one of ${allowed.join(", ")}`);
    };
    const optionalText = (name: string): string | undefined => {
        const value = data[name];
        return value === undefined || typeof value === "string" ? value : fail(`\`${name}\` must be text`);
    };
    const indent = data.indent ?? 4;
    if (typeof indent !== "number" || !Number.isInteger(indent) || indent < 0 || indent > 10)
        return fail("`indent` must be a number from 0 to 10");

    const dir = path.dirname(file);
    return {
        dir,
        source,
        outputDir: output ? path.resolve(output) : path.resolve(dir, ownOutput),
        languages: checked,
        app: readApp(data.app, fail),
        placeholders: oneOf<Placeholders>("placeholders", PLACEHOLDERS, "single"),
        markup: oneOf<Markup>("markup", MARKUPS, "text"),
        indent,
        engine: oneOf<EngineName>("engine", ENGINES, "claude"),
        model: optionalText("model"),
        guideModel: optionalText("guideModel"),
    };
}

function readApp(value: unknown, fail: (message: string) => never): App {
    const app = value === undefined ? {} : isRecord(value) ? value : fail("`app` must be a map");
    const text = (name: string) => {
        const field = app[name];
        return field === undefined || typeof field === "string" ? field : fail(`\`app.${name}\` must be text`);
    };
    const list = (name: string): string[] => {
        const field = app[name] ?? [];
        return Array.isArray(field) && field.every(item => typeof item === "string")
            ? field
            : fail(`\`app.${name}\` must be a list of texts`);
    };
    const audience = text("audience");
    return {
        name: text("name") ?? "The app",
        description: text("description") ?? "a software product",
        ...(audience && { audience }),
        keep: list("keep"),
        rules: list("rules"),
    };
}

/** Codes of the languages that need a translator: not the source and not its spelling variants. */
export const translatedCodes = (config: TranslationConfig): string[] =>
    Object.keys(config.languages).filter(code => code !== config.source && !config.languages[code]!.variantOf);

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}
