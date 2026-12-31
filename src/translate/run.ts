import { writeFileSync } from "node:fs";
import { parseArgs } from "node:util";

import {
    fingerprint,
    keyToFile,
    loadSource,
    loadTranslations,
    saveTranslations,
    statusOf,
    translatedCodes,
} from "../../index.ts";
import type { SourceEntry, TextRules, TranslationConfig, TranslationEntry } from "../../index.ts";
import { clearFeedback, readFeedback } from "../feedback.ts";
import { checkText, lengthLimit } from "../syntax.ts";
import { ModelUnavailableError } from "./claudeCli.ts";
import type { AskModel } from "./claudeCli.ts";
import { askWith } from "./engines.ts";
import { loadGuide } from "./glossary.ts";
import type { LanguageGuide } from "./glossary.ts";
import { groupOf, readGroups } from "./learn.ts";
import type { Groups } from "./learn.ts";
import { ANSWER_SCHEMA, reviewSystem, translateSystem } from "./prompt.ts";
import type { PromptItem } from "./prompt.ts";

const MAX_BATCH_ENTRIES = 40;
const MAX_BATCH_CHARS = 5_000;
const MAX_ATTEMPTS = 3;

const USAGE = `translate <language> [options]
  Translates texts that are missing or whose English text has changed. One language per call.
  --imported        also replace texts taken over from the old JSON files
  --fix             also redo machine translations that break a check or a fixed term
  --only <prefix>   only keys that start with this prefix (can be repeated)
  --limit <n>       stop after about n texts
  --parallel <n>    calls at the same time (default 4)
  --engine <name>   claude, codex, opencode or antigravity (default: the one in the config)
  --model <id>      default: a small, cheap model of the engine
  --effort <level>  default medium
  --no-review       skip the second, editing pass
  --report <file>   write all results with open remarks as JSON
  --dry-run         show what would be translated`;

export interface TranslateResult {
    key: string;
    value: string;
    /** Changed by the editing pass. */
    edited: boolean;
    remarks: string[];
}

export interface BatchOutcome {
    done: TranslateResult[];
    /** Texts without a usable translation; the old one stays. */
    failed: { key: string; remarks: string[] }[];
    cost: number;
}

type Entry = [key: string, source: SourceEntry];

/**
 * Keeps texts of one file together and fills up small files with their neighbours. Files of one group (see learn.ts)
 * count as neighbours wherever they are.
 */
export function makeBatches(entries: Entry[], groups: Groups = {}): Entry[][] {
    const files = new Map<string, Entry[]>();
    for (const entry of entries) {
        const { file } = keyToFile(entry[0]);
        files.set(file, [...(files.get(file) ?? []), entry]);
    }
    const batches: Entry[][] = [];
    let current: Entry[] = [];
    let chars = 0;
    const flush = () => {
        if (current.length) batches.push(current);
        current = [];
        chars = 0;
    };
    const area = (entry: Entry | undefined) => {
        if (!entry) return undefined;
        const { file } = keyToFile(entry[0]);
        const group = groupOf(groups, file);
        return group === undefined ? file.split("/").slice(0, -1).join("/") : `group:${group}`;
    };
    // Members of a group move up to its first file; everything else keeps its order.
    const byArea = new Map<string, Entry[][]>();
    for (const file of files.values()) {
        const name = area(file[0])!;
        byArea.set(name, [...(byArea.get(name) ?? []), file]);
    }

    for (const file of [...byArea.values()].flat()) {
        const size = file.reduce((sum, [, source]) => sum + source.text.length, 0);
        const fits = current.length + file.length <= MAX_BATCH_ENTRIES && chars + size <= MAX_BATCH_CHARS;
        if (!fits || area(current[0]) !== area(file[0])) flush();
        // Even parts: 42 texts become 21 + 21, not 40 + 2 without context.
        const parts = Math.max(Math.ceil(file.length / MAX_BATCH_ENTRIES), Math.ceil(size / MAX_BATCH_CHARS));
        const partLength = Math.ceil(file.length / parts);
        for (const [index, entry] of file.entries()) {
            const partEnds = parts > 1 && index > 0 && index % partLength === 0;
            if (partEnds || (chars && chars + entry[1].text.length > MAX_BATCH_CHARS)) flush();
            current.push(entry);
            chars += entry[1].text.length;
        }
    }
    flush();
    return batches;
}

