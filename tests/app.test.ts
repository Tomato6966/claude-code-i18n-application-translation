import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";

import { importLanguages, loadConfig, loadTranslations, readFeedback, setFeedback, writeLanguage } from "../index";
import { findLanguages, guessPlaceholders, writeConfig } from "../src/init";
import type { AskModel } from "../src/translate/claudeCli";
import { cleanGroups, groupOf, learn, readGroups } from "../src/translate/learn";
import { makeBatches, translateLanguage } from "../src/translate/run";
import { json, project, read, write } from "./helpers";

const two = (data: unknown) => `${JSON.stringify(data, null, 2)}\n`;
const app = (files: Record<string, string>) => project(files).dir;
/** `project` puts a config into the folder; `init` wants to write its own. */
const freshApp = (files: Record<string, string>) => {
    const dir = app(files);
    fs.rmSync(path.join(dir, "translations.config.yml"));
    return dir;
};

describe("init", () => {
    test("finds one file per language and takes the texts over", () => {
        const dir = freshApp({
            "package.json": json({ name: "@acme/shop", description: "a shop for plants" }),
            "public/locales/en.json": two({ zoo: { b: "B", a: "A" }, cart: { title: "Cart of {{name}}" } }),
            "public/locales/de.json": two({ cart: { title: "Korb von {{name}}" }, zoo: { b: "Be", a: "Ah" } }),
        });
        const result = writeConfig({ cwd: dir, languages: ["ar"] });
        expect(result).toMatchObject({ source: "en", languages: ["en", "de", "ar"], placeholders: "double" });
        const config = loadConfig(result.configPath);
        expect(config).toMatchObject({ indent: 2, app: { name: "shop", description: "a shop for plants" } });
        expect(config.languages.ar).toMatchObject({ file: "ar.json", name: "Arabic", rtl: true });
        importLanguages(config, "en");
        importLanguages(config, "de");
        expect(loadTranslations(config, "de").get("cart.title")).toMatchObject({ value: "Korb von {{name}}", state: "imported" });
        expect(writeLanguage(config, "en")).toBe(false);
        expect(writeLanguage(config, "de")).toBe(false);
        // A new language follows the order of the source file, not of the alphabet.
        writeLanguage(config, "ar");
        expect(read(dir, "public/locales/ar.json")).toBe(read(dir, "public/locales/en.json"));
        expect(() => writeConfig({ cwd: dir })).toThrow("exists already");
    });

    test("handles one folder per language with namespaces", () => {
        const dir = freshApp({
            "locales/en/common.json": '{\n  "ok": "OK"\n}\n',
            "locales/en/home.json": '{\n  "title": "Home"\n}\n',
        });
        const config = loadConfig(writeConfig({ cwd: dir, languages: ["fr"] }).configPath);
        expect(config.languages.fr!.file).toBe("fr/*.json");
        importLanguages(config, "en");
        expect(writeLanguage(config, "en")).toBe(false);
        expect(writeLanguage(config, "fr")).toBe(true);
        expect(read(dir, "locales/fr/home.json")).toBe('{\n  "title": "Home"\n}\n');
        expect(writeLanguage(config, "fr")).toBe(false);
    });

    test("says what is missing", () => {
        const dir = freshApp({ "readme.txt": "" });
        expect(() => writeConfig({ cwd: dir })).toThrow("--locales");
        expect(findLanguages(path.join(dir, "nothing")).size).toBe(0);
    });

    test("recognises the notation of variables", () => {
        expect(guessPlaceholders('"Hi {{name}}"')).toBe("double");
        expect(guessPlaceholders('"{n, plural, other {#}}"')).toBe("icu");
        expect(guessPlaceholders('"Hi %{name}"')).toBe("percent");
        expect(guessPlaceholders('"Hi {name}, 5% off"')).toBe("single");
    });
});

