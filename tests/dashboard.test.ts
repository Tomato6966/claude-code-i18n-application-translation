import { describe, expect, test } from "bun:test";

import { fingerprint, loadConfig, loadSource, loadTranslations, readFeedback, writeLanguage } from "../index";
import { handle, language, overview } from "../src/dashboard/server";
import { project, read, write } from "./helpers";

const files = {
    "languages/en-US/cart/_index.yml": "title: Hi {name}\nempty: Empty\n",
    "languages/de/cart/_index.yml": `title:\n  source: "${fingerprint("Hi {name}")}"\n  state: machine\n  value: Hallo {name}\n`,
    "languages/_groups.yml": "buying: { context: The cart page, files: [cart/_index] }\n",
};

function site() {
    const config = project(files);
    const call = (path: string, body?: unknown, headers: Record<string, string> = {}) =>
        handle(
            new Request(`http://127.0.0.1:4848${path}`, {
                method: body === undefined ? "GET" : "POST",
                headers: { host: "127.0.0.1:4848", "content-type": "application/json", ...headers },
                ...(body !== undefined && { body: JSON.stringify(body) }),
            }),
            () => loadConfig(config.configPath)
        );
    return { config, call };
}
const edit = { code: "de", key: "cart.title", value: "Hey {name}", before: "Hallo {name}", en: "Hi {name}" };

describe("dashboard", () => {
    test("counts texts and shows them with their group", () => {
        const { config } = site();
        expect(overview(config).languages[0]!.counts).toEqual({ missing: 1, outdated: 0, imported: 0, machine: 1, reviewed: 0 });
        const data = language(config, "de");
        expect(data.contexts).toEqual({ buying: "The cart page" });
        expect(data.texts[0]).toMatchObject({ key: "cart.title", group: "buying", value: "Hallo {name}", status: "machine" });
    });

    test("saves a correction as reviewed and writes the JSON file", async () => {
        const { config, call } = site();
        writeLanguage(config, "de");
        expect(overview(config).languages[0]!.counts).toMatchObject({ machine: 1, reviewed: 0 });
        const response = await call("/api/save", edit);
        expect(response.status).toBe(200);
        expect(loadTranslations(config, "de").get("cart.title")).toMatchObject({ value: "Hey {name}", state: "reviewed" });
        expect(read(config.dir, "out/de.json")).toContain("Hey {name}");
        expect(overview(config).languages[0]!.counts).toMatchObject({ machine: 0, reviewed: 1 });
    });

    test("leaves a JSON file alone that somebody edited by hand", async () => {
        const { config, call } = site();
        write(config.dir, "out/de.json", '{"mine":"x"}');
        expect(((await (await call("/api/save", edit)).json()) as { notice: string }).notice).toContain("import");
        expect(read(config.dir, "out/de.json")).toBe('{"mine":"x"}');
    });

    test("refuses broken texts and old pages", async () => {
        const { config, call } = site();
        expect((await call("/api/save", { ...edit, value: "Hey" })).status).toBe(422);
        expect((await call("/api/save", { ...edit, before: "Moin" })).status).toBe(409);
        expect((await call("/api/save", { ...edit, code: "../x" })).status).toBe(404);
        expect((await call("/api/guide", { code: "de", style: "", glossary: "terms: { a: { avoid: [b] } }" })).status).toBe(422);
        expect(loadTranslations(config, "de").get("cart.title")!.value).toBe("Hallo {name}");
    });

    test("stores comments for the next run and notes for all languages", async () => {
        const { config, call } = site();
        await call("/api/comment", { code: "de", key: "cart.title", comment: "too stiff" });
        expect(readFeedback(config, "de")).toEqual({ "cart.title": "too stiff" });
        await call("/api/note", { key: "cart.empty", note: "The cart has no items" });
        expect(loadSource(config).get("cart.empty")).toEqual({ text: "Empty", note: "The cart has no items" });
    });

    test("other websites cannot reach it", async () => {
        const { call } = site();
        expect((await call("/api/overview", undefined, { host: "evil.example" })).status).toBe(403);
        expect((await call("/api/save", edit, { origin: "https://evil.example" })).status).toBe(403);
        expect((await call("/api/save", edit, { "content-type": "text/plain" })).status).toBe(403);
        expect((await call("/")).status).toBe(200);
    });
});