const readAnswer = (data: unknown): Map<number, string> => {
    const list = (data as { translations?: { id: number; value: string }[] })?.translations ?? [];
    return new Map(list.map(({ id, value }) => [id, value]));
};

/** The bot joins texts with outer spaces to others; models tend to trim them, so they are taken from the English text. */
const keepOuterSpace = (en: string, value: string) => {
    const lead = en.match(/^\s*/)![0];
    const trail = en.match(/\s*$/)![0];
    return en.trim() && value.trim() ? lead + value.trim() + trail : value;
};

export async function translateBatch(
    batch: Entry[],
    options: {
        name: string;
        /** Language code: it decides which plural forms are needed. */
        code?: string;
        /** What the app is and how its texts look. */
        rules: TextRules;
        /** What the texts of this batch are for. */
        context?: string;
        guide: LanguageGuide;
        ask: AskModel;
        review: boolean;
        /** Translations that break a rule: they start like a rejected answer. */
        broken?: Map<string, string>;
        /** Translations of an older English text, shown as a starting point. */
        earlier?: Map<string, string>;
        /** What a person wants changed. */
        feedback?: Record<string, string>;
    }
): Promise<BatchOutcome> {
    const { name, rules, guide, ask, review } = options;
    let cost = 0;

    const remarksFor = ([key, source]: Entry, value: string) => {
        const issues = checkText(rules, key, source, value, options.code);
        return {
            errors: issues.filter(issue => issue.level === "error").map(issue => issue.message),
            warnings: [
                ...issues.filter(issue => issue.level === "warning").map(issue => issue.message),
                ...guide.lint(value),
            ],
        };
    };
    const request = async (system: string, items: PromptItem[]) => {
        const list = JSON.stringify(items, null, 1);
        const prompt = options.context ? `What these texts are for: ${options.context}\n\n${list}` : list;
        const answer = await ask({ system, prompt, schema: ANSWER_SCHEMA });
        cost += answer.cost;
        return readAnswer(answer.data);
    };
    const item = (id: number): PromptItem => {
        const [key, source] = batch[id]!;
        const { text, note, vars } = source;
        const limit = lengthLimit(rules, key, source);
        const earlier = options.earlier?.get(key);
        return {
            ...{ id, key, en: text },
            ...(note && { note }),
            ...(vars && { vars }),
            ...(limit && { max: limit }),
            ...(earlier && { earlier }),
        };
    };

    type Draft = { value: string; errors: string[]; warnings: string[] };
    const best = new Map<number, Draft>();
    const lastProblems = new Map<number, string[]>();
    const better = (a: Draft, b: Draft | undefined) =>
        !b ||
        a.errors.length < b.errors.length ||
        (a.errors.length === b.errors.length && a.warnings.length < b.warnings.length);

    const wishFor = (id: number) => options.feedback?.[batch[id]![0]];

    // Existing translations that need a fix start like a rejected answer: with their problems.
    let open = batch.map((entry, id) => {
        const translation = options.broken?.get(entry[0]);
        if (translation === undefined) return item(id);
        const { errors, warnings } = remarksFor(entry, translation);
        const wish = wishFor(id);
        return {
            ...item(id),
            translation,
            problems: [...(wish ? [`a person asked for this change: ${wish}`] : []), ...errors, ...warnings],
        };
    });
    for (let attempt = 1; attempt <= MAX_ATTEMPTS && open.length; attempt++) {
        const answers = await request(translateSystem(rules, name, guide), open);
        const next: PromptItem[] = [];
        for (const { id } of open) {
            const answer = answers.get(id);
            if (answer === undefined) {
                next.push(item(id));
                lastProblems.set(id, ["no answer for this text"]);
                continue;
            }
            const value = keepOuterSpace(batch[id]![1].text, answer);
            const draft = { value, ...remarksFor(batch[id]!, value) };
            const wish = wishFor(id);
            // The same text again is no answer to a comment. Without this the comment would be lost.
            if (wish && value === options.broken?.get(batch[id]![0]))
                draft.errors.push(`you returned the old text; a person asked for this change: ${wish}`);
            if (better(draft, best.get(id))) best.set(id, draft);
            const problems = [...draft.errors, ...draft.warnings];
            if (problems.length) next.push({ ...item(id), translation: value, problems });
        }
        open = next;
    }

    const edited = new Set<number>();
    const usable = [...best].filter(([, draft]) => !draft.errors.length);
    if (review && usable.length) {
        const answers = await request(
            reviewSystem(rules, name, guide),
            usable.map(([id, { value }]) => ({ ...item(id), translation: value }))
        );
        for (const [id, answer] of answers) {
            const before = best.get(id);
            if (!before || before.errors.length) continue;
            const value = keepOuterSpace(batch[id]![1].text, answer);
            const draft = { value, ...remarksFor(batch[id]!, value) };
            // The editor may improve wording but never add a problem the checks can see.
            const undoesWish = wishFor(id) && value === options.broken?.get(batch[id]![0]);
            if (value === before.value || undoesWish || draft.errors.length || draft.warnings.length > before.warnings.length) continue;
            best.set(id, draft);
            edited.add(id);
        }
    }

    const outcome: BatchOutcome = { done: [], failed: [], cost };
    batch.forEach(([key], id) => {
        const draft = best.get(id);
        if (draft && !draft.errors.length)
            outcome.done.push({ key, value: draft.value, edited: edited.has(id), remarks: draft.warnings });
        else outcome.failed.push({ key, remarks: draft?.errors ?? lastProblems.get(id) ?? [] });
    });
    return outcome;
}

