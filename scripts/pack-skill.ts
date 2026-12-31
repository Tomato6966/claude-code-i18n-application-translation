// Packs the skill and the whole tool into one ZIP, for skill marketplaces that do not allow code from outside the ZIP.
// `bun run pack` writes dist/i18n-translate.zip. The folder dist/ is not part of the repository.

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const folder = path.join(root, "dist", "i18n-translate");
const zip = `${folder}.zip`;
const read = (...parts: string[]) => fs.readFileSync(path.join(root, ...parts), "utf8");
const write = (name: string, text: string) => {
    fs.mkdirSync(path.dirname(path.join(folder, name)), { recursive: true });
    fs.writeFileSync(path.join(folder, name), text);
};
/** Stops when the text changed in the repository, so the ZIP never goes out half adapted. */
const swap = (text: string, from: string, to: string): string => {
    if (!text.includes(from)) throw new Error(`Not found, please update scripts/pack-skill.ts: ${from}`);
    return text.replaceAll(from, to);
};

fs.rmSync(folder, { recursive: true, force: true });
fs.rmSync(zip, { force: true });

// Not minified: reviewers must be able to read it.
const built = await Bun.build({ entrypoints: [path.join(root, "src", "cli.ts")], target: "bun" });
if (!built.success) throw new AggregateError(built.logs, "The tool could not be bundled");
const { version } = JSON.parse(read("package.json")) as { version: string };
const REPO = "github.com/Tomato6966/claude-code-i18n-application-translation";
const code = swap(await built.outputs[0]!.text(), `All options: https://${REPO}#configuration`, "All options: references/configuration.md of the skill");
const about = `// i18n-translate ${version}, bundled from TypeScript and not minified. Run it with Bun. Licences: see LICENSE.`;
// The line with #! must stay the first one.
write("scripts/i18n.js", swap(code, "#!/usr/bin/env bun\n", `#!/usr/bin/env bun\n${about}\n`));

let skill = read("skills", "i18n-translate", "SKILL.md");
skill = swap(skill, `bunx github:Tomato6966/claude-code-i18n-application-translation`, "bun <folder of this skill>/scripts/i18n.js");
skill = swap(
    skill,
    "It needs [Bun](https://bun.sh).",
    `\`scripts/i18n.js\` is part of this skill and holds the whole tool. If you save it to a temporary file, use that path instead, and keep
the file until translations and dashboard in the background have ended: the tool starts itself again for each language.
All settings are explained in \`references/configuration.md\`.

It needs Bun, and the command line program of one AI tool: Claude Code, Codex, opencode or Antigravity.`
);
write("SKILL.md", skill);

const readme = read("README.md");
const [, configuration] = /\n## Configuration\n([\s\S]*?)\n## /.exec(readme) ?? [];
if (!configuration) throw new Error("README.md has no part `Configuration`");
write("references/configuration.md", `# Configuration\n${configuration}`);
write("LICENSE", `${read("LICENSE").trim()}\n\n---\n\nscripts/i18n.js contains the package "yaml":\n\n${read("node_modules", "yaml", "LICENSE")}`);

const started = spawnSync(process.execPath, [path.join(folder, "scripts", "i18n.js"), "--help"], { encoding: "utf8" });
if (!started.stdout.includes("Usage:")) throw new Error(`The packed tool does not start: ${started.stderr}`);

const packed = spawnSync("zip", ["-qrX", zip, path.basename(folder)], { cwd: path.dirname(folder), stdio: "inherit" });
if (packed.status !== 0) throw new Error("The program `zip` is missing or failed");
console.log(`${path.relative(root, zip)}: ${Math.ceil(fs.statSync(zip).size / 1024)} KB, version ${version}`);
