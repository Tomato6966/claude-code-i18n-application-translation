#!/usr/bin/env bun
import path from "node:path";
import { parseArgs } from "node:util";
import { isUpToDate, writeLanguage } from "./build";
import { applySuggestions, readSuggestions } from "./apply";
import { findConfig, loadConfig } from "./config";
import { startDashboard } from "./dashboard/server";
import { readFeedback } from "./feedback";
import { loadSource, loadTranslations, statusOf } from "./format";
import { importLanguages } from "./import";
import { writeConfig } from "./init";
import { keyToFile } from "./keys";
import { writeLock } from "./lockfile";
import { runAll, runNext, runQueue } from "./orchestrate";
import { checkSourceText, checkText } from "./syntax";
import { askWith } from "./translate/engines";
import { loadGuide } from "./translate/glossary";
import { learn } from "./translate/learn";
import { runTranslate } from "./translate/run";
import type { EntryStatus, Issue, SourceEntry, TranslationConfig } from "./types";

const USAGE = `Usage: <command> [language] [options]
  init   [--locales <folder>] [--languages de,fr] [--source en]   connect the app in this folder
  dashboard [--port 4848]  read, correct and comment the translations in the browser
  learn  [--force]         let the model group the texts and list the words that need a fixed translation
  status [lang]            how much is translated
  check  [lang] [--strict] check all texts and the JSON files
  build  [lang]            write the JSON files from YAML
  import [lang]            read hand-edited JSON files into YAML
  apply  <file>            take accepted suggestions of the dashboard into YAML
  translate <lang> ...     translate missing and outdated texts of one language
  queue                    languages that still have open texts
  next   [lang]            one run: translate the next open language
  all    [--workers <n>]   run \`next\` until every language is done; --limit <n> stops after n languages
Translating: --engine claude|codex|opencode|antigravity, --model <id>, --guide-model <id>
Options for all commands:
  --config <file>          default: i18n/translations.config.yml or translations.config.yml here or in a parent folder
  --output <folder>        folder of the JSON files (default: \`output\` in translations.config.yml)
  --lock <file>            also write checksums of the JSON files, for tests in a host project`;

const MAX_PRINTED = 60;
const STATUSES: EntryStatus[] = ["missing", "outdated", "imported", "machine", "reviewed"];

const codesFor = (config: TranslationConfig, code?: string): string[] => (code ? [code] : Object.keys(config.languages));

function countStatuses(
    config: TranslationConfig,
    source: Map<string, SourceEntry>,
    code: string
): Record<EntryStatus, number> & { total: number } {
    const translations = loadTranslations(config, code);
    const result = { total: source.size, missing: 0, outdated: 0, imported: 0, machine: 0, reviewed: 0 };
    for (const [key, entry] of source) result[statusOf(entry, translations.get(key))]++;
    return result;
}

function status(config: TranslationConfig, code?: string): number {
    const source = loadSource(config);
    const columns = ["total", ...STATUSES] as const;
    console.log(["language", ...columns].map(name => name.padEnd(9)).join(" "));
    for (const language of codesFor(config, code)) {
        if (language === config.source) {
            if (code) console.log(`${language} is the source language: ${source.size} entries`);
            continue;
        }
        if (config.languages[language]!.variantOf) {
            console.log(`${language.padEnd(9)} built from ${config.source} with its own spelling`);
            continue;
        }
        const numbers = countStatuses(config, source, language);
        console.log([language, ...columns.map(name => String(numbers[name]))].map(cell => cell.padEnd(9)).join(" "));
    }
    return 0;
}

interface Finding extends Issue {
    file: string;
}

function findingsFor(config: TranslationConfig, source: Map<string, SourceEntry>, code: string): Finding[] {
    const at = (issue: Issue): Finding => ({ ...issue, file: `languages/${code}/${keyToFile(issue.key).file}` });
    if (code === config.source) return [...source].flatMap(([key, entry]) => checkSourceText(config, key, entry)).map(at);
    if (config.languages[code]!.variantOf) return [];

    const guide = loadGuide(config, code);
    const findings: Finding[] = [];
    for (const [key, translation] of loadTranslations(config, code)) {
        const entry = source.get(key);
        if (!entry) findings.push(at({ key, code: "orphan", level: "warning", message: "has no English entry, delete it" }));
        else {
            // An outdated text was not made from this English text, so style differences say nothing about it.
            const outdated = statusOf(entry, translation) === "outdated";
            const issues = checkText(config, key, entry, translation.value, code);
            for (const message of guide.lint(translation.value))
                issues.push({ key, code: "wording", level: "warning", message });
            findings.push(...issues.filter(issue => !outdated || issue.level === "error").map(at));
        }
    }
    return findings;
}

