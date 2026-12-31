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

describe("inside ICU plurals and choices", () => {
    const problems = (text: string, value: string, language?: string) =>
        checkText(rules("icu"), "a.b", { text }, value, language).map(issue => `${issue.code}: ${issue.message}`);
    const bikes = "{n, plural, one {# bike for {name}} other {# bikes for {name}}}";

    test("asks for the forms the language needs", () => {
        const [few, many, ...rest] = problems(bikes, "{n, plural, one {# вел {name}} other {# вел {name}}}", "ru").sort();
        expect(few).toContain("lacks the form `few`");
        expect(many).toContain("lacks the form `many`");
        expect(rest).toEqual([]);
        expect(problems(bikes, "{n, plural, one {# a {name}} few {# b {name}} many {# c {name}} other {# d {name}}}", "ru")).toEqual([]);
        expect(problems(bikes, "{n, plural, other {{name}: #}}", "ja")).toEqual([]);
    });
    test("does not ask for forms of fractions and millions", () => {
        expect(problems(bikes, "{n, plural, one {# vélo {name}} other {# vélos {name}}}", "fr")).toEqual([]);
        expect(problems(bikes, "{n, plural, one {# a {name}} few {# b {name}} other {# c {name}}}", "cs")).toEqual([]);
    });
    test("an exact number replaces the form it stands for", () => {
        expect(problems(bikes, "{n, plural, =1 {ein Rad {name}} other {# Räder {name}}}", "de")).toEqual([]);
        expect(problems(bikes, "{n, plural, =1 {a {name}} few {# b {name}} many {# c {name}} other {# d {name}}}", "ru")).toHaveLength(1);
    });
    test("a source text with one form for all numbers needs no more forms", () => {
        expect(problems("{n, plural, =0 {none} other {bikes: #}}", "{n, plural, =0 {нет} other {всего: #}}", "ru")).toEqual([]);
    });
    test("unknown languages are not guessed", () => {
        for (const code of ["xx", "EnglishUS", undefined]) expect(problems(bikes, "{n, plural, other {# {name}}}", code)).toEqual([]);
    });
    test("codes with an underscore work", () => expect(problems(bikes, "{n, plural, other {# {name}}}", "pt_BR")).toHaveLength(1));
    test("ordinals have their own forms", () => {
        const text = "{n, selectordinal, one {#st} two {#nd} few {#rd} other {#th}}";
        expect(problems(text, "{n, selectordinal, other {#.}}", "de")).toEqual([]);
        expect(problems(text, "{n, selectordinal, other {#e}}", "fr")).toHaveLength(1);
    });
    test("variables must stay in every form", () => {
        expect(problems(bikes, "{n, plural, one {# Rad} other {# Räder für {name}}}", "de")[0]).toContain("form `one` lacks {name}");
        expect(problems(bikes, "{n, plural, one {# {name}} other {# {nam} {name}}}", "de")[0]).toContain("has {nam}");
    });
    test("the number must be shown unless the form means one number", () => {
        expect(problems(bikes, "{n, plural, one {ein Rad {name}} other {# Räder {name}}}", "de")).toEqual([]);
        expect(problems(bikes, "{n, plural, one {ein Rad {name}} other {Räder {name}}}", "de")[0]).toContain("does not show the number");
        expect(problems(bikes, "{n, plural, one {вел {name}} few {# {name}} many {# {name}} other {# {name}}}", "ru")).toHaveLength(1);
        expect(problems(bikes, "{n, plural, one {{n} Rad {name}} other {{n} Räder {name}}}", "de")).toEqual([]);
        const arabic = "{n, plural, zero {لا {name}} one {دراجة {name}} two {دراجتان {name}} few {# {name}} many {# {name}} other {# {name}}}";
        expect(problems(bikes, arabic, "ar")).toEqual([]);
    });
    test("options of a choice stay untranslated", () => {
        const text = "{g, select, male {He} other {They}}";
        expect(problems(text, "{g, select, male {Er} other {Sie}}", "de")).toEqual([]);
        expect(problems(text, "{g, select, männlich {Er} other {Sie}}", "de")).toHaveLength(2);
    });
    test("tags must stay in every form", () => {
        const text = "{n, plural, one {<b>#</b> bike} other {<b>#</b> bikes}}";
        expect(problems(text, "{n, plural, one {<b>#</b> Rad} other {<b>#</b> Räder}}", "de")).toEqual([]);
        expect(problems(text, "{n, plural, one {ein Rad} other {<b>#</b> Räder}}", "de")).toEqual([]);
        expect(problems(text, "{n, plural, one {<b>#</b> Rad} other {# Räder}}", "de")).toHaveLength(2);
    });
    test("looks into nested plurals", () => {
        const text = "{g, select, male {{n, plural, one {his # bike} other {his # bikes}}} other {{n, plural, one {# bike} other {# bikes}}}}";
        const good = text.replaceAll("his", "sein").replaceAll("bike", "Rad");
        expect(problems(text, good, "de")).toEqual([]);
        expect(problems(text, good.replace("sein # Rads", "Rads"), "de")[0]).toContain("does not show the number");
        expect(problems(text, good.replace("one {# Rad}", "eins {# Rad}"), "de").length).toBeGreaterThan(0);
    });
    test("offset and formatted numbers", () => {
        const text = "{n, plural, offset:1 =0 {nobody} =1 {{name}} one {{name} and # more} other {{name} and # more}} {d, date, short}";
        expect(problems(text, text.replaceAll("and", "und"), "de")).toEqual([]);
    });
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
