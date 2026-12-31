import { describe, expect, test } from "bun:test";
import { parse } from "yaml";

import type { AskModel } from "../src/translate/claudeCli";
import { parseGuide } from "../src/translate/glossary";
import type { GuideAnswer } from "../src/translate/guide";
import { cleanTerms, writeGuide } from "../src/translate/guide";
import { project, read } from "./helpers";

const term = (name: string, use: string, avoid: string[] = [], note = "") => ({ term: name, use, avoid, note });

describe("cleanTerms", () => {
    test("drops forbidden words that another term prescribes", () => {
        const answer: GuideAnswer = { style: "", terms: [term("guild", "Server", ["Gilde", "Kanal", "gilde "]), term("channel", "Kanal")] };
        expect(cleanTerms(answer, ["guild", "channel"])).toEqual({
            guild: { use: "Server", avoid: ["Gilde", "gilde"] },
            channel: { use: "Kanal" },
        });
    });

    test("refuses a guide with gaps", () => {
        expect(() => cleanTerms({ style: "", terms: [term("guild", " ")] }, ["guild", "role"])).toThrow("guild, role");
    });
});

test("writeGuide keeps files that people have edited", async () => {
    const config = project({ "languages/_terms.yml": "guild: a server\n", "languages/de/_style.md": "Mine\n" });
    const ask: AskModel = async () => ({ data: { style: "Theirs", terms: [term("guild", "Server", ["Gilde"])] }, cost: 0.1 });
    expect(await writeGuide(config, "de", ask)).toBe(0.1);
    expect(read(config.dir, "languages/de/_style.md")).toBe("Mine\n");
    expect(parse(read(config.dir, "languages/de/_glossary.yml"))).toEqual({
        terms: { guild: { use: "Server", avoid: ["Gilde"] } },
    });
});

describe("words without borders", () => {
    const lint = (avoid: string, text: string) => parseGuide("", `terms: { x: { use: y, avoid: [${avoid}] } }`).lint(text);

    test("finds words inside Chinese, Japanese and Thai sentences", () => {
        expect(lint("公会", "这个公会没有频道")).toHaveLength(1);
        expect(lint("กิลด์", "ในกิลด์นี้")).toHaveLength(1);
    });

    test("does not cut Indic words at a vowel sign", () => {
        expect(lint("गाना", "गाना बजाओ")).toHaveLength(1);
        expect(lint("गान", "गाना बजाओ")).toHaveLength(0);
    });
});