export interface LanguageRun {
    /** Also replace texts taken over from the old JSON files. */
    imported?: boolean;
    /** Also redo machine translations that break a check or a fixed term. */
    fix?: boolean;
    only?: string[];
    limit?: number;
    parallel: number;
    review: boolean;
    dryRun?: boolean;
    report?: string;
    ask: AskModel;
    log?: (line: string) => void;
}

export interface LanguageResult {
    total: number;
    results: TranslateResult[];
    failed: BatchOutcome["failed"];
    cost: number;
    /** Why the run ended early; the same call continues it later. */
    stopped?: string;
}

export async function translateLanguage(config: TranslationConfig, code: string, run: LanguageRun): Promise<LanguageResult> {
    const { name } = config.languages[code]!;
    const log = run.log ?? console.log;
    const source = loadSource(config);
    const translations = loadTranslations(config, code);
    const wanted = new Set<string>(["missing", "outdated", ...(run.imported ? ["imported"] : [])]);
    const guide = loadGuide(config, code);

    const groups = readGroups(config);
    const feedback = readFeedback(config, code);
    const broken = new Map<string, string>();
    const earlier = new Map<string, string>();
    for (const [key, entry] of source) {
        const translation = translations.get(key);
        if (!translation) continue;
        const status = statusOf(entry, translation);
        if (feedback[key]) {
            broken.set(key, translation.value);
            continue;
        }
        if (status === "outdated") earlier.set(key, translation.value);
        if (!run.fix || status !== "machine") continue;
        if (checkText(config, key, entry, translation.value, code).length || guide.lint(translation.value).length)
            broken.set(key, translation.value);
    }
    const pending = [...source]
        .filter(([key, entry]) => broken.has(key) || wanted.has(statusOf(entry, translations.get(key))))
        .filter(([key]) => !run.only?.length || run.only.some(prefix => key.startsWith(prefix)));
    const batches = makeBatches(run.limit ? pending.slice(0, run.limit) : pending, groups);
    const total = batches.reduce((sum, batch) => sum + batch.length, 0);
    log(`${name}: ${total} texts in ${batches.length} batches`);

    const result: LanguageResult = { total, results: [], failed: [], cost: 0 };
    if (run.dryRun || !total) return result;

    let finished = 0;
    const worker = async () => {
        for (let batch = batches.shift(); batch && !result.stopped; batch = batches.shift()) {
            try {
                const outcome = await translateBatch(batch, {
                    ...{ name, code, guide, ask: run.ask, review: run.review, broken, earlier, feedback },
                    rules: config,
                    context: groups[groupOf(groups, keyToFile(batch[0]![0]).file) ?? ""]?.context,
                });
                result.cost += outcome.cost;
                result.results.push(...outcome.done);
                result.failed.push(...outcome.failed);
                // Saved after every batch: an interrupted run continues where it stopped. Read again first, because
                // somebody may have corrected other texts in the dashboard meanwhile.
                const current = loadTranslations(config, code);
                for (const { key, value } of outcome.done) {
                    // A text that changed on disk since the run began was edited by a person: that edit wins.
                    if (current.get(key)?.value !== translations.get(key)?.value) continue;
                    const entry: TranslationEntry = { value, source: fingerprint(source.get(key)!.text), state: "machine" };
                    current.set(key, entry);
                }
                saveTranslations(config, code, current);
                clearFeedback(config, code, outcome.done.map(({ key }) => key), feedback);
            } catch (error) {
                const message = error instanceof Error ? error.message : String(error);
                if (error instanceof ModelUnavailableError) result.stopped = message;
                result.failed.push(...batch.map(([key]) => ({ key, remarks: [message] })));
            }
            finished += batch.length;
            log(`${name} ${finished}/${total}  ${keyToFile(batch[0]![0]).file}  $${result.cost.toFixed(3)}`);
        }
    };
    await Promise.all(Array.from({ length: Math.max(1, run.parallel) }, worker));

    const { results, failed, cost } = result;
    if (run.report) writeFileSync(run.report, `${JSON.stringify({ cost, failed, results }, null, 2)}\n`);
    log(
        `${name}: ${results.length} translated, ${results.filter(item => item.edited).length} improved by the editing pass, ` +
            `${results.filter(item => item.remarks.length).length} with remarks, ${failed.length} failed. List price $${cost.toFixed(2)}.`
    );
    for (const { key, remarks } of failed.slice(0, 20)) log(`  failed ${key}: ${remarks.join("; ")}`);
    if (result.stopped) log(`Stopped: ${result.stopped}\nRun the same command again to continue.`);
    return result;
}

