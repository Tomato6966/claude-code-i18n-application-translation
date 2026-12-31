// Works through the languages, one language per run, and says when nothing is left to do.
//
//   queue   which languages still have open texts
//   next    one run: takes the next open language, translates it, builds its JSON file, ends
//   all     starts `next` again and again until the queue is empty
//
// Every command ends with a line `QUEUE {...}`. `"done": true` in it is the only sign that everything is finished.

import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";

import { writeLanguage } from "./build";
import { translatedCodes } from "./config";
import { fingerprint, loadSource, loadTranslations, statusOf } from "./format";
import { readFeedback } from "./feedback";
import { writeLock } from "./lockfile";
import { checkText } from "./syntax";
import { ModelUnavailableError } from "./translate/claudeCli";
import type { AskModel } from "./translate/claudeCli";
import { askWith } from "./translate/engines";
import { hasGuide } from "./translate/glossary";
import { writeGuide } from "./translate/guide";
import { hasTerms, learn } from "./translate/learn";
import { translateLanguage } from "./translate/run";
import type { SourceEntry, TranslationConfig } from "./types";

/** The run ended early because the model cannot be reached, for example at the plan's usage limit. */
export const EXIT_STOPPED = 3;

export interface Queue {
    /** Languages with open texts, in the order of the config file. */
    open: { language: string; texts: number }[];
    /** Languages another process works on right now. */
    running: string[];
    /** Languages whose open texts all failed in the last run. They need a look; `next <language>` tries again. */
    stuck: { language: string; texts: number }[];
    done: boolean;
}

type Failed = Record<string, string>;

const runsDir = (config: TranslationConfig) => path.join(config.dir, ".runs");
const claimFile = (config: TranslationConfig, code: string) => path.join(runsDir(config), `${code}.lock`);
const failedFile = (config: TranslationConfig, code: string) => path.join(runsDir(config), `${code}.failed.json`);

const isAlive = (pid: number): boolean => {
    try {
        process.kill(pid, 0);
        return true;
    } catch (error) {
        // EPERM: the process exists but belongs to someone else.
        return (error as NodeJS.ErrnoException).code === "EPERM";
    }
};

const claimedBy = (config: TranslationConfig, code: string): number | undefined => {
    const file = claimFile(config, code);
    if (!fs.existsSync(file)) return undefined;
    const pid = Number(fs.readFileSync(file, "utf8"));
    return pid && isAlive(pid) ? pid : undefined;
};

/** True while a run works on the language. */
export const isRunning = (config: TranslationConfig, code: string): boolean => claimedBy(config, code) !== undefined;

/** Reserves a language for this process, so two runs never work on the same one. */
export function claim(config: TranslationConfig, code: string): boolean {
    if (claimedBy(config, code) !== undefined) return false;
    fs.mkdirSync(runsDir(config), { recursive: true });
    const file = claimFile(config, code);
    // Left behind by a run that was killed.
    fs.rmSync(file, { force: true });
    try {
        fs.writeFileSync(file, String(process.pid), { flag: "wx" });
        return true;
    } catch {
        return false;
    }
}

export const release = (config: TranslationConfig, code: string): void =>
    fs.rmSync(claimFile(config, code), { force: true });

function openKeys(config: TranslationConfig, source: Map<string, SourceEntry>, code: string, imported: boolean): string[] {
    const translations = loadTranslations(config, code);
    const open = new Set<string>(["missing", "outdated", ...(imported ? ["imported"] : [])]);
    const feedback = readFeedback(config, code);
    return [...source]
        .filter(([key, entry]) => Object.hasOwn(feedback, key) || open.has(statusOf(entry, translations.get(key))))
        .map(([key]) => key);
}

const readFailed = (config: TranslationConfig, code: string): Failed => {
    const file = failedFile(config, code);
    return fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, "utf8")) as Failed) : {};
};

export function readQueue(config: TranslationConfig, imported = false): Queue {
    const source = loadSource(config);
    const queue: Queue = { open: [], running: [], stuck: [], done: false };
    for (const language of translatedCodes(config)) {
        if (claimedBy(config, language) !== undefined) {
            queue.running.push(language);
            continue;
        }
        const keys = openKeys(config, source, language, imported);
        if (!keys.length) continue;
        const failed = readFailed(config, language);
        const stuck = keys.every(key => failed[key] === fingerprint(source.get(key)!.text));
        queue[stuck ? "stuck" : "open"].push({ language, texts: keys.length });
    }
    queue.done = !queue.open.length && !queue.running.length;
    return queue;
}

const printQueue = (queue: Queue) => {
    if (queue.stuck.length)
        console.log(`Needs a look: ${queue.stuck.map(({ language, texts }) => `${language} (${texts})`).join(", ")}`);
    console.log(`QUEUE ${JSON.stringify(queue)}`);
};

const OPTIONS = {
    imported: { type: "boolean", default: false },
    parallel: { type: "string", default: "4" },
    engine: { type: "string" },
    model: { type: "string" },
    effort: { type: "string", default: "medium" },
    "guide-model": { type: "string" },
    lock: { type: "string" },
} as const;

export interface RunOptions {
    imported: boolean;
    parallel: number;
    ask: AskModel;
    askGuide: AskModel;
}

export interface RunSummary {
    language: string;
    translated: number;
    /** Texts that are still open or break a rule. */
    failed: number;
    cost: number;
    stopped?: string;
}

