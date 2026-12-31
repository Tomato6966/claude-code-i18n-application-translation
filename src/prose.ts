/** Code spans, links, mentions and {variables}: `/color` must stay `/color` whatever the language does with "color". */
export const NOT_PROSE = /`[^`]*`|https?:\/\/\S+|\{[a-zA-Z0-9_]+\}|<[@#:at][^>]*>/g;

/** Applies `change` to the text between code, links and variables. */
export function mapProse(value: string, change: (prose: string) => string): string {
    let result = "";
    let end = 0;
    for (const match of value.matchAll(NOT_PROSE)) {
        result += change(value.slice(end, match.index)) + match[0];
        end = match.index + match[0].length;
    }
    return result + change(value.slice(end));
}
