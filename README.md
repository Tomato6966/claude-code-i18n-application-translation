# claude-code-i18n-application-translation

**Translate your app into any language with the AI tool you already use. Review the result in a local dashboard.**

[![Tests](https://github.com/Tomato6966/claude-code-i18n-application-translation/actions/workflows/test.yml/badge.svg)](https://github.com/Tomato6966/claude-code-i18n-application-translation/actions/workflows/test.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-0b6b4f.svg)](LICENSE)

It connects to the JSON language files of your app (i18next, next-intl, vue-i18n, FormatJS and similar), translates what is
missing or outdated, and checks every variable. It runs with **Claude Code, Codex, opencode or Antigravity** and their own
sign-in, so you need no API key and no translation service.

![One prompt sets up the app and translates 96 texts. In the dashboard a text is approved, another gets a comment, and the AI follows it](docs/demo.gif)

## Install with AI

Paste this into your AI tool, in the folder of your app. It sets up everything and asks you when needed:

```text
Set up AI translation for this app.
Read https://raw.githubusercontent.com/Tomato6966/claude-code-i18n-application-translation/main/INSTALL_WITH_AI.md
and follow the part "Instructions for the AI" step by step.
Ask me before you install a program or start a large translation.
Languages: German, French, Japanese
```

[INSTALL_WITH_AI.md](INSTALL_WITH_AI.md) explains what happens and has more prompts for daily use.

## Quick start by hand

You need [Bun](https://bun.sh) and one of the four AI tools. In the folder of your app:

```bash
bunx github:Tomato6966/claude-code-i18n-application-translation init --languages de,fr,ja
bunx github:Tomato6966/claude-code-i18n-application-translation all
bunx github:Tomato6966/claude-code-i18n-application-translation dashboard
```

`init` finds your JSON files and keeps the translations you have. `all` translates. `dashboard` opens the review.

Or install the skill and say **"translate my app into German and French"**:

| Tool | Install |
| --- | --- |
| Claude Code | `claude plugin install i18n-translate --marketplace Tomato6966/claude-code-i18n-application-translation` |
| Codex | `codex plugin marketplace add Tomato6966/claude-code-i18n-application-translation` and then `codex plugin add i18n-translate@tomato-i18n` |
| Antigravity | `git clone https://github.com/Tomato6966/claude-code-i18n-application-translation` and then `agy plugin install ./claude-code-i18n-application-translation` |
| opencode, or several tools at once | `npx skills add Tomato6966/claude-code-i18n-application-translation` |

## Why use it

**It saves tokens.** Asking an agent to translate a JSON file makes a large model read and write the whole file, again and
again. Here a program finds the open texts and sends only those, in small calls to a small model, without tools or chat
history. Change one sentence, and one sentence is translated.

| Measured with Claude Haiku 5.5, list prices | Cost |
| --- | --- |
| 3,600 texts into one language | about $0.60 |
| 32 texts into 4 languages, with style guides and terms ([example](examples/bike-rental)) | $0.17, in 54 seconds |
| One text again after a comment | $0.001 |

With a subscription, the use counts towards its limits instead.

**It understands your app.** The AI reads your texts once and decides which belong together and which words need one fixed
translation. Texts of one screen are then translated together, so "ride", "dock" or "plan" keep their meaning. You can correct
both decisions in a YAML file.

**It does not break your app.** Every answer is checked by a program: variables, tags, links, plural forms, length. A wrong
answer goes back with the reason. What still fails is reported and never written.

**People stay in charge.** In the dashboard you approve, correct or comment. The next run answers your comments and follows your
style guide. Approved texts are only replaced when the source text changes or you ask for it.

**It fits into Git.** Texts are small YAML files, one per part of the app and language, so changes are easy to read and merge.
Your app keeps loading the same JSON files as before.

## Review in the dashboard

![The dashboard shows how much of each language is translated and approved](docs/dashboard-overview.png)

![Source text and translation side by side, with buttons to approve, comment and explain](docs/dashboard-review.png)

| You do | What happens |
| --- | --- |
| **Approve** or correct a text | It is saved as `reviewed`, and the JSON file of your app is updated |
| **Ask AI to redo**, with a comment | The next run translates the text again and follows the comment |
| **Explain text** | Translators of all languages get your explanation |
| Change the **style guide** or a **fixed term** | All later runs follow it; `translate <lang> --fix` redoes texts that break it |

The dashboard runs only on your computer and never calls an AI by itself.

## How it works

```mermaid
flowchart LR
    json[JSON files of your app] -->|init, import| yaml[YAML texts]
    yaml -->|missing, outdated, commented| ai[Your AI tool]
    guide[Groups, terms, style guide] --> ai
    ai --> check{Checks}
    check -->|problem| ai
    check -->|fine| yaml
    yaml -->|build| json
    people[Dashboard] -->|approve, correct, comment| yaml
    people --> guide
```

After `init` your app has a new folder:

```
i18n/translations.config.yml          languages and settings
i18n/languages/_groups.yml            which texts belong together, written by the AI
i18n/languages/_terms.yml             words that need one fixed translation, written by the AI
i18n/languages/en/checkout/form.yml   source texts: checkout.form.*
i18n/languages/de/checkout/form.yml   German texts for the same keys
i18n/languages/de/_style.md           style guide for German
i18n/languages/de/_glossary.yml       fixed terms for German
```

A source text can carry help for translators. A translation remembers which source text it was made from:

```yaml
# en/ride/_index.yml                        # de/ride/_index.yml
hold:                                       hold:
  text: Hold for {{minutes}} min              source: 8f3a1c20     # fingerprint of the source text
  note: Button, reserves a bike               state: machine       # imported, machine or reviewed
  max: 30                                     value: "{{minutes}} Min. reservieren"
```

## Commands

Run them with `bunx github:Tomato6966/claude-code-i18n-application-translation <command>`.

| Command | What it does |
| --- | --- |
| `init` | Connects the app. `--locales <folder>`, `--languages de,fr`, `--source en` |
| `all` | Translates every open text. `--workers 2`, `--limit 5` for five languages |
| `next [lang]` | Translates one language |
| `dashboard` | Opens the review. `--port 4848` |
| `status`, `queue` | Shows how far each language is, and what is open |
| `check [lang]` | Checks all texts. Fails on errors, so it can run in your automatic tests; `--strict` also fails on warnings |
| `build [lang]` | Writes the JSON files from the YAML |
| `import [lang]` | Takes over JSON files that were edited by hand |
| `learn --force` | Groups the texts and lists the terms anew |
| `translate <lang>` | One language with more options, such as `--fix`, `--only <key>`, `--dry-run` |
| `apply <file>` | Takes over suggestions from another website, as `reviewed` |

A run that stops, for example at a usage limit, continues where it ended when you start it again (exit code 3).

**When you change source texts:** edit the YAML and run `build en`, or edit the JSON and run `import en`. Then run `all`.
`import` treats the JSON as right, so build YAML changes first.

## Configuration

`i18n/translations.config.yml`:

```yaml
app:
  name: Pedalo
  description: a web app to rent bikes by the hour   # completes "Pedalo is ..."
  audience: commuters and tourists on their phone
  keep: [Pedalo]                                     # never translated
  rules: ["Prices stay in euros."]                   # extra instructions
source: en
output: ../public/locales
placeholders: double     # single {x} | double {{x}} | icu {n, plural, ...} | percent %s %(x)s %{x}
markup: text             # or discord: Discord Markdown and limits of slash commands
engine: claude           # claude | codex | opencode | antigravity
model: claude-haiku-5-5  # optional
languages:
  en: { file: en.json, name: English }
  de: { file: de.json, name: German }
  # de: { file: "de/*.json", name: German }          # one file per namespace
```

Describe your app well: this improves the translations more than any other setting.

### AI tools

| `engine` | Program | Model without `model` | Tested |
| --- | --- | --- | --- |
| `claude` | `claude` | Haiku 5.5 for texts, Sonnet 5.6 for style guides | Yes, with 3,600 texts in 39 languages |
| `antigravity` | `agy` | Default of the tool | Yes, with a real translation |
| `opencode` | `opencode` | Default of the tool, also local models | Program tested with a stand-in model |
| `codex` | `codex` | Default of the tool | Only up to the sign-in. Please report how it works for you |

`--engine`, `--model` and `--guide-model` change the choice for one run. The AI gets no tools, or a read-only mode where a program
does not allow that.

## Limits

- Source files must be JSON with groups and texts. Lists, numbers and keys with spaces or other special signs are not supported.
- Plural forms in separate keys (`item_one`, `item_other`) are translated one by one. Languages with more forms, such as Russian
  or Arabic, need the additional keys (`item_few`, `item_many`) in the source file. With ICU messages the AI adds them,
  and `check` reports missing ones.
- AI translations read well, but they are not checked by native speakers. Have important texts reviewed.
- Your source texts are sent to the provider of the AI tool you choose.

## Contributing

Issues and pull requests are welcome. `bun install`, `bun run test`, `bun run typecheck`. See [AGENTS.md](AGENTS.md).

## Licence

[MIT](LICENSE)
