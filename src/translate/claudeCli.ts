import { spawn } from "node:child_process";
import { tmpdir } from "node:os";

export interface ModelAnswer {
    data: unknown;
    /** List price in US dollars. A Claude plan is charged against its limits instead. */
    cost: number;
}

/** Everything the translator needs from a model, so another provider can take its place. */
export type AskModel = (request: { system: string; prompt: string; schema: object }) => Promise<ModelAnswer>;

/** The model cannot be reached at all (limit used up, not signed in): stop instead of trying the next batch. */
export class ModelUnavailableError extends Error {}

export const TIMEOUT_MS = 5 * 60_000;

export function claudeCli({ model, effort }: { model: string; effort: string }): AskModel {
    return ({ system, prompt, schema }) =>
        new Promise((resolve, reject) => {
            const child = spawn(
                process.env.CLAUDE_BIN || "claude",
                [
                    "-p",
                    ...["--model", model, "--effort", effort],
                    ...["--system-prompt", system, "--json-schema", JSON.stringify(schema), "--output-format", "json"],
                    // A plain model call: no tools, no MCP servers, no personal settings (they may point to another model).
                    ...["--tools", "", "--strict-mcp-config", "--setting-sources", "", "--no-session-persistence"],
                ],
                // The temp folder keeps a project's CLAUDE.md out of the prompt.
                { cwd: tmpdir(), stdio: ["pipe", "pipe", "pipe"], timeout: TIMEOUT_MS }
            );
            let out = "";
            let err = "";
            child.stdout.setEncoding("utf8").on("data", chunk => (out += chunk));
            child.stderr.setEncoding("utf8").on("data", chunk => (err += chunk));
            child.on("error", error =>
                reject(new ModelUnavailableError(`Could not start the claude command: ${error.message}`))
            );
            child.on("close", status => {
                let result: any;
                try {
                    result = JSON.parse(out);
                } catch {
                    return reject(new Error(`claude ended with status ${status}: ${(err || out).trim().slice(0, 300)}`));
                }
                if (result.is_error || status !== 0) {
                    const message = String(result.result ?? result.subtype ?? "unknown error").slice(0, 300);
                    const unavailable = /limit|log ?in|auth|credit|quota/i.test(message);
                    return reject(unavailable ? new ModelUnavailableError(message) : new Error(message));
                }
                if (!result.structured_output) return reject(new Error("The answer did not match the expected format"));
                resolve({ data: result.structured_output, cost: result.total_cost_usd ?? 0 });
            });
            // The process may already be gone; "close" reports why.
            child.stdin.on("error", () => {});
            child.stdin.end(prompt);
        });
}
