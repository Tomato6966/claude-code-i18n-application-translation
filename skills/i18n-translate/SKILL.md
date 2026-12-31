---
name: i18n-translate
description: Translates the JSON language files of an app (i18next, next-intl, vue-i18n, FormatJS, Discord bots and others) with a small, cheap model, checks variables and tags, and opens a local dashboard for human review. Use when the user says "translate my app", "translate everything", "add German", "add a language", "which languages are complete", "review the translations", or when source texts were added, changed or removed in a project that has i18n/translations.config.yml.
---

# Translate an app

A program decides what is open, what is broken and when everything is done. A small model translates in separate calls.
**Never translate in this conversation yourself**: that costs far more tokens and skips the checks.

Run every command in the folder of the app. `I18N` stands for:

```bash
bunx github:Tomato6966/claude-code-i18n-application-translation
```

It needs [Bun](https://bun.sh). If `bun` is missing, tell the user how to install it and stop; do not install it unasked.

## First time: no `i18n/translations.config.yml`

1. `I18N init --languages de,fr` with the languages the user wants. Add `--locales <folder>` if it does not find the JSON
   files, and `--source <code>` if the source language is not English. Existing translations are kept.
2. Read some source texts and the README of the app. In `i18n/translations.config.yml` fill in `app`: `description` (completes
   "<name> is ..."), `audience`, `keep` (names that are never translated). This decides the quality more than anything else.
   Check that `placeholders` is right: single `{x}`, double `{{x}}`, icu, percent `%s`.
3. Set `engine` to the tool you run in: `claude`, `codex`, `opencode` or `antigravity`.
4. `I18N learn` groups the texts and lists the words that need one fixed translation. Read `i18n/languages/_groups.yml` and
   `_terms.yml` and correct mistakes.

## Translate

1. Source texts were changed in the JSON file? `I18N import <source language>`. Changed in the YAML? `I18N build <source language>`.
2. Add a `note` to a text that is unclear on its own (one word with two meanings, a label followed by a number).
3. `I18N queue` shows what is open. Tell the user before you start a large run: 3,500 texts cost about 0.60 US dollars
   list price per language with Claude Haiku, and count towards the limits of a subscription.
4. `I18N all`, in the background if you can. For one language: `I18N next de`. Use `--limit 5` for the first five languages.
5. Read the last line, `QUEUE {...}`.
   - `"done": true`: finished.
   - `"done": false`: run `all` again, it continues where it ended.
   - Exit code 3: the model cannot be reached (usage limit, not signed in). Tell the user. Nothing is lost.
   - `stuck`: these texts failed twice. Read the `failed` lines, add a `note` or correct the source text, then `next <language>`.
6. `I18N check` must end with 0 errors.
7. Read a sample in two languages you know. If several languages make the same mistake, the source text needs a `note`.
8. Report: languages, number of texts, what is stuck. Say that no native speaker has checked the texts yet, and offer the
   dashboard. Commit only if the user asked for it, YAML and JSON together.

## Review with people

`I18N dashboard` opens a website on this computer, http://127.0.0.1:4848. Run it in the background and give the user the
address. There they approve or correct texts, write a comment for the AI, explain a source text, and change the style guide and
fixed terms. When they are done:

- comments wait: `I18N next <language>` translates those texts again with the comment
- rules changed: `I18N translate <language> --fix` redoes only the texts that break a rule

## Rules

- `state: reviewed` means a person approved the text. It is replaced only when the source text changes or a person asks.
- Never write `source:` fingerprints by hand.
- `import` treats the JSON files as right and undoes YAML changes that were never built. Commit before you import.
- A wrong word that keeps coming back belongs in `i18n/languages/<code>/_glossary.yml` (`use`, `avoid`).
