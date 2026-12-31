import { describe, expect, test } from "bun:test";
import { fileToKey, isDataFile, keyToFile } from "../index";

describe("keys", () => {
    const cases: [string, string, string][] = [
        ["commands.giveaway.start.title", "commands/giveaway/start.yml", "title"],
        ["commands.giveaway.start.details.text", "commands/giveaway/start.yml", "details.text"],
        ["commands.ticket.foo", "commands/ticket/_index.yml", "foo"],
        ["commands.foo", "commands/_index.yml", "foo"],
        ["errors.general.unknown", "errors/general.yml", "unknown"],
        ["errors.general", "errors/_index.yml", "general"],
        ["ping", "_index.yml", "ping"],
        ["commands.fun.games.titles.2048", "commands/fun/games.yml", "titles.2048"],
    ];

    test.each(cases)("%s maps to a file and back", (key, file, entry) => {
        expect(keyToFile(key)).toEqual({ file, entry });
        expect(fileToKey(file, entry)).toBe(key);
        expect(fileToKey(file.replace(".yml", ""), entry)).toBe(key);
    });

    test.each(["a..b", "a.b c", "", "a./b", "a._index.c", "a._style.c"])("rejects %p", key => {
        expect(() => keyToFile(key)).toThrow();
    });

    test("only language files are data files", () => {
        expect(isDataFile("_index.yml")).toBe(true);
        expect(isDataFile("commands/ticket/_index.yml")).toBe(true);
        for (const file of ["_style.md", "_style.yml", "_glossary.yml", "notes.md", "a.bak.yml", "_glossary/a.yml"])
            expect(isDataFile(file)).toBe(false);
    });
});
