// Looks inside ICU messages: the forms of {n, plural, ...}, the options of {x, select, ...} and the text of each one.

const KEYWORDS = ["zero", "one", "two", "few", "many", "other"];
const TAG = /<\/?([A-Za-z0-9][\w.-]*)(?:\s[^<>]*)?\/?>/g;
/** Forms that only fractions or millions need, such as `many` in French, are not asked for. */
const HIGHEST_COUNT = 1000;

interface Argument {
    name: string;
    /** plural, selectordinal, select, number, date ... */
    type?: string;
    offset: number;
    branches: Map<string, Message>;
}

interface Message {
    /** The text without its arguments. */
    literal: string;
    args: Argument[];
}

const isPlural = ({ type }: Argument) => type === "plural" || type === "selectordinal";
const isChoice = (arg: Argument) => isPlural(arg) || arg.type === "select";
const label = ({ name, type }: Argument) => (type ? `{${name}, ${type}, ...}` : `{${name}}`);

/** Index of the brace that closes the one at `start`, or -1. */
function closing(text: string, start: number): number {
    let depth = 0;
    for (let index = start; index < text.length; index++) {
        if (text[index] === "{") depth++;
        else if (text[index] === "}" && --depth === 0) return index;
    }
    return -1;
}

function parseArgument(inner: string): Argument {
    const [, name = "", type, body = ""] = /^([^,]*)(?:,([^,]*)(?:,([\s\S]*))?)?$/.exec(inner) ?? [];
    const arg: Argument = { name: name.trim(), ...(type && { type: type.trim() }), offset: 0, branches: new Map() };
    if (!isChoice(arg)) return arg;
    const offset = /^\s*offset:\s*(\d+)/.exec(body);
    arg.offset = Number(offset?.[1] ?? 0);
    for (let index = offset?.[0].length ?? 0; index < body.length; ) {
        const start = body.indexOf("{", index);
        const end = start < 0 ? -1 : closing(body, start);
        if (end < 0) break;
        arg.branches.set(body.slice(index, start).trim(), parse(body.slice(start + 1, end)));
        index = end + 1;
    }
    return arg;
}

function parse(text: string): Message {
    const message: Message = { literal: "", args: [] };
    for (let index = 0; index < text.length; index++) {
        const end = text[index] === "{" ? closing(text, index) : -1;
        if (end < 0) message.literal += text[index];
        else {
            message.args.push(parseArgument(text.slice(index + 1, end)));
            index = end;
        }
    }
    return message;
}

function pluralRules(language: string, type: string): Intl.PluralRules | undefined {
    try {
        const code = language.replaceAll("_", "-");
        // An unknown language would silently get the rules of this computer's language.
        if (!Intl.PluralRules.supportedLocalesOf(code).length) return undefined;
        return new Intl.PluralRules(code, { type: type === "selectordinal" ? "ordinal" : "cardinal" });
    } catch {
        return undefined;
    }
}

/** Form -> how many whole numbers use it. Numbers with a text of their own, such as `=0`, do not count. */
function formsNeeded(arg: Argument, language: string): Map<string, number> {
    const forms = new Map<string, number>();
    const rules = pluralRules(language, arg.type!);
    for (let count = 0; rules && count <= HIGHEST_COUNT; count++) {
        if (arg.branches.has(`=${count}`)) continue;
        const form = rules.select(Math.abs(count - arg.offset));
        forms.set(form, (forms.get(form) ?? 0) + 1);
    }
    return forms;
}

/** Whether a form shows the number, as # or as {count}. */
const showsNumber = (message: Message, count: string): boolean =>
    message.literal.includes("#") ||
    message.args.some(
        arg =>
            (arg.name === count && !isChoice(arg)) ||
            (arg.type === "select" && [...arg.branches.values()].some(branch => showsNumber(branch, count)))
    );

const tagsOf = ({ literal }: Message) =>
    [...literal.matchAll(TAG)].map(([tag, name]) => `<${tag.startsWith("</") ? "/" : ""}${name}${tag.endsWith("/>") ? "/" : ""}>`);

