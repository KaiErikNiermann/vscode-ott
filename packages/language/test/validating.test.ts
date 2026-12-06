import { beforeAll, describe, expect, test } from "vitest";
import { EmptyFileSystem } from "langium";
import { parseHelper } from "langium/test";
import type { Diagnostic } from "vscode-languageserver";
import type { SourceFile } from "ott-language";
import { createOttServices, isSourceFile } from "ott-language";

let services: ReturnType<typeof createOttServices>;
let parse: ReturnType<typeof parseHelper<SourceFile>>;

beforeAll(async () => {
    services = createOttServices(EmptyFileSystem);
    const doParse = parseHelper<SourceFile>(services.Ott);
    parse = (input: string) => doParse(input, { validation: true });
});

/** LSP v10 widened `Diagnostic.message` to `string | MarkupContent`; our
 * validators only emit plain strings, so normalize for string assertions. */
function msgText(d: Diagnostic): string {
    return typeof d.message === "string" ? d.message : d.message.value;
}

/** Diagnostics helpers: severity 1 = error, 2 = warning, 3 = info */
function errors(doc: { diagnostics?: Diagnostic[] }) {
    return doc.diagnostics?.filter(d => d.severity === 1) ?? [];
}
function warnings(doc: { diagnostics?: Diagnostic[] }) {
    return doc.diagnostics?.filter(d => d.severity === 2) ?? [];
}

describe('Valid files produce no errors', () => {

    test('valid defn rule', async () => {
        const doc = await parse(
            "defns typing :: '' ::=\n\n" +
            "defn G |- e : t :: :: typing :: 'ty_'\n" +
            "by\n\n" +
            "x : t in G\n" +
            "---- :: T_Var\n" +
            "G |- x : t"
        );
        expect(doc.parseResult.parserErrors).toHaveLength(0);
        expect(isSourceFile(doc.parseResult.value)).toBe(true);
        expect(errors(doc)).toHaveLength(0);
    });

    test('valid metavar', async () => {
        const doc = await parse('metavar x, y ::=');
        expect(doc.parseResult.parserErrors).toHaveLength(0);
        expect(errors(doc)).toHaveLength(0);
    });

    test('valid subrules with matching grammar', async () => {
        const doc = await parse(
            "grammar\n" +
            "t :: Tm ::=\n  | x :: :: var\n\n" +
            "v :: Va ::=\n  | x :: :: var\n\n" +
            "subrules\nv <:: t"
        );
        expect(errors(doc)).toHaveLength(0);
        expect(warnings(doc)).toHaveLength(0);
    });

    test('valid substitutions with matching grammar and metavar', async () => {
        const doc = await parse(
            "metavar x ::=\n\n" +
            "grammar\n" +
            "t :: Tm ::=\n  | x :: :: var\n\n" +
            "substitutions\nsingle t x :: tsubst"
        );
        expect(errors(doc)).toHaveLength(0);
        expect(warnings(doc)).toHaveLength(0);
    });
});

describe('Reference validation', () => {

    test('subrule references undefined nonterminal', async () => {
        const doc = await parse("subrules\nv <:: t");
        expect(warnings(doc).length).toBeGreaterThanOrEqual(2);
        const msgs = warnings(doc).map(msgText);
        expect(msgs.some(m => m.includes("'v'"))).toBe(true);
        expect(msgs.some(m => m.includes("'t'"))).toBe(true);
    });

    test('substitution references undefined nonterminal and metavar', async () => {
        const doc = await parse("substitutions\nsingle t x :: tsubst");
        const warns = warnings(doc);
        expect(warns.length).toBeGreaterThanOrEqual(2);
        const msgs = warns.map(msgText);
        expect(msgs.some(m => m.includes("Nonterminal 't'"))).toBe(true);
        expect(msgs.some(m => m.includes("Metavariable 'x'"))).toBe(true);
    });

    test('freevars references undefined nonterminal and metavar', async () => {
        const doc = await parse("freevars\nt x :: fv");
        const warns = warnings(doc);
        expect(warns.length).toBeGreaterThanOrEqual(2);
    });

    // ott itself: `undefined prodname "t" used in parsing annotation declaration`
    test('parsing directive names a nonterminal instead of a production', async () => {
        const doc = await parse("grammar\nt :: t_ ::=\n  | x :: :: var\n  | t t\' :: :: app\n\n" + "parsing\nt left t_app");
        const warns = warnings(doc).map(msgText);
        expect(warns).toEqual(["Production 't' is not defined in any grammar block."]);
    });

    test('parsing directive checks its second production too', async () => {
        const doc = await parse("grammar\nt :: t_ ::=\n  | x :: :: var\n  | t t\' :: :: app\n\n" + "parsing\nt_app left t_lam");
        const warns = warnings(doc).map(msgText);
        expect(warns).toEqual(["Production 't_lam' is not defined in any grammar block."]);
    });

    // Found by the fuzz suite: validation threw on the missing second name.
    test('an incomplete parsing directive is a parse error, not a validator crash', async () => {
        const doc = await parse("parsing\nt_app");
        expect(doc.parseResult.parserErrors.length).toBeGreaterThan(0);
        expect(doc.diagnostics?.map(msgText).filter(m => m.startsWith('An error occurred'))).toEqual([]);
    });

    test('parsing directive over defined productions is not warned about', async () => {
        const doc = await parse("grammar\nt :: t_ ::=\n  | x :: :: var\n  | t t\' :: :: app\n\n" + "parsing\nt_app left t_app\nt_app <= t_var");
        expect(warnings(doc).map(msgText)).toEqual([]);
    });
});

describe('Duplicate detection', () => {

    test('duplicate metavar names produce warning', async () => {
        const doc = await parse("metavar x ::=\nmetavar x ::=");
        const warns = warnings(doc);
        expect(warns.some(w => msgText(w).includes("already declared"))).toBe(true);
    });

    test('duplicate nonterminal names produce info', async () => {
        const doc = await parse(
            "grammar\nt :: Tm ::=\n  | x :: :: var\n\n" +
            "grammar\nt :: Tm2 ::=\n  | y :: :: var2"
        );
        const infos = doc.diagnostics?.filter(d => d.severity === 3) ?? [];
        expect(infos.some(i => msgText(i).includes("multiple grammar blocks"))).toBe(true);
    });
});
