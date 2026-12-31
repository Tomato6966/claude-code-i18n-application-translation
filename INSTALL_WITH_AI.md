# Install and use it with AI

You do not have to read the manual. Give your AI tool the prompt below, and it sets everything up, translates your app and shows
you the result. It works with Claude Code, Codex, opencode, Antigravity and other tools that can run commands.

## The prompt

Open your AI tool in the folder of your app and paste this. Change the languages in the last line.

```text
Set up AI translation for this app.
Read https://raw.githubusercontent.com/Tomato6966/claude-code-i18n-application-translation/main/INSTALL_WITH_AI.md
and follow the part "Instructions for the AI" step by step.
Ask me before you install a program or start a large translation.
Languages: German, French, Japanese
```

## More prompts

After the setup you can simply say what you want:

| You want to | Say |
| --- | --- |
| Translate new or changed texts | "Translate everything that is open" |
| Add a language | "Add Spanish and translate it" |
| See how far you are | "Which languages are complete?" |
| Read and correct texts | "Open the translation dashboard" |
| Have your comments answered | "I am done in the dashboard, apply my comments" |
| Change the tone | "Use the formal form in German, and redo the texts that break this rule" |
| Fix one word everywhere | "In French, always say 'panier' for cart, never 'chariot'" |
| Check before a release | "Check all translations and fix the errors" |

## What happens

1. The AI finds your language files and creates a folder `i18n/`. Your app keeps loading the same JSON files as before.
2. It describes your app in the settings, so the translator knows what the texts are about.
3. A model decides which texts belong together and which words need one fixed translation.
4. A small, cheap model translates. A program checks every answer: variables, tags, links and length.
5. You read the result in the dashboard, a website that runs only on your computer.

Your source texts are sent to the provider of the AI tool that translates. A subscription is charged against its limits.

---

## Instructions for the AI

You set up this tool for the user. Work through the steps in order. Answer in the user's language, in short and plain sentences.

**Rules**

- Never translate texts in this conversation yourself. The tool does it with a small model in separate calls. That is cheaper, and
  every answer is checked.
- Ask before you install a program, before you translate more than about 1,000 texts per language or more than 5 languages, and
  before you commit.
- Do not delete or overwrite language files yourself. The tool keeps existing translations.
- Run all commands in the folder of the app. `I18N` stands for:

```bash
bunx github:Tomato6966/claude-code-i18n-application-translation
```

### Step 1: Check the requirements

1. Run `bun --version`. If Bun is missing, show the user https://bun.sh/docs/installation and ask whether you may install it.
2. Find out which tool translates. Normally it is the one you run in:

   | You run in | Engine | Check |
   | --- | --- | --- |
   | Claude Code | `claude` | `claude --version` |
   | Codex | `codex` | `codex --version` |
   | opencode | `opencode` | `opencode --version` |
   | Antigravity | `antigravity` | `agy --version` |

   In any other tool, use the first of these programs that is installed. If there is none, tell the user that one of them is needed.
3. Run `git status`. If there are uncommitted changes, tell the user, so they can tell your changes apart.

### Step 2: Find the language files

Look for JSON files such as `en.json` or `en/common.json`, often in `public/locales`, `src/locales`, `locales` or `messages`.

- If `i18n/translations.config.yml` exists already, the setup is done: go on with step 5.
- If the app has no language files yet, its texts are still in the code. Stop and tell the user: the app first needs an i18n library
  (such as i18next, next-intl or vue-i18n) and one JSON file with the source texts. Offer to do that as its own task.
- If the files are not JSON, stop and say that only JSON is supported.

### Step 3: Connect the app

```bash
I18N init --languages de,fr,ja --engine claude
```

Use the codes of the languages the user named, and the engine of step 1. Add `--locales <folder>` if the files are in an unusual
place, and `--source <code>` if the source language is not English.

If it reports a list, a number or a key with special signs, show the user the message. Such files are not supported yet.

### Step 4: Describe the app

Read the README of the app and some source texts. Then edit `app` in `i18n/translations.config.yml`. **This decides the quality more
than anything else.**

