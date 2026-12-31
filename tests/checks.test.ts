import { describe, expect, test } from "bun:test";
import { checkSource, checkTranslation } from "../index";
import type { SourceEntry } from "../index";

const rules = (english: string | SourceEntry, value: string, level: "error" | "warning", key = "a.b.c") =>
    checkTranslation(key, typeof english === "string" ? { text: english } : english, value)
        .filter(issue => issue.level === level)
        .map(issue => issue.code);

describe("errors", () => {
    test.each([
        ["Hi", "  ", "empty"],
        ["Hi", "Hallo {", "braces"],
        ["Hi {a}", "Hallo {{a}}", "double-braces"],
        ["Hi {a}", "Hallo", "variables"],
        ["Hi {a}", "Hallo {a} {a}", "variables"],
        ["Hi", "Hallo {b}", "variables"],
        ["Use `/play`", "Nutze `/spielen`", "command"],
        ["See https://x.test/a", "Siehe https://x.test/b", "url"],
        ["See <https://x.test>", "Siehe < https://x.test>", "autolink"],
        ["Hi", "Ha\uE000llo", "private-use"],
        ["Hi", "Ha\u0007llo", "control-character"],
        ["Hi", "Hallo __VAR_0__", "mask-token"],
        ["Hi", "Hallo [[1]]", "mask-token"],
        ["Hi", "\nHallo", "leading-newline"],
        ["Hi", "१. Hallo", "numeral"],
        ["Hi (there)", "Hallo (du…", "cut-bracket"],
    ])("%p -> %p is a %s error", (english, value, code) => {
        expect(rules(english, value, "error")).toContain(code);
    });

    test("a good translation has none", () => {
        const english = "**Hi** {a}, use `/play` at https://x.test\n> <@1>";
        expect(checkTranslation("a.b.c", { text: english }, english.replace("Hi", "Hallo").replace("use", "nutze"))).toEqual(
            []
        );
    });

    test("max and Discord's 100 characters", () => {
        const long = "x".repeat(101);
        expect(rules({ text: "Hi", max: 3 }, "Hallo", "error")).toEqual(["too-long"]);
        expect(rules("Hi", long, "error", "a.localization.description")).toEqual(["too-long"]);
        expect(rules("Hi", long, "error", "a.b.description")).toEqual([]);
        expect(rules("y".repeat(101), long, "error", "a.localization.description")).toEqual([]);
        expect(checkSource("a.localization.description", { text: long }).map(i => i.code)).toEqual(["too-long"]);
    });

    test("English is checked on its own", () => {
        expect(checkSource("a.b", { text: "Hi {name}" })).toEqual([]);
        expect(checkSource("a.b", { text: "" }).map(i => i.code)).toEqual(["empty"]);
    });
});

describe("warnings", () => {
    test.each([
        ["**a**", "a", "markdown"],
        ["`a`", "a", "markdown"],
        ["__a__", "a", "markdown"],
        ["~~a~~", "a", "markdown"],
        ["||a||", "a", "markdown"],
        ["a\nb", "a b", "line-count"],
        ["> a\nb", "a\nb", "quote-lines"],
        ["a: ", "a:", "whitespace"],
        ["by <@1>", "von <@2>", "discord-token"],
        ["at <t:1:R>", "um", "discord-token"],
        ["<:ok:123> done", "fertig", "discord-token"],
        ["this is English", "this is English", "untranslated"],
    ])("%p -> %p is a %s warning", (english, value, code) => {
        expect(rules(english, value, "warning")).toContain(code);
        expect(rules(english, value, "error")).toEqual([]);
    });

    test("short and variable-only texts may stay as they are", () => {
        for (const text of ["Server Boost", "{a} {b} {c}"]) expect(rules(text, text, "warning")).toEqual([]);
    });
});
