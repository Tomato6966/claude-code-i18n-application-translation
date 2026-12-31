import { describe, expect, test } from "bun:test";
import { checkSourceText, checkText } from "../index";
import type { Placeholders, TextRules } from "../index";

const rules = (placeholders: Placeholders): TextRules => ({
    app: { name: "Shop", description: "a shop", keep: [], rules: [] },
    placeholders,
    markup: "text",
});
const codes = (style: Placeholders, text: string, value: string, max?: number) =>
    checkText(rules(style), "a.b", { text, ...(max && { max }) }, value).map(issue => issue.code);

describe("double braces", () => {
    test("accepts moved variables, with or without spaces", () => {
        expect(codes("double", "Hi {{name}}, {{ count }} new", "{{count}} neue, {{name}}")).toEqual([]);
    });
    test("reports a lost variable as the app writes it", () => {
        const [issue] = checkText(rules("double"), "a.b", { text: "Hi {{name}}" }, "Hallo");
        expect(issue).toMatchObject({ code: "variables", level: "error", key: "a.b" });
        expect(issue!.message).toContain("{{name}}");
    });
    test("reports half a variable", () => expect(codes("double", "Hi {{name}}", "Hallo {{name}")).toEqual(["double-braces"]));
    test("keeps references to other texts", () => expect(codes("double", "$t(cart.title) x", "x")).toEqual(["variables"]));
});

describe("percent", () => {
    test("knows the usual forms", () => {
        for (const mark of ["%s", "%d", "%1$s", "%(name)s", "%{name}", "%.2f"]) {
            expect(codes("percent", `Hi ${mark}`, `Hallo ${mark}`)).toEqual([]);
            expect(codes("percent", `Hi ${mark}`, "Hallo")).toEqual(["variables"]);
        }
    });
    test("a percent sign is no variable", () => expect(codes("percent", "20% off", "20 % Rabatt")).toEqual([]));
});

describe("icu", () => {
    const english = "{count, plural, one {# item} other {# items}} in {place}";
    test("plural forms may differ between languages", () => {
        expect(codes("icu", english, "{place}: {count, plural, one {# вещь} few {# вещи} many {# вещей} other {# вещи}}")).toEqual([]);
    });
    test("needs the form `other`", () => {
        expect(codes("icu", english, "{place}: {count, plural, one {# Artikel}}")).toEqual(["plural"]);
        expect(checkSourceText(rules("icu"), "a.b", { text: "{n, select, a {x}}" }).map(issue => issue.code)).toEqual(["plural"]);
    });
    test("a plural must stay a plural", () => expect(codes("icu", english, "{count} in {place}")).toContain("variables"));
    test("reports unbalanced braces", () => expect(codes("icu", english, "{count, plural, other {#} {place}")).toContain("braces"));
});

describe("text", () => {
    test("tags must stay", () => {
        expect(codes("single", "Read <1>this</1><br/>", "Lies <1>das</1><br/>")).toEqual([]);
        expect(codes("single", "Read <b>this</b>", "Lies <b>das")).toEqual(["tags"]);
    });
    test("counts the length with the variables as they are", () => {
        expect(codes("double", "{{a}}", "{{a}}12", 7)).toEqual([]);
        expect(codes("double", "{{a}}", "{{a}}123", 7)).toEqual(["too-long"]);
    });
    test("Discord limits do not apply", () => {
        expect(checkText(rules("single"), "x.localization.y", { text: "a" }, "b".repeat(150))).toEqual([]);
    });
});
