import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";

import { fingerprint } from "../index";
import { claim, readQueue, release, runLanguage } from "../src/orchestrate";
import type { AskModel } from "../src/translate/claudeCli";
import { ModelUnavailableError } from "../src/translate/claudeCli";
import { project, read, write } from "./helpers";

const english = "hello: Hello\nbye: Goodbye\n";
const guide = { "languages/_terms.yml": "hello: a greeting\n", "languages/de/_style.md": "- Du", "languages/de/_glossary.yml": "terms: {}" };

/** Answers every text with the same word; "Goodbye" can be made to fail. */
const model =
    (answer: (en: string) => string | undefined): AskModel =>
    async ({ prompt }) => ({
        data: {
            translations: (JSON.parse(prompt) as { id: number; en: string }[]).flatMap(({ id, en }) => {
                const value = answer(en);
                return value === undefined ? [] : [{ id, value }];
            }),
        },
        cost: 0,
    });

const run = (config: Parameters<typeof runLanguage>[0], ask: AskModel) =>
    runLanguage(config, "de", { imported: false, parallel: 1, ask, askGuide: ask });

describe("queue", () => {
    test("lists open languages and is done when nothing is left", async () => {
        const config = project({ "languages/en-US/general/a.yml": english, ...guide });
        expect(readQueue(config)).toEqual({ open: [{ language: "de", texts: 2 }], running: [], stuck: [], done: false });

        const summary = await run(config, model(en => (en === "Hello" ? "Hallo" : "Tschüss")));
        expect(summary).toMatchObject({ language: "de", translated: 2, failed: 0 });
        expect(readQueue(config)).toEqual({ open: [], running: [], stuck: [], done: true });
        expect(JSON.parse(read(config.outputDir, "de.json"))).toEqual({ general: { a: { hello: "Hallo", bye: "Tschüss" } } });
    });

    test("a text that keeps failing does not start the language again and again", async () => {
        const config = project({ "languages/en-US/general/a.yml": english, ...guide });
        const summary = await run(config, model(en => (en === "Hello" ? "Hallo" : undefined)));
        expect(summary.failed).toBe(1);
        expect(readQueue(config)).toMatchObject({ open: [], stuck: [{ language: "de", texts: 1 }], done: true });

        // A changed English text is new work.
        write(config.dir, "languages/en-US/general/a.yml", "hello: Hello\nbye: See you\n");
        expect(readQueue(config)).toMatchObject({ open: [{ language: "de", texts: 1 }], stuck: [], done: false });
    });

    test("a language stays open when the model cannot be reached", async () => {
        const config = project({ "languages/en-US/general/a.yml": english, ...guide });
        const summary = await run(config, async () => {
            throw new ModelUnavailableError("usage limit reached");
        });
        expect(summary.stopped).toBe("usage limit reached");
        expect(readQueue(config).open).toEqual([{ language: "de", texts: 2 }]);
    });

    test("imported texts count as open only when asked for", () => {
        const config = project({
            "languages/en-US/general/a.yml": "hello: Hello\n",
            "languages/de/general/a.yml": `hello:\n  source: "${fingerprint("Hello")}"\n  state: imported\n  value: Hallo\n`,
            ...guide,
        });
        expect(readQueue(config).done).toBe(true);
        expect(readQueue(config, true).open).toEqual([{ language: "de", texts: 1 }]);
    });
});

describe("claim", () => {
    test("gives a language to one run only and frees it afterwards", () => {
        const config = project({ "languages/en-US/general/a.yml": english });
        expect(claim(config, "de")).toBe(true);
        expect(claim(config, "de")).toBe(false);
        expect(readQueue(config)).toMatchObject({ running: ["de"], open: [], done: false });
        release(config, "de");
        expect(claim(config, "de")).toBe(true);
    });

    test("ignores a claim whose process is gone", () => {
        const config = project({ "languages/en-US/general/a.yml": english });
        fs.mkdirSync(path.join(config.dir, ".runs"));
        // Linux process numbers end far below this one.
        fs.writeFileSync(path.join(config.dir, ".runs", "de.lock"), "2000000000");
        expect(readQueue(config).running).toEqual([]);
        expect(claim(config, "de")).toBe(true);
    });
});
