// The command line tools that can translate. Each one uses its own sign-in, so no API key is needed here.

import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { ENGINES } from "../config.ts";
import type { EngineName, TranslationConfig } from "../types.ts";
import { claudeCli, ModelUnavailableError, TIMEOUT_MS } from "./claudeCli.ts";
import type { AskModel } from "./claudeCli.ts";

interface Choice {
    model?: string;
    effort: string;
}

interface Finished {
    status: number | null;
    out: string;
    err: string;
}

/** `folder` is empty, which keeps the instructions of a project (AGENTS.md) out of the prompt. */
function runTool(command: string, args: string[], input: string, folder: string, more: { env?: Record<string, string>; fatal?: RegExp } = {}): Promise<Finished> {
    return new Promise((resolve, reject) => {
        const child = spawn(command, args, {
            cwd: folder,
            env: { ...process.env, ...more.env },
            stdio: ["pipe", "pipe", "pipe"],
            timeout: TIMEOUT_MS,
        });
        let out = "";
        let err = "";
        child.stdout.setEncoding("utf8").on("data", chunk => (out += chunk));
        child.stderr.setEncoding("utf8").on("data", chunk => {
            err += chunk;
            // Some tools keep waiting after an error that will not go away.
            if (more.fatal?.test(err)) child.kill();
        });
        child.on("error", error => reject(new ModelUnavailableError(`Could not start ${command}: ${error.message}`)));
        child.on("close", status => resolve({ status, out, err }));
        child.stdin.on("error", () => {});
        child.stdin.end(input);
    });
}

const UNAVAILABLE = /usage limit|rate limit|quota|credit|not logged in|log ?in|sign ?in|unauthori[sz]ed|authenticat/i;

function failure(tool: string, { status, out, err }: Finished): Error {
    const message = `${tool} ended with status ${status}: ${(err || out).trim().slice(-300)}`;
    return UNAVAILABLE.test(message) ? new ModelUnavailableError(message) : new Error(message);
}

/** Reads the JSON object out of an answer that may have a code fence or a sentence around it. */
export function parseAnswer(text: string, schema: object): unknown {
    const start = text.indexOf("{");
    const end = text.lastIndexOf("}");
    const { required = [] } = schema as { required?: string[] };
    try {
        const data = JSON.parse(text.slice(start, end + 1)) as Record<string, unknown>;
        if (required.every(name => Object.hasOwn(data, name))) return data;
    } catch {
        // reported below
    }
    throw new Error("The answer did not match the expected format");
}

/** For tools without a separate system prompt. */
const joined = (system: string, prompt: string, schema?: object) =>
    [
        system,
        "Answer from the text alone. Do not use tools and do not read or write files.",
        schema && `Answer only with one JSON object that matches this JSON schema, without any other text:\n${JSON.stringify(schema)}`,
        `# Input\n${prompt}`,
    ]
        .filter(Boolean)
        .join("\n\n");

async function inEmptyFolder<T>(work: (folder: string) => Promise<T>): Promise<T> {
    const folder = mkdtempSync(path.join(tmpdir(), "i18n-"));
    try {
        return await work(folder);
    } finally {
        rmSync(folder, { recursive: true, force: true });
    }
}

export const codexArgs = ({ model, effort }: Choice, schemaFile: string, answerFile: string): string[] => [
    ...["exec", "--ephemeral", "--skip-git-repo-check", "--ignore-user-config", "--ignore-rules"],
    ...["--sandbox", "read-only", "--color", "never", "--effort", effort],
    ...(model ? ["--model", model] : []),
    ...["--output-schema", schemaFile, "--output-last-message", answerFile, "-"],
];

const codex = (choice: Choice): AskModel => ({ system, prompt, schema }) =>
    inEmptyFolder(async folder => {
        const schemaFile = path.join(folder, "schema.json");
        const answerFile = path.join(folder, "answer.json");
        writeFileSync(schemaFile, JSON.stringify(schema));
        const args = codexArgs(choice, schemaFile, answerFile);
        const result = await runTool(process.env.CODEX_BIN || "codex", args, joined(system, prompt), folder);
        if (result.status !== 0) throw failure("codex", result);
        return { data: parseAnswer(readFileSync(answerFile, "utf8"), schema), cost: 0 };
    });

