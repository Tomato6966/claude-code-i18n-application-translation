import { describe, expect, test } from "bun:test";
import path from "node:path";

import { applySuggestions, buildLanguage, buildLock, fingerprint, loadConfig, loadTranslations, sha256, writeLanguage } from "../index";
import { speller } from "../src/spelling";
import { project, read } from "./helpers";

const config3 = [
    "source: en-US",
    "output: out",
    "languages:",
    "  en-US: { file: en.json, name: English }",
    "  en-GB: { file: gb.json, name: English (UK), variantOf: en-US }",
    "  de: { file: de.json, name: German }",
    "",
].join("\n");

describe("spelling variants", () => {
    test("replaces whole words, keeps capitals, leaves code, links and variables alone", () => {
        const british = speller({ color: "colour", center: "centre" });
        expect(british("Color COLOR colorful `/color` {color} https://x.y/color center")).toBe(
            "Colour COLOUR colorful `/color` {color} https://x.y/color centre"
        );
    });

    test("are built from the English text without translations of their own", () => {
        const config = project({
            "translations.config.yml": config3,
            "languages/en-US/general/a.yml": "x: Pick a color\n",
            "languages/en-GB/_spelling.yml": "color: colour\n",
        });
        expect(JSON.parse(buildLanguage(config, "en-GB"))).toEqual({ general: { a: { x: "Pick a colour" } } });
    });

    test("can only follow the source language", () => {
        expect(() => project({ "translations.config.yml": config3.replace("variantOf: en-US", "variantOf: de") })).toThrow(
            "variant of the source"
        );
    });
});

test("--output replaces the folder of the config file", () => {
    const { configPath } = project();
    expect(loadConfig(configPath, "/some/where").outputDir).toBe("/some/where");
});

test("the lock file has checksums and the texts that equal English on purpose", () => {
    const entry = (state: string, text: string) => `  source: "${fingerprint(text)}"\n  state: ${state}\n  value: ${text}\n`;
    const config = project({
        "languages/en-US/general/a.yml": "info: Info\nold: Old\nopen: Open\n",
        "languages/de/general/a.yml": `info:\n${entry("machine", "Info")}old:\n${entry("imported", "Old")}`,
    });
    writeLanguage(config, "de");
    const { de, "en-US": source } = buildLock(config).languages;
    expect(de).toEqual({
        file: "de.json",
        sha256: sha256(read(config.outputDir, "de.json")),
        sameAsSource: ["general.a.info"],
    });
    expect(source).toBeUndefined();
});

describe("applySuggestions", () => {
    const setup = () => {
        const config = project({ "languages/en-US/general/a.yml": "hi: Hi {name}\nbye: Bye\n" });
        return { config, base: { language: "de", key: "general.a.hi", source: fingerprint("Hi {name}") } };
    };

    test("stores an accepted text as reviewed", () => {
        const { config, base } = setup();
        expect(applySuggestions(config, [{ ...base, value: "Hallo {name}" }])).toEqual({ applied: 1, skipped: [] });
        expect(loadTranslations(config, "de").get("general.a.hi")).toEqual({
            value: "Hallo {name}",
            source: base.source,
            state: "reviewed",
        });
    });

    test("skips broken, outdated and unknown texts and says why", () => {
        const { config, base } = setup();
        const { applied, skipped } = applySuggestions(config, [
            { ...base, value: "Hallo" },
            { ...base, value: "Hallo {name}", source: "00000000" },
            { ...base, value: "Hallo", key: "general.a.gone" },
            { ...base, value: "Hallo", language: "../x" },
        ]);
        expect(applied).toBe(0);
        expect(skipped.map(({ reason }) => reason.replace(/^\{name\}.*/, "variable"))).toEqual([
            "variable",
            "the English text has changed since",
            "the text no longer exists",
            "unknown language",
        ]);
        expect(() => read(path.join(config.dir, "languages"), "de/general/a.yml")).toThrow();
    });
});
