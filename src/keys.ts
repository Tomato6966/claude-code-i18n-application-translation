// Maps a dot key such as `commands.giveaway.start.title` to a YAML file and an entry in it, and back.

const SEGMENT = /^[A-Za-z0-9_-]+$/;
const INDEX = "_index";
const EXTENSION = ".yml";

// Commands get one more folder level, so that each command has its own file.
const depthOf = (first: string | undefined): number => (first === "commands" ? 3 : 2);

/** `_style*`, `_glossary*` and `_spelling*` files sit next to the language files but hold no entries. */
const isNotes = (segment: string): boolean => /^_(style|glossary|spelling)/.test(segment);

/** True for a path (relative to `languages/<code>/`) that holds language entries. */
export function isDataFile(file: string): boolean {
    if (!file.endsWith(EXTENSION)) return false;
    return file
        .slice(0, -EXTENSION.length)
        .split("/")
        .every(segment => SEGMENT.test(segment) && !isNotes(segment));
}

function assertSegments(segments: string[], where: string): void {
    if (!segments.every(segment => SEGMENT.test(segment)))
        throw new Error(`Invalid ${where}: only letters, digits, "_" and "-" are allowed between dots and slashes`);
}

export function keyToFile(key: string): { file: string; entry: string } {
    const segments = key.split(".");
    assertSegments(segments, `key "${key}"`);
    const depth = depthOf(segments[0]);
    const split = segments.length > depth ? depth : segments.length - 1;
    const folders = segments.slice(0, split);
    // These names would make the path ambiguous or make the loader skip the file.
    if (folders.some(segment => segment === INDEX || isNotes(segment)))
        throw new Error(`Invalid key "${key}": "_index", "_style*", "_glossary*" and "_spelling*" are reserved file names`);

    const parts = segments.length > depth ? folders : [...folders, INDEX];
    return { file: parts.join("/") + EXTENSION, entry: segments.slice(split).join(".") };
}

export function fileToKey(file: string, entry: string): string {
    const parts = (file.endsWith(EXTENSION) ? file.slice(0, -EXTENSION.length) : file).split("/");
    const entrySegments = entry.split(".");
    assertSegments(parts, `file "${file}"`);
    assertSegments(entrySegments, `entry "${entry}" in ${file}`);
    if (parts[parts.length - 1] === INDEX) parts.pop();
    return [...parts, ...entrySegments].join(".");
}