/** A message when the JSON file is not what `build` would write. */
function staleOutput(config: TranslationConfig, code: string): string | undefined {
    if (isUpToDate(config, code)) return undefined;
    const name = config.languages[code]!.file;
    return `${name} differs from the YAML. Run \`build\` if you edited the YAML, or \`import\` if you edited ${name}.`;
}

// Not Map.groupBy: a host project may compile with an older `lib`.
function groupBy<T>(items: T[], keyOf: (item: T) => string): Map<string, T[]> {
    const groups = new Map<string, T[]>();
    for (const item of items) {
        const group = groups.get(keyOf(item));
        if (group) group.push(item);
        else groups.set(keyOf(item), [item]);
    }
    return groups;
}

function printFindings(findings: Finding[]): void {
    const sorted = [...findings].sort((a, b) => (a.level === b.level ? 0 : a.level === "error" ? -1 : 1));
    const byFile = groupBy(sorted.slice(0, MAX_PRINTED), finding => finding.file);
    for (const [file, list] of byFile) {
        console.log(file);
        for (const { level, code, key, message } of list) console.log(`  ${level} [${code}] ${key}: ${message}`);
    }
    if (findings.length > MAX_PRINTED) console.log(`... and ${findings.length - MAX_PRINTED} more`);

    for (const level of ["error", "warning"] as const) {
        const byCode = groupBy(
            findings.filter(finding => finding.level === level),
            finding => finding.code
        );
        if (byCode.size)
            console.log(`${level}s by rule: ${[...byCode].map(([code, list]) => `${code} ${list.length}`).join(", ")}`);
    }
}

function check(config: TranslationConfig, code: string | undefined, strict: boolean): number {
    const source = loadSource(config);
    const findings: Finding[] = [];
    const stale: string[] = [];
    for (const language of codesFor(config, code)) {
        findings.push(...findingsFor(config, source, language));
        const message = staleOutput(config, language);
        if (message) stale.push(message);
    }
    printFindings(findings);
    for (const message of stale) console.log(`error: ${message}`);

    for (const language of codesFor(config, code)) {
        if (language === config.source || config.languages[language]!.variantOf) continue;
        const { missing, outdated } = countStatuses(config, source, language);
        if (missing || outdated) console.log(`${language}: ${missing} missing, ${outdated} outdated`);
        const comments = Object.keys(readFeedback(config, language)).length;
        if (comments) console.log(`${language}: comments for the next run: ${comments}`);
    }
    const errors = findings.filter(finding => finding.level === "error").length + stale.length;
    const warnings = findings.filter(finding => finding.level === "warning").length;
    console.log(`Total: ${errors} errors, ${warnings} warnings`);
    return errors || (strict && warnings) ? 1 : 0;
}

function build(config: TranslationConfig, code?: string): number {
    for (const language of codesFor(config, code)) {
        const written = writeLanguage(config, language);
        console.log(`${config.languages[language]!.file}: ${written ? "written" : "up to date"}`);
    }
    return 0;
}

function runImport(config: TranslationConfig, code?: string): number {
    for (const result of importLanguages(config, code)) {
        const { added, changed, removed, skipped, files } = result;
        console.log(
            `${result.code}: ${added} added, ${changed} changed, ${removed} removed, ${files.length} YAML files touched`
        );
        if (skipped) console.log(`  ${skipped} keys have no English entry and were skipped; import English first`);
    }
    return 0;
}

function apply(config: TranslationConfig, file: string): number {
    const { applied, skipped } = applySuggestions(config, readSuggestions(file));
    console.log(`${applied} suggestions taken over, ${skipped.length} skipped`);
    for (const { language, key, reason } of skipped) console.log(`  ${language} ${key}: ${reason}`);
    return 0;
}

