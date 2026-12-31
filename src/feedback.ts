// What people want changed in a translation. The next run reads it, translates the text again and removes the entry.

import fs from "node:fs";
import path from "node:path";
import { languageDir } from "./format";
import type { TranslationConfig } from "./types";

/** Key -> what should change, in the words of the person. */
export type Feedback = Record<string, string>;

const feedbackFile = (config: TranslationConfig, code: string) => path.join(languageDir(config, code), "_feedback.json");

export function readFeedback(config: TranslationConfig, code: string): Feedback {
    const file = feedbackFile(config, code);
    return fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, "utf8")) as Feedback) : {};
}

function writeFeedback(config: TranslationConfig, code: string, feedback: Feedback): void {
    const file = feedbackFile(config, code);
    if (!Object.keys(feedback).length) return fs.rmSync(file, { force: true });
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `${JSON.stringify(feedback, null, 2)}\n`);
}

/** An empty comment removes the entry. */
export function setFeedback(config: TranslationConfig, code: string, key: string, comment: string): void {
    const { [key]: _, ...rest } = readFeedback(config, code);
    writeFeedback(config, code, comment.trim() ? { ...rest, [key]: comment.trim() } : rest);
}

/** Removes entries that were answered. A comment that was changed meanwhile stays. */
export function clearFeedback(config: TranslationConfig, code: string, keys: string[], answered: Feedback): void {
    const current = readFeedback(config, code);
    const done = keys.filter(key => Object.hasOwn(current, key) && current[key] === answered[key]);
    if (!done.length) return;
    writeFeedback(config, code, Object.fromEntries(Object.entries(current).filter(([key]) => !done.includes(key))));
}
