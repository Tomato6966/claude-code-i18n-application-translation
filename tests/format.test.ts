import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { fingerprint, loadSource, loadTranslations, saveSource, saveTranslations, statusOf } from "../index";
import type { SourceEntry, TranslationEntry } from "../index";
import { project, read, write } from "./helpers";

const NASTY = [
    "",
    " ",
    "  leading",
    "trailing  ",
    "one newline\n",
    "two newlines\n\n",
    "\n",
    "\n\n",
    "\nleading newline",
    " \n",
    "\n \n",
    " \n \n",
    "a\n ",
    "  indented\nfirst line",
    "a\n  b\n",
    "a \nb",
    "\ta\nb",
    "a\r\nb",
    "{variable} first",
    "> quote\n>>> block",
    "`code`",
    "😀 emoji\n😀",
    "- dash",
    "# not a comment",
    "key: value",
    "true",
    "null",
    "123",
    "1e5",
    "|",
    "&anchor",
    "*alias",
    "a\u2028b\nc",
    "a\n---\nb",
    "a\n...\n",
    `${"long words ".repeat(40)}\nend  `,
];

/** Short random texts from the characters that give YAML trouble. */
function randomTexts(count: number): string[] {
    const alphabet = [" ", " ", "\n", "\n", "\t", "a", ":", "#", "-", "|", ">", "{", "}", "'", '"', "\\", "😀", "\r", "."];
    let seed = 1;
    const next = (limit: number) => (seed = (seed * 48271) % 2147483647) % limit;
    return Array.from({ length: count }, () =>
        Array.from({ length: next(12) }, () => alphabet[next(alphabet.length)]).join("")
    );
}

describe("round trip", () => {
    const texts = [...NASTY, ...randomTexts(3000)];

    test("every English text survives, with and without metadata", () => {
        const config = project();
        const entries = new Map<string, SourceEntry>();
        texts.forEach((text, i) => {
            entries.set(`a.b.plain${i}`, { text });
            entries.set(`a.b.rich${i}`, { text, note: text, vars: { example: text }, max: 100 });
        });
        saveSource(config, entries);
        expect(loadSource(config)).toEqual(entries);
    });

    test("every translation survives", () => {
        const config = project();
        const entries = new Map<string, TranslationEntry>(
            texts.map((value, i) => [`a.b.t${i}`, { value, source: fingerprint(value), state: "machine" }])
        );
        saveTranslations(config, "de", entries);
        expect(loadTranslations(config, "de")).toEqual(entries);
    });

    test("fingerprints that look like numbers stay text", () => {
        const config = project();
        const entries = new Map<string, TranslationEntry>(
            ["00123456", "1e500000", "12345678", "0x1f2e3d"].map((source, i) => [
                `a.b.n${i}`,
                { value: "x", source, state: "imported" },
            ])
        );
        saveTranslations(config, "de", entries);
        expect(read(config.dir, "languages/de/a/b.yml")).toContain('source: "00123456"');
        expect(loadTranslations(config, "de")).toEqual(entries);
    });

    test("unquoted numeric fingerprints written by hand are read as text", () => {
        const config = project({ "languages/de/a/b.yml": "x:\n  source: 00123456\n  state: reviewed\n  value: hi\n" });
        expect(loadTranslations(config, "de").get("a.b.x")?.source).toBe("00123456");
    });

    test("multi-line texts are literal blocks without folding", () => {
        const config = project();
        saveSource(config, new Map([["a.b.c", { text: `${"word ".repeat(50)}\nsecond` }]]));
        expect(read(config.dir, "languages/en-US/a/b.yml")).toBe(`c: |-\n  ${"word ".repeat(50)}\n  second\n`);
    });
});