export async function runTranslate(config: TranslationConfig, args: string[]): Promise<number> {
    const { values: flags, positionals } = parseArgs({
        args,
        allowPositionals: true,
        allowNegative: true,
        options: {
            imported: { type: "boolean", default: false },
            fix: { type: "boolean", default: false },
            only: { type: "string", multiple: true, default: [] },
            limit: { type: "string" },
            parallel: { type: "string", default: "4" },
            engine: { type: "string" },
            model: { type: "string" },
            effort: { type: "string", default: "medium" },
            review: { type: "boolean", default: true },
            report: { type: "string" },
            "dry-run": { type: "boolean", default: false },
        },
    });
    const code = positionals[0];
    if (positionals.length !== 1 || !code || !translatedCodes(config).includes(code)) {
        console.error(`${USAGE}\nLanguages: ${translatedCodes(config).join(", ")}`);
        return 2;
    }
    const { failed } = await translateLanguage(config, code, {
        ...{ imported: flags.imported, fix: flags.fix, only: flags.only, review: flags.review, report: flags.report },
        ...(flags.limit && { limit: Number(flags.limit) }),
        parallel: Number(flags.parallel),
        dryRun: flags["dry-run"],
        ask: askWith(config, "text", flags),
    });
    return failed.length ? 1 : 0;
}
