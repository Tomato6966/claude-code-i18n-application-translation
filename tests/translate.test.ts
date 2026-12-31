import { describe, expect, test } from "bun:test";

import type { SourceEntry, TextRules } from "../index.ts";
import type { AskModel } from "../src/translate/claudeCli.ts";
import { parseGuide } from "../src/translate/glossary.ts";
import { makeBatches, translateBatch } from "../src/translate/run.ts";

const guide = parseGuide(
    "- Immer du.",
    `terms:
    guild: { use: Server, avoid: [Gilde] }
    thread: { use: Thread, avoid: [Fäden] }
patterns:
    - { match: '\\b(Sie|Ihre)\\b', hint: Du statt Sie }
`
);

const rules: TextRules = {
    app: { name: "Mivator", description: "a Discord bot", keep: ["Discord"], rules: [] },
    placeholders: "single",
    markup: "discord",
};

const entry = (key: string, text: string, extra: Partial<SourceEntry> = {}): [string, SourceEntry] => [
    key,
    { text, ...extra },
];

type Item = { id: number; en: string; translation?: string; problems?: string[]; max?: number };

/** Plays the given answers one call after the other and records what was asked. */
const fakeModel = (...answers: ((items: Item[]) => Record<number, string>)[]) => {
    const calls: { system: string; items: Item[] }[] = [];
    const ask: AskModel = async ({ system, prompt }) => {
        const items = JSON.parse(prompt) as Item[];
        calls.push({ system, items });
        const reply = answers[calls.length - 1]?.(items) ?? {};
        return {
            data: { translations: Object.entries(reply).map(([id, value]) => ({ id: Number(id), value })) },
            cost: 0.01,
        };
    };
    return { ask, calls };
};

const run = (batch: [string, SourceEntry][], ask: AskModel, review = false) =>
    translateBatch(batch, { name: "Deutsch", rules, guide, ask, review });

describe("glossary", () => {
    test("reports avoided words only as whole words and with umlauts", () => {
        expect(guide.lint("Deine Gilde")).toHaveLength(1);
        expect(guide.lint("Neue Fäden")).toHaveLength(1);
        expect(guide.lint("Gildenmeister")).toHaveLength(0);
        expect(guide.lint("Wählen Sie")).toEqual(["Du statt Sie"]);
        expect(guide.lint("sie ist da")).toHaveLength(0);
    });

    test("ignores code, links and variables", () => {
        expect(guide.lint("`/gilde` {Gilde} https://example.org/gilde")).toHaveLength(0);
    });
});

describe("makeBatches", () => {
    test("keeps a command together and does not mix areas", () => {
        const command = (area: string, name: string, count: number) =>
            Array.from({ length: count }, (_, i) => entry(`commands.${area}.${name}.t${i}`, "text"));
        const batches = makeBatches([
            ...command("fun", "a", 25),
            ...command("fun", "b", 25),
            ...command("fun", "c", 5),
            ...command("info", "d", 3),
        ]);
        expect(batches.map(batch => batch.length)).toEqual([25, 30, 3]);
    });

    test("splits a large command and loses nothing", () => {
        const all = Array.from({ length: 95 }, (_, i) => entry(`commands.ticket.t${i}`, "text"));
        const batches = makeBatches(all);
        expect(batches.map(batch => batch.length)).toEqual([32, 32, 31]);
        expect(batches.flat()).toEqual(all);
    });
});

describe("translateBatch", () => {
    test("asks again for a lost variable and names the problem", async () => {
        const { ask, calls } = fakeModel(
            () => ({ 0: "Hallo", 1: "Server" }),
            () => ({ 0: "Hallo {user}" })
        );
        const outcome = await run([entry("general.a.hello", "Hello {user}"), entry("general.a.guild", "Guild")], ask);
        expect(outcome.done.map(result => result.value)).toEqual(["Hallo {user}", "Server"]);
        expect(calls[1]!.items).toHaveLength(1);
        expect(calls[1]!.items[0]!.problems!.join()).toContain("{user}");
        expect(outcome.cost).toBeCloseTo(0.02);
    });

    test("reports a text as failed when it never becomes usable", async () => {
        const lost = () => ({ 0: "Hallo" });
        const outcome = await run([entry("general.a.hello", "Hello {user}")], fakeModel(lost, lost, lost).ask);
        expect(outcome.done).toHaveLength(0);
        expect(outcome.failed[0]!.key).toBe("general.a.hello");
    });

    test("accepts a text with a style remark after the last attempt, but keeps the remark", async () => {
        const formal = () => ({ 0: "Wählen Sie" });
        const outcome = await run([entry("general.a.pick", "Choose")], fakeModel(formal, formal, formal).ask);
        expect(outcome.done[0]).toMatchObject({ value: "Wählen Sie", remarks: ["Du statt Sie"] });
    });

    test("restores outer spaces, because the bot joins such texts", async () => {
        const outcome = await run([entry("general.a.by", "\n by ")], fakeModel(() => ({ 0: "von" })).ask);
        expect(outcome.done[0]!.value).toBe("\n von ");
    });

    test("takes good edits and refuses edits that break a rule", async () => {
        const { ask } = fakeModel(
            () => ({ 0: "Hallo {user}", 1: "Erfolg war" }),
            () => ({ 0: "Hey", 1: "Geschafft" })
        );
        const outcome = await run([entry("general.a.hello", "Hello {user}"), entry("general.a.ok", "Success")], ask, true);
        expect(outcome.done.map(({ value, edited }) => [value, edited])).toEqual([
            ["Hallo {user}", false],
            ["Geschafft", true],
        ]);
    });

    test("starts a fix with the old text and its problems", async () => {
        const { ask, calls } = fakeModel(() => ({ 0: "Dein Server" }));
        const batch = [entry("general.a.guild", "Your guild")];
        const previous = new Map([["general.a.guild", "Deine Gilde"]]);
        const outcome = await translateBatch(batch, { name: "Deutsch", rules, guide, ask, review: false, broken: previous });
        expect(calls[0]!.items[0]).toMatchObject({ translation: "Deine Gilde" });
        expect(calls[0]!.items[0]!.problems).toHaveLength(1);
        expect(outcome.done[0]!.value).toBe("Dein Server");
    });

    test("tells the model the limit of slash command descriptions", async () => {
        const { ask, calls } = fakeModel(() => ({ 0: "Zeigt Infos" }));
        await run([entry("commands.info.bot.localization.description", "Shows info")], ask);
        expect(calls[0]!.items[0]!.max).toBe(100);
    });
});