describe("format errors name file and entry", () => {
    const source = (yml: string) => () => loadSource(project({ "languages/en-US/a/b.yml": yml }));
    const german = (yml: string) => () => loadTranslations(project({ "languages/de/a/b.yml": yml }), "de");

    test.each([
        ["x: { text: hi, colour: red }\n", "unknown field"],
        ["x: 5\n", "must be text"],
        ["x:\n", "must be text"],
        ["x: { note: hi }\n", "`text` is missing"],
        ["x: { text: hi, max: many }\n", "`max`"],
        ["x: { text: hi, vars: [a] }\n", "`vars`"],
        ["x: { text: hi, text: ho }\n", "appears twice"],
        ["x: a\nx: b\n", "appears twice"],
    ])("English %p", (yml, message) => {
        expect(source(yml)).toThrow(message);
        expect(source(yml)).toThrow(/languages\/en-US\/a\/b\.yml: .*x/);
    });

    test.each([
        ["x: hi\n", "expected a map"],
        ["x: { source: a, value: b }\n", "`state` is missing"],
        ["x: { source: a, state: done, value: b }\n", "invalid state"],
        ["x: { source: a, state: machine, value: 3 }\n", "must be text"],
    ])("translation %p", (yml, message) => {
        expect(german(yml)).toThrow(message);
        expect(german(yml)).toThrow(/languages\/de\/a\/b\.yml: entry `x`/);
    });

    test("an entry in the wrong file is rejected", () => {
        const config = project({ "languages/en-US/a.yml": "b.c: hi\n" });
        expect(() => loadSource(config)).toThrow("belongs in a/b.yml");
    });
});

describe("saving", () => {
    test("keeps comments and reports only changed files", () => {
        const yml = "# about this file\n\n# about one\none: first\ntwo:\n  text: second # inline\n  note: why\n";
        const config = project({ "languages/en-US/a/b.yml": yml, "languages/en-US/a/c.yml": "three: 'hand quoted'\n" });
        const entries = loadSource(config);
        expect(saveSource(config, entries)).toEqual([]);

        entries.set("a.b.one", { text: "changed" });
        expect(saveSource(config, entries)).toEqual([path.join(config.dir, "languages/en-US/a/b.yml")]);
        const result = read(config.dir, "languages/en-US/a/b.yml");
        for (const comment of ["# about this file", "# about one", "# inline"]) expect(result).toContain(comment);
        expect(result).toContain("one: changed");
        expect(read(config.dir, "languages/en-US/a/c.yml")).toBe("three: 'hand quoted'\n");
    });

    test("removes entries and empty files but no other files", () => {
        const config = project({
            "languages/de/_style.md": "style",
            "languages/de/_glossary.yml": "terms: {}\n",
            "languages/de/a/notes.md": "notes",
        });
        const entry = (value: string): TranslationEntry => ({ value, source: "abc", state: "machine" });
        const entries = new Map([
            ["a.b.x", entry("x")],
            ["a.b.y", entry("y")],
            ["a.c.z", entry("z")],
        ]);
        saveTranslations(config, "de", entries);

        entries.delete("a.b.y");
        entries.delete("a.c.z");
        saveTranslations(config, "de", entries);
        expect([...loadTranslations(config, "de").keys()]).toEqual(["a.b.x"]);
        expect(fs.existsSync(path.join(config.dir, "languages/de/a/c.yml"))).toBe(false);

        saveTranslations(config, "de", new Map());
        for (const file of ["_style.md", "_glossary.yml", "a/notes.md"])
            expect(fs.existsSync(path.join(config.dir, "languages/de", file))).toBe(true);
    });

    test("translations follow the English order", () => {
        const config = project({ "languages/en-US/a/b.yml": "second: 2nd\nfirst: 1st\n" });
        const entry: TranslationEntry = { value: "x", source: "abc", state: "machine" };
        saveTranslations(
            config,
            "de",
            new Map([
                ["a.b.first", entry],
                ["a.b.second", entry],
            ])
        );
        expect([...loadTranslations(config, "de").keys()]).toEqual(["a.b.second", "a.b.first"]);
    });

    test("a broken file is not overwritten", () => {
        const config = project({ "languages/en-US/a/b.yml": "x: [\n" });
        expect(() => saveSource(config, new Map([["a.b.x", { text: "hi" }]]))).toThrow("languages/en-US/a/b.yml");
        write(config.dir, "languages/en-US/a/b.yml", "x: ok\n");
        expect(loadSource(config).get("a.b.x")).toEqual({ text: "ok" });
    });
});

test("status follows the fingerprint of the English text", () => {
    const english = { text: "Hello" };
    const current: TranslationEntry = { value: "Hallo", source: fingerprint("Hello"), state: "reviewed" };
    expect(fingerprint("Hello")).toBe("185f8db3");
    expect(statusOf(english)).toBe("missing");
    expect(statusOf(english, current)).toBe("reviewed");
    expect(statusOf({ text: "Hello!" }, current)).toBe("outdated");
});
