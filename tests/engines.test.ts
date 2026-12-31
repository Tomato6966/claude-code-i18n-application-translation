import { afterEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { ModelUnavailableError } from "../src/translate/claudeCli";
import { askWith, parseAnswer, readAntigravity, readOpencode } from "../src/translate/engines";
import type { EngineName } from "../index";

const schema = { type: "object", required: ["translations"] };
const VARIABLES = { claude: "CLAUDE_BIN", codex: "CODEX_BIN", opencode: "OPENCODE_BIN", antigravity: "ANTIGRAVITY_BIN" };
const folders: string[] = [];

afterEach(() => {
    for (const name of Object.values(VARIABLES)) delete process.env[name];
    for (const folder of folders.splice(0)) fs.rmSync(folder, { recursive: true, force: true });
});

/** Puts a script in place of the tool. It notes its arguments and input in `seen.json`. */
function stub(engine: EngineName, body: string): () => { args: string[]; input: string } {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), "engine-"));
    folders.push(folder);
    const file = path.join(folder, "tool");
    const seen = path.join(folder, "seen.json");
    fs.writeFileSync(
        file,
        `#!${process.execPath}
const args = process.argv.slice(2);
const input = await Bun.stdin.text();
await Bun.write(${JSON.stringify(seen)}, JSON.stringify({ args, input }));
const answer = JSON.stringify({ translations: [{ id: 0, value: "Hallo" }] });
${body}
`,
        { mode: 0o755 }
    );
    process.env[VARIABLES[engine]] = file;
    return () => JSON.parse(fs.readFileSync(seen, "utf8")) as { args: string[]; input: string };
}

const ask = (engine: EngineName, model?: string) =>
    askWith({ engine, model }, "text", {})({ system: "SYSTEM", prompt: "PROMPT", schema });
const HELLO = { translations: [{ id: 0, value: "Hallo" }] };

describe("engines", () => {
    test("codex writes its answer into a file", async () => {
        const seen = stub("codex", 'await Bun.write(args[args.indexOf("--output-last-message") + 1], answer);');
        expect((await ask("codex", "some-model")).data).toEqual(HELLO);
        const { args, input } = seen();
        expect(args[0]).toBe("exec");
        expect(args.join(" ")).toContain("--sandbox read-only");
        expect(args.join(" ")).toContain("--model some-model");
        expect(input).toContain("SYSTEM");
        expect(input).toContain("PROMPT");
    });

    test("opencode answers with events", async () => {
        const seen = stub(
            "opencode",
            'console.log(JSON.stringify({ type: "text", part: { text: "```json\\n" + answer + "\\n```" } })); console.log(JSON.stringify({ type: "step_finish", part: { cost: 0.5 } }));'
        );
        expect(await ask("opencode")).toEqual({ data: HELLO, cost: 0.5 });
        expect(seen().args).not.toContain("--model");
        expect(seen().input).toContain('"required":["translations"]');
    });

    test("opencode stops at once when the allowance is used up, although the tool keeps waiting", async () => {
        stub("opencode", 'console.error("FreeUsageLimitError"); await Bun.sleep(20000);');
        expect(ask("opencode")).rejects.toBeInstanceOf(ModelUnavailableError);
    });

    test("antigravity returns structured output", async () => {
        const seen = stub("antigravity", "console.log(JSON.stringify({ structured_output: JSON.parse(answer) }));");
        expect((await ask("antigravity", "gemini")).data).toEqual(HELLO);
        expect(seen().args.at(-1)).toContain("PROMPT");
    });

    test("a missing program and a used up limit end the run", async () => {
        process.env.CODEX_BIN = "/nonexistent/codex";
        expect(ask("codex")).rejects.toBeInstanceOf(ModelUnavailableError);
        stub("antigravity", 'console.error("quota exceeded"); process.exit(1);');
        expect(ask("antigravity")).rejects.toBeInstanceOf(ModelUnavailableError);
    });

    test("a model of the config is not given to another engine", async () => {
        const seen = stub("antigravity", "console.log(answer);");
        const config = { engine: "claude" as const, model: "claude-haiku" };
        await askWith(config, "text", { engine: "antigravity" })({ system: "s", prompt: "p", schema });
        expect(seen().args).not.toContain("--model");
        expect(() => askWith(config, "text", { engine: "gpt" })).toThrow("Unknown engine");
    });
});

test("answers are read out of prose, wrong ones are refused", () => {
    expect(parseAnswer('Here: {"translations":[]} done', schema)).toEqual({ translations: [] });
    expect(() => parseAnswer('{"other":1}', schema)).toThrow("format");
    expect(() => parseAnswer("sorry", schema)).toThrow("format");
    expect(readOpencode('noise\n{"type":"error","error":{"data":{"message":"no"}}}').error).toBe("no");
    expect(readAntigravity('{"response":"{\\"translations\\":[]}"}', schema)).toEqual({ translations: [] });
});