interface OpencodeEvent {
    type?: string;
    part?: { text?: string; cost?: number };
    error?: { name?: string; data?: { message?: string } };
}

export function readOpencode(out: string): { text: string; cost: number; error?: string } {
    const result: { text: string; cost: number; error?: string } = { text: "", cost: 0 };
    for (const line of out.split("\n")) {
        if (!line.startsWith("{")) continue;
        let event: OpencodeEvent;
        try {
            event = JSON.parse(line) as OpencodeEvent;
        } catch {
            continue;
        }
        if (event.type === "text") result.text += event.part?.text ?? "";
        else if (event.type === "step_finish") result.cost += event.part?.cost ?? 0;
        else if (event.type === "error") result.error = event.error?.data?.message ?? event.error?.name ?? "unknown error";
    }
    return result;
}

/** Sign-in and payment errors, and an empty free or paid allowance. */
const OPENCODE_FATAL = /FreeUsageLimitError|usage limit reached|"statusCode":40[123]\b|ProviderModelNotFoundError/i;

const opencode = ({ model }: Choice): AskModel => ({ system, prompt, schema }) =>
    inEmptyFolder(async folder => {
        const args = ["run", "--format", "json", "--print-logs", "--log-level", "ERROR", ...(model ? ["--model", model] : [])];
        const env = { OPENCODE_CONFIG_CONTENT: JSON.stringify({ permission: { "*": "deny" }, share: "disabled" }) };
        const result = await runTool(process.env.OPENCODE_BIN || "opencode", args, joined(system, prompt, schema), folder, {
            env,
            fatal: OPENCODE_FATAL,
        });
        const refused = OPENCODE_FATAL.exec(result.err)?.[0];
        if (refused) throw new ModelUnavailableError(`opencode cannot reach the model: ${refused}`);
        const { text, cost, error } = readOpencode(result.out);
        if (error || result.status !== 0) throw failure("opencode", { ...result, err: error ?? result.err });
        return { data: parseAnswer(text, schema), cost };
    });

const antigravity = ({ model, effort }: Choice): AskModel => ({ system, prompt, schema }) =>
    inEmptyFolder(async folder => {
        const args = [
            ...["--output-format", "json", "--json-schema", JSON.stringify(schema), "--mode", "plan"],
            ...(model ? ["--model", model] : ["--effort", effort]),
            ...["--print", joined(system, prompt)],
        ];
        const result = await runTool(process.env.ANTIGRAVITY_BIN || "agy", args, "", folder);
        if (result.status !== 0) throw failure("agy", result);
        return { data: readAntigravity(result.out, schema), cost: 0 };
    });

/** The answer is in `structured_output`, or as text in `response` or `result`. */
export function readAntigravity(out: string, schema: object): unknown {
    const data = parseAnswer(out, {}) as Record<string, unknown>;
    if (typeof data.structured_output === "object" && data.structured_output) return data.structured_output;
    const text = [data.response, data.result].find(value => typeof value === "string") as string | undefined;
    return parseAnswer(text ?? out, schema);
}

type Purpose = "text" | "guide";

/** Many texts: a small model is enough. The guide is a few hundred decisions all texts depend on: a stronger one. */
const CLAUDE_MODELS: Record<Purpose, string> = { text: "claude-haiku-5-5", guide: "claude-sonnet-5-6" };

/** Options win over the config file. Without a model, every tool but Claude Code uses the one it is set to. */
export function askWith(
    config: Pick<TranslationConfig, "engine" | "model" | "guideModel">,
    purpose: Purpose,
    options: { engine?: string; model?: string; effort?: string }
): AskModel {
    const engine = (options.engine ?? config.engine) as EngineName;
    if (!ENGINES.includes(engine)) throw new Error(`Unknown engine "${engine}". Known: ${ENGINES.join(", ")}`);
    // Model names of the config file belong to the engine of the config file.
    const configured = engine === config.engine ? (purpose === "guide" ? config.guideModel : config.model) : undefined;
    const model = options.model ?? configured;
    const effort = options.effort ?? "medium";
    if (engine === "claude") return claudeCli({ model: model ?? CLAUDE_MODELS[purpose], effort });
    return { codex, opencode, antigravity }[engine]({ model, effort });
}
