import { describe, expect, test } from "bun:test";
import {
    buildLanguage,
    fingerprint,
    importLanguages,
    loadSource,
    loadTranslations,
    saveSource,
    saveTranslations,
    writeLanguage,
} from "../index";
import { run } from "../src/cli";
import { json, project, read, write } from "./helpers";

const english = { z: { b: "Bee", a: "Ay {x}\nsecond" }, empty: { group: {} }, a: { a: "First" } };
const german = { z: { b: "Biene", a: "Ah {x}\nzweite" }, empty: { group: {} }, a: { a: "First" } };

const imported = () => {
    const config = project({ "out/en.json": json(english), "out/de.json": json(german) });
    importLanguages(config);
    return config;
};

describe("build", () => {
    test("reproduces the imported files byte for byte", () => {
        const config = imported();
        expect(buildLanguage(config, "en-US")).toBe(json(english));
        expect(buildLanguage(config, "de")).toBe(json(german));
        expect(writeLanguage(config, "de")).toBe(false);
    });

    test("keeps the old order, appends new keys after their siblings and drops removed ones", () => {
        const config = imported();
        const source = loadSource(config);
        source.delete("a.a");
        source.set("z.c", { text: "Sea" });
        saveSource(config, source);
        expect(buildLanguage(config, "en-US")).toBe(json({ z: { ...english.z, c: "Sea" }, empty: { group: {} } }));
    });

    test("without an old file the YAML order counts", () => {
        const config = project({ "languages/en-US/a/_index.yml": "y: why\nb: bee\n" });
        expect(buildLanguage(config, "en-US")).toBe(json({ a: { y: "why", b: "bee" } }));
    });

    test("a missing translation shows English, an outdated one stays", () => {
        const config = project({ "languages/en-US/a/_index.yml": "one: New\ntwo: Two\n" });
        saveTranslations(config, "de", new Map([["a.one", { value: "Alt", source: fingerprint("Old"), state: "machine" }]]));
        expect(JSON.parse(buildLanguage(config, "de"))).toEqual({ a: { one: "Alt", two: "Two" } });
    });

    test("a key cannot be both text and group", () => {
        const config = project({ "languages/en-US/a/_index.yml": "b: text\n", "languages/en-US/a/b.yml": "c: child\n" });
        expect(() => buildLanguage(config, "en-US")).toThrow("a.b");
    });
});

describe("import", () => {
    test("stores translations as imported, but not the English text that stands in for a missing one", () => {
        const config = imported();
        const translations = loadTranslations(config, "de");
        expect(translations.get("z.b")).toEqual({ value: "Biene", source: fingerprint("Bee"), state: "imported" });
        expect(translations.has("a.a")).toBe(false);
    });

    test("updates English texts, keeps metadata, removes dropped keys", () => {
        const config = imported();
        const source = loadSource(config);
        source.set("z.b", { text: "Bee", note: "insect", vars: { x: "1" }, max: 20 });
        saveSource(config, source);
        write(config.dir, "out/en.json", json({ z: { b: "Bumblebee", n: "New" } }));

        const [result] = importLanguages(config, "en-US");
        expect(result).toMatchObject({ added: 1, changed: 1, removed: 2 });
        expect(loadSource(config)).toEqual(
            new Map([
                ["z.b", { text: "Bumblebee", note: "insect", vars: { x: "1" }, max: 20 }],
                ["z.n", { text: "New" }],
            ])
        );
    });

    test("leaves unchanged translations alone and marks changed ones", () => {
        const config = imported();
        const translations = loadTranslations(config, "de");
        translations.set("z.b", { value: "Biene", source: "00000000", state: "reviewed" });
        saveTranslations(config, "de", translations);
        write(config.dir, "out/de.json", json({ ...german, z: { b: "Biene", a: "Neu {x}" }, gone: { key: "weg" } }));

        const [result] = importLanguages(config, "de");
        expect(result).toMatchObject({ added: 0, changed: 1, removed: 0, skipped: 1 });
        const after = loadTranslations(config, "de");
        expect(after.get("z.b")).toEqual({ value: "Biene", source: "00000000", state: "reviewed" });
        expect(after.get("z.a")).toEqual({ value: "Neu {x}", source: fingerprint(english.z.a), state: "imported" });
    });

    test("a second run changes nothing", () => {
        const config = imported();
        expect(importLanguages(config).flatMap(result => result.files)).toEqual([]);
    });
});

describe("cli", () => {
    const quiet = async (args: string[], configPath: string) => {
        const { log, error } = console;
        const lines: string[] = [];
        console.log = console.error = (...parts: unknown[]) => void lines.push(parts.join(" "));
        try {
            return { code: await run(args, configPath), output: lines.join("\n") };
        } finally {
            Object.assign(console, { log, error });
        }
    };

    test("check passes, then reports stale JSON files and bad texts", async () => {
        const config = imported();
        expect((await quiet(["check"], config.configPath)).code).toBe(0);
        expect((await quiet(["check", "--strict"], config.configPath)).code).toBe(0);

        const source = loadSource(config);
        source.set("z.b", { text: "Wasp {y}" });
        saveSource(config, source);
        const result = await quiet(["check"], config.configPath);
        expect(result.code).toBe(1);
        expect(result.output).toContain("Run `build`");
        expect(result.output).toContain("[variables] z.b");
        expect(result.output).toContain("de: 1 missing, 1 outdated");
        expect(read(config.dir, "out/en.json")).toBe(json(english));
    });

    test("status and build succeed", async () => {
        const config = imported();
        const status = await quiet(["status"], config.configPath);
        expect(status.code).toBe(0);
        expect(status.output).toMatch(/de\s+3\s+1\s+0\s+2\s+0\s+0/);
        expect((await quiet(["build", "de"], config.configPath)).output).toBe("de.json: up to date");
    });

    test.each([[[]], [["nope"]], [["status", "xx"]], [["build", "de", "en-US"]], [["build", "--strict"]]])(
        "%p shows the usage",
        async args => {
            const config = project();
            const result = await quiet(args, config.configPath);
            expect(result.code).toBe(2);
            expect(result.output).toContain("Usage");
        }
    );
});