/** Problems a message has on its own, in any language. */
function checkOwn(message: Message, problems: string[]): void {
    for (const arg of message.args.filter(isChoice)) {
        if (!arg.branches.has("other")) problems.push(`${label(arg)} needs the form \`other\``);
        for (const [form, branch] of arg.branches) {
            if (isPlural(arg) && !KEYWORDS.includes(form) && !/^=\d+$/.test(form))
                problems.push(`${label(arg)} has the unknown form \`${form}\`; allowed are ${KEYWORDS.join(", ")} and =1`);
            checkOwn(branch, problems);
        }
    }
}

function compareChoice(source: Argument, own: Argument, language: string | undefined, problems: string[]): void {
    const where = label(own);
    if (own.type === "select") {
        for (const option of source.branches.keys())
            if (option !== "other" && !own.branches.has(option)) problems.push(`${where} lacks the option \`${option}\``);
        for (const option of own.branches.keys())
            if (option !== "other" && !source.branches.has(option))
                problems.push(`${where} has the option \`${option}\`, which the source text does not have; keep options untranslated`);
    }

    const needed = isPlural(own) && language ? formsNeeded(own, language) : new Map<string, number>();
    // A source text with nothing but `other` and exact numbers is worded to fit every number.
    const oneForAll = [...source.branches.keys()].every(form => form === "other" || form.startsWith("="));
    for (const form of oneForAll ? [] : needed.keys())
        if (form !== "other" && !own.branches.has(form)) problems.push(`${where} lacks the form \`${form}\`, which this language needs`);

    const general = source.branches.get("other");
    if (!general) return;
    const known = [...source.branches.values()];
    for (const [form, branch] of own.branches) {
        const model = source.branches.get(form) ?? general;
        const place = `${where}, form \`${form}\``;
        let numberLeftOut = false;
        if (isPlural(own) && showsNumber(general, own.name) && !showsNumber(branch, own.name)) {
            // "a bike" is fine where the form means exactly one number. Russian `one` is also 21, so it must show it.
            numberLeftOut = form.startsWith("=") || (form !== "other" && (needed.get(form) ?? 0) <= 1);
            if (!numberLeftOut) problems.push(`${place} does not show the number, write #`);
        }
        const isNumber = (arg: Argument) => isPlural(own) && arg.name === own.name && !isChoice(arg);
        const has = (message: Message, wanted: Argument) => message.args.some(arg => label(arg) === label(wanted));
        const once = (args: Argument[]) => [...new Map(args.map(arg => [label(arg), arg])).values()];
        for (const arg of once(model.args)) if (!isNumber(arg) && !has(branch, arg)) problems.push(`${place} lacks ${label(arg)}`);
        for (const arg of once(branch.args))
            if (!isNumber(arg) && !known.some(message => has(message, arg)))
                problems.push(`${place} has ${label(arg)}, which the source text does not have there`);

        const tags = tagsOf(branch);
        if (!numberLeftOut)
            for (const tag of new Set(tagsOf(model))) if (!tags.includes(tag)) problems.push(`${place} lacks the tag ${tag}`);
        for (const tag of new Set(tags))
            if (!known.some(message => tagsOf(message).includes(tag)))
                problems.push(`${place} has the tag ${tag}, which the source text does not have there`);
        compare(model, branch, language, problems);
    }
}

function compare(source: Message, own: Message, language: string | undefined, problems: string[]): void {
    const open = source.args.filter(isChoice);
    for (const arg of own.args.filter(isChoice)) {
        const index = open.findIndex(candidate => label(candidate) === label(arg));
        // Without a partner the check of the variables reports it.
        if (index >= 0) compareChoice(open.splice(index, 1)[0]!, arg, language, problems);
    }
}

/** What is wrong inside the plurals and choices of a text. Without `value` the source text itself is checked. */
export function icuProblems(source: string, value?: string, language?: string): string[] {
    const problems: string[] = [];
    const own = parse(value ?? source);
    checkOwn(own, problems);
    if (value !== undefined) compare(parse(source), own, language, problems);
    return [...new Set(problems)];
}