```yaml
app:
  name: Pedalo
  description: a web app to rent bikes by the hour   # completes the sentence "Pedalo is ..."
  audience: commuters and tourists on their phone
  keep: [Pedalo]                                     # names that are never translated
```

Check `placeholders` against the real texts: `single` for `{name}`, `double` for `{{name}}`, `icu` for `{n, plural, ...}`, `percent` for
`%s`, `%(name)s` and `%{name}`.

Then let the model group the texts and list the important words:

```bash
I18N learn
```

Read `i18n/languages/_groups.yml` and `i18n/languages/_terms.yml`. Correct what does not fit the app.

### Step 5: Translate

1. `I18N queue` shows how many texts are open. Tell the user the number, and ask if it is a large run (see the rules). With Claude
   Haiku, 3,600 texts cost about 0.60 US dollars list price per language.
2. `I18N all` translates everything. It can take minutes, so run it in the background if you can.
3. Read the last line, which starts with `QUEUE`:

   | You see | Do this |
   | --- | --- |
   | `"done":true` | Go on |
   | `"done":false` | Run `I18N all` again. It continues where it ended |
   | Exit code 3 | The model cannot be reached: usage limit or not signed in. Tell the user. Nothing is lost |
   | Languages under `stuck` | Read the lines with `failed`. Add a `note` to the source text that explains it, then `I18N next <language>` |

4. `I18N check` must end with 0 errors. If it says that only the source file differs from the YAML right after the setup, run
   `I18N build <source language>`: it writes that file once in an even layout. The texts stay the same; tell the user.

### Step 6: Install the skill

With the skill the user can later just say "translate everything". Ask first, then run the line for their tool:

| Tool | Command |
| --- | --- |
| Claude Code | `claude plugin install i18n-translate --marketplace Tomato6966/claude-code-i18n-application-translation` |
| Codex | `codex plugin marketplace add Tomato6966/claude-code-i18n-application-translation`, then `codex plugin add i18n-translate@tomato-i18n` |
| Antigravity | `git clone https://github.com/Tomato6966/claude-code-i18n-application-translation` outside the app, then `agy plugin install <that folder>` |
| opencode and others | `npx skills add Tomato6966/claude-code-i18n-application-translation` |

The skill is active in the next session.

### Step 7: Show the result

1. Start `I18N dashboard` in the background and give the user the address http://127.0.0.1:4848. If the port is taken, add
   `--port 4849`. If you cannot run programs in the background, give the user the command instead.
2. Explain in two or three sentences: **Approve** confirms a text, **Ask AI to redo** takes a comment for the next run, **Explain text** helps
   the translators of all languages.
3. Report what you did: languages, number of texts, what is stuck, which files are new. Say that no native speaker has checked the
   texts yet.
4. Ask whether you should commit. `i18n/` and the JSON files belong in one commit.

### Later

| The user | You run |
| --- | --- |
| Changed source texts in the JSON file | `I18N import <source language>`, then `I18N all` |
| Changed source texts in the YAML files | `I18N build <source language>`, then `I18N all` |
| Wants another language | Add a line under `languages` in the settings file, then `I18N next <language>` |
| Left comments in the dashboard | `I18N next <language>` |
| Wants another word or tone | Edit `_glossary.yml` or `_style.md` in `i18n/languages/<language>/`, then `I18N translate <language> --fix` |

All commands and settings are in the [README](https://github.com/Tomato6966/claude-code-i18n-application-translation#commands).

### If something goes wrong

| Problem | Solution |
| --- | --- |
| "No JSON files such as en.json" | Add `--locales <folder>` to `init` |
| "exists already" | The app is connected. Skip `init` |
| "Could not start claude" (or another tool) | The program is not installed or not on the path. Choose another one with `--engine` |
| "differs from the YAML" | Somebody edited the JSON by hand: `I18N import <language>`. If the YAML was edited: `I18N build` |
| The same mistake in many languages | The source text is unclear. Add a `note` to it in the YAML |
| Variables are reported although they look right | `placeholders` in the settings does not fit the texts |