/** Everything that has to happen for one language. */
export async function runLanguage(config: TranslationConfig, code: string, options: RunOptions): Promise<RunSummary> {
    const summary: RunSummary = { language: code, translated: 0, failed: 0, cost: 0 };
    try {
        if (!hasTerms(config)) {
            console.log("Reading the source texts: which belong together, which words need one fixed translation");
            summary.cost += (await learn(config, options.askGuide)).cost;
        }
        if (!hasGuide(config, code)) {
            console.log(`${config.languages[code]!.name}: writing the style guide and the fixed terms`);
            summary.cost += await writeGuide(config, code, options.askGuide);
        }
    } catch (error) {
        if (!(error instanceof ModelUnavailableError)) throw error;
        return { ...summary, stopped: error.message };
    }

    const common = { parallel: options.parallel, review: true, ask: options.ask };
    let main = await translateLanguage(config, code, { ...common, imported: options.imported });
    summary.translated = main.results.length;
    summary.cost += main.cost;
    if (main.failed.length && !main.stopped) {
        // A call can fail by chance; only what fails twice is reported.
        main = await translateLanguage(config, code, { ...common, imported: options.imported });
        summary.translated += main.results.length;
        summary.cost += main.cost;
    }
    if (main.stopped) summary.stopped = main.stopped;
    // A second look at texts that were accepted with remarks, now that the rest of the language is there.
    else if (main.results.some(result => result.remarks.length)) {
        const repair = await translateLanguage(config, code, { ...common, fix: true });
        summary.cost += repair.cost;
        if (repair.stopped) summary.stopped = repair.stopped;
    }

    const source = loadSource(config);
    const translations = loadTranslations(config, code);
    const left = openKeys(config, source, code, options.imported);
    const broken = [...translations].filter(([key, { value }]) => {
        const entry = source.get(key);
        return entry && checkText(config, key, entry, value, code).some(issue => issue.level === "error");
    });
    summary.failed = left.length + broken.length;
    fs.mkdirSync(runsDir(config), { recursive: true });
    // After an early stop the open texts were not tried, so they are not failures.
    const failed: Failed = summary.stopped
        ? {}
        : Object.fromEntries(left.map(key => [key, fingerprint(source.get(key)!.text)]));
    fs.writeFileSync(failedFile(config, code), JSON.stringify(failed));
    writeLanguage(config, code);
    return summary;
}

export async function runQueue(config: TranslationConfig, args: string[]): Promise<number> {
    const { values } = parseArgs({ args, options: OPTIONS });
    const queue = readQueue(config, values.imported);
    for (const { language, texts } of queue.open) console.log(`${language}: ${texts} open`);
    printQueue(queue);
    return 0;
}

export async function runNext(config: TranslationConfig, args: string[]): Promise<number> {
    const { values, positionals } = parseArgs({ args, options: OPTIONS, allowPositionals: true });
    const [wanted] = positionals;
    if (positionals.length > 1 || (wanted && !translatedCodes(config).includes(wanted))) {
        console.error(`next [language]. Languages: ${translatedCodes(config).join(", ")}`);
        return 2;
    }
    const candidates = wanted ? [wanted] : readQueue(config, values.imported).open.map(({ language }) => language);
    const code = candidates.find(candidate => claim(config, candidate));
    let exit = 0;
    if (!code) console.log(wanted ? `Another run works on ${wanted}` : "No open language to start");
    else {
        try {
            const summary = await runLanguage(config, code, {
                imported: values.imported,
                parallel: Number(values.parallel),
                ask: askWith(config, "text", values),
                askGuide: askWith(config, "guide", { engine: values.engine, model: values["guide-model"] }),
            });
            console.log(`RUN ${JSON.stringify(summary)}`);
            if (summary.stopped) exit = EXIT_STOPPED;
            else if (summary.failed) exit = 1;
        } finally {
            release(config, code);
        }
    }
    const queue = readQueue(config, values.imported);
    // The last run writes it; earlier ones would only overwrite each other.
    if (values.lock && !queue.running.length) writeLock(config, values.lock);
    printQueue(queue);
    return exit;
}

/** Starts `next` in its own process per language, `--workers` of them side by side. */
export async function runAll(config: TranslationConfig, args: string[], self: string[], shared: string[]): Promise<number> {
    const { values } = parseArgs({
        args,
        options: { ...OPTIONS, workers: { type: "string", default: "2" }, limit: { type: "string" } },
    });
    const { workers, limit, ...rest } = values;
    let left = limit ? Number(limit) : Infinity;
    const passOn = Object.entries(rest).flatMap(([name, value]) =>
        value === true ? [`--${name}`] : typeof value === "string" ? [`--${name}`, value] : []
    );
    let stopped = false;
    let failed = false;
    // Once, before the workers start: otherwise each of them would do it.
    if (!hasTerms(config) && readQueue(config, values.imported).open.length) {
        const askGuide = askWith(config, "guide", { engine: values.engine, model: values["guide-model"] });
        try {
            console.log("Reading the source texts: which belong together, which words need one fixed translation");
            await learn(config, askGuide);
        } catch (error) {
            if (!(error instanceof ModelUnavailableError)) throw error;
            console.error(error.message);
            stopped = true;
        }
    }
    const worker = async () => {
        while (!stopped && left > 0 && readQueue(config, values.imported).open.length) {
            left--;
            const exit = await new Promise<number>(resolve => {
                const child = spawn(process.execPath, [...self, "next", ...passOn, ...shared], { stdio: "inherit" });
                child.on("error", () => resolve(2));
                child.on("close", status => resolve(status ?? 2));
            });
            if (exit === EXIT_STOPPED || exit === 2) stopped = true;
            if (exit) failed = true;
        }
    };
    await Promise.all(Array.from({ length: Math.max(1, Number(workers)) }, worker));
    if (values.lock) writeLock(config, values.lock);
    printQueue(readQueue(config, values.imported));
    if (stopped) console.error("Stopped early. Run the same command again to continue where it ended.");
    return stopped ? EXIT_STOPPED : failed ? 1 : 0;
}
