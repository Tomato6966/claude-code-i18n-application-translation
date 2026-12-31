export type TranslationState = "imported" | "machine" | "reviewed";

export interface SourceEntry {
    text: string;
    note?: string;
    vars?: Record<string, string>;
    max?: number;
}

export interface TranslationEntry {
    value: string;
    /** Fingerprint of the English text this value was made from. */
    source: string;
    state: TranslationState;
}

export interface TranslationConfig {
    /** Folder of the config file; `languages/` lives in it. */
    dir: string;
    source: string;
    outputDir: string;
    languages: Record<string, Language>;
    /** What the model is told about the app. */
    app: App;
    placeholders: Placeholders;
    markup: Markup;
    /** Spaces per level in the JSON files. */
    indent: number;
    /** Which command line tool translates, and with which models. */
    engine: EngineName;
    model?: string;
    guideModel?: string;
}

export interface App {
    name: string;
    /** Continues the sentence "<name> is ...". */
    description: string;
    audience?: string;
    /** Names that are never translated. */
    keep: string[];
    /** More rules for the model, one sentence each. */
    rules: string[];
}

/** How variables look: {name} | {{name}} | ICU messages | %s, %(name)s, %{name} */
export type Placeholders = "single" | "double" | "icu" | "percent";
export type Markup = "text" | "discord";
export type EngineName = "claude" | "codex" | "opencode" | "antigravity";

/** The part of the config that decides how a text is checked and described to the model. */
export type TextRules = Pick<TranslationConfig, "app" | "placeholders" | "markup">;

export interface Language {
    /** JSON file in the output folder, such as `de.json`. `de/*.json` means one file per first key part (namespace). */
    file: string;
    /** English name; it goes into the prompt. */
    name: string;
    native?: string;
    flag?: string;
    rtl?: boolean;
    /** Code of the source language when this one only differs in spelling and is not translated. */
    variantOf?: string;
}

export type EntryStatus = "missing" | "outdated" | TranslationState;

export interface Issue {
    key: string;
    /** Name of the rule that failed, such as `variables` or `url`. */
    code: string;
    level: "error" | "warning";
    message: string;
}
