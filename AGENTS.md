# Working on this repository

Read `README.md` first. The skill that users install is `skills/i18n-translate/SKILL.md`: keep it and `INSTALL_WITH_AI.md` in line with the commands.

- Plain language in all texts and documents: short sentences, everyday words.
- After code changes: `bun run typecheck` and `bun run test`. After changes to the example: `bun ../../src/cli.ts check` in it.
- `src/checks.ts`, `src/keys.ts` and `src/types.ts` must run in a browser too: no Node imports. They also have copies in other
  projects, so put new rules into `src/syntax.ts`.
- Never translate by hand in a conversation; run the tool.
- `bun run pack` builds `dist/i18n-translate.zip`, the skill with the whole tool inside, for marketplaces. It is not in Git.
- The version is in `package.json`, `plugin.json`, `.claude-plugin/plugin.json` and `.codex-plugin/plugin.json`.