function init(args: string[], configFile: string | undefined): number {
    if (configFile) throw new Error("init writes i18n/translations.config.yml; --config is for the other commands");
    const { values } = parseArgs({
        args,
        options: {
            locales: { type: "string" },
            source: { type: "string" },
            languages: { type: "string" },
            name: { type: "string" },
            engine: { type: "string" },
        },
    });
    const languages = values.languages?.split(",").map(code => code.trim()).filter(Boolean);
    const result = writeConfig({ ...values, languages, cwd: process.cwd() });
    const config = loadConfig(result.configPath);
    for (const code of [result.source, ...result.existing.filter(code => code !== result.source)]) runImport(config, code);
    console.log(`\nWrote ${path.relative(process.cwd(), result.configPath)}: ${result.languages.join(", ")}, placeholders "${result.placeholders}"`);
    console.log("Next: describe the app under `app` in that file, then run `all`.");
    return 0;
}

async function runLearn(config: TranslationConfig, args: string[]): Promise<number> {
    const { values } = parseArgs({
        args,
        options: { force: { type: "boolean", default: false }, engine: { type: "string" }, model: { type: "string" } },
    });
    const { groups, terms, cost } = await learn(config, askWith(config, "guide", values), values.force);
    console.log(`${groups} groups, ${terms} terms. List price $${cost.toFixed(2)}. Read languages/_groups.yml and _terms.yml.`);
    return 0;
}

/** Runs until it is stopped with Ctrl+C. */
async function dashboard(config: TranslationConfig, configPath: string, args: string[]): Promise<number> {
    const { values } = parseArgs({ args, options: { port: { type: "string", default: "4848" } } });
    const server = startDashboard(() => loadConfig(configPath, config.outputDir), Number(values.port));
    console.log(`Dashboard: ${server.url}\nStop with Ctrl+C`);
    return new Promise(() => {});
}

/** Takes `--name value` out of the arguments, wherever it stands. */
function takeOption(args: string[], name: string): string | undefined {
    const index = args.indexOf(`--${name}`);
    if (index === -1) return undefined;
    const [, value] = args.splice(index, 2);
    if (!value || value.startsWith("--")) throw new Error(`--${name} needs a value`);
    return value;
}

export async function run(argv: string[], configPath?: string): Promise<number> {
    const [command, ...args] = argv;
    try {
        const output = takeOption(args, "output");
        const lock = takeOption(args, "lock");
        const configFile = takeOption(args, "config") ?? configPath;
        if (command === "init") return init(args, configFile);
        if (!command || command === "help" || command === "--help") {
            console.log(USAGE);
            return command ? 0 : 2;
        }
        const found = configFile ?? findConfig();
        const config = loadConfig(found, output);
        if (command === "dashboard") return await dashboard(config, found, args);
        if (command === "learn") return await runLearn(config, args);
        const passOn = [...(lock ? ["--lock", lock] : [])];

        if (command === "translate") return await runTranslate(config, args);
        if (command === "queue") return await runQueue(config, args);
        if (command === "next") return await runNext(config, [...args, ...passOn]);
        if (command === "all") {
            const self = [import.meta.filename];
            const shared = ["--config", path.resolve(found), ...(output ? ["--output", output] : [])];
            return await runAll(config, [...args, ...passOn], self, shared);
        }
        if (command === "apply" && args.length === 1) return apply(config, args[0]!);

        const strict = command === "check" && args.includes("--strict");
        const rest = args.filter(arg => !(strict && arg === "--strict"));
        const commands = { status, check, build, import: runImport };
        if (!Object.hasOwn(commands, command) || rest.length > 1) {
            console.error(USAGE);
            return 2;
        }
        const [code] = rest;
        if (code !== undefined && !Object.hasOwn(config.languages, code)) {
            console.error(`Unknown language "${code}". Known: ${Object.keys(config.languages).join(", ")}\n${USAGE}`);
            return 2;
        }
        if (command === "check") return check(config, code, strict);
        const exit = commands[command as "status" | "build" | "import"](config, code);
        if (command === "build" && lock) writeLock(config, lock);
        return exit;
    } catch (error) {
        console.error(error instanceof Error ? error.message : error);
        // `all` must not start a language again and again that ends with an unexpected error.
        return command === "next" ? 2 : 1;
    }
}

if (import.meta.main) process.exitCode = await run(process.argv.slice(2));