describe("groups", () => {
    test("keeps only files that exist, each one once", () => {
        const groups = cleanGroups(
            [
                { name: "buy", context: "Paying", files: ["cart", "gone", "pay"] },
                { name: "other", context: "", files: ["cart"] },
            ],
            ["cart", "pay", "home"]
        );
        expect(groups).toEqual({ buy: { context: "Paying", files: ["cart", "pay"] } });
        expect(groupOf(groups, "pay.yml")).toBe("buy");
        expect(groupOf(groups, "home.yml")).toBeUndefined();
    });

    test("files of a group are translated together", () => {
        const texts = ["cart.a.x", "home.a.x", "pay.a.x"].map((key): [string, { text: string }] => [key, { text: "t" }]);
        const files = (groups = {}) => makeBatches(texts, groups).map(batch => batch.map(([key]) => key));
        expect(files()).toEqual([["cart.a.x"], ["home.a.x"], ["pay.a.x"]]);
        expect(files({ buy: { context: "", files: ["cart/a", "pay/a"] } })).toEqual([["cart.a.x", "pay.a.x"], ["home.a.x"]]);
    });

    test("learn writes both files and keeps edited ones", async () => {
        const config = project({ "languages/en-US/cart/_index.yml": "title: Cart\n", "languages/_terms.yml": "cart: mine\n" });
        const ask: AskModel = async () => ({
            data: { groups: [{ name: "buy", context: "Paying", files: ["cart/_index"] }], terms: [{ term: "cart", meaning: "x" }] },
            cost: 0.1,
        });
        await learn(config, ask);
        expect(readGroups(config)).toEqual({ buy: { context: "Paying", files: ["cart/_index"] } });
        expect(read(config.dir, "languages/_terms.yml")).toBe("cart: mine\n");
    });
});

describe("feedback", () => {
    const files = {
        "languages/en-US/a.yml": "",
        "languages/en-US/cart/_index.yml": "title: Cart\nempty: Empty\n",
        "languages/de/cart/_index.yml": "title:\n  source: \"0\"\n  state: machine\n  value: Karren\n",
    };
    const translate = (config: ReturnType<typeof project>, ask: AskModel) =>
        translateLanguage(config, "de", { parallel: 1, review: false, ask, log: () => {} });

    test("a comment reaches the model once and is removed afterwards", async () => {
        const config = project(files);
        setFeedback(config, "de", "cart.title", "  This is a shopping cart ");
        const prompts: string[] = [];
        await translate(config, async ({ prompt }) => {
            prompts.push(prompt);
            const items = JSON.parse(prompt) as { id: number }[];
            return { data: { translations: items.map(({ id }) => ({ id, value: `Neu ${id}` })) }, cost: 0 };
        });
        expect(prompts.join()).toContain("This is a shopping cart");
        expect(prompts.join()).toContain("Karren");
        expect(readFeedback(config, "de")).toEqual({});
        expect(loadTranslations(config, "de").get("cart.title")!.value).toStartWith("Neu");
    });

    test("a comment is not lost when the model returns the old text", async () => {
        const config = project(files);
        setFeedback(config, "de", "cart.title", "shorter");
        let calls = 0;
        const answer = (title: () => string): AskModel => async ({ prompt }) => {
            const items = JSON.parse(prompt) as { id: number; en: string }[];
            return { data: { translations: items.map(({ id, en }) => ({ id, value: en === "Cart" ? title() : "Leer" })) }, cost: 0 };
        };
        const stubborn = await translate(config, answer(() => "Karren"));
        expect(stubborn.failed[0]!.remarks.join()).toContain("shorter");
        expect(readFeedback(config, "de")).toEqual({ "cart.title": "shorter" });

        await translate(config, answer(() => (calls++ ? "Korb" : "Karren")));
        expect(loadTranslations(config, "de").get("cart.title")!.value).toBe("Korb");
        expect(readFeedback(config, "de")).toEqual({});
    });

    test("an edit made during the run wins", async () => {
        const config = project(files);
        await translate(config, async ({ prompt }) => {
            write(config.dir, "languages/de/cart/_index.yml", "title:\n  source: \"0\"\n  state: reviewed\n  value: Warenkorb\n");
            const items = JSON.parse(prompt) as { id: number }[];
            return { data: { translations: items.map(({ id }) => ({ id, value: "Maschine" })) }, cost: 0 };
        });
        const texts = loadTranslations(config, "de");
        expect(texts.get("cart.title")).toMatchObject({ value: "Warenkorb", state: "reviewed" });
        expect(texts.get("cart.empty")!.value).toBe("Maschine");
    });
});
