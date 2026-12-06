import { readFileSync } from 'node:fs';
import { relative } from 'node:path';
import { EmptyFileSystem } from 'langium';
import { langiumFormatter } from 'langium-fuzz';
import { fuzzSuite } from 'langium-fuzz/vitest';
import { createOttServices } from 'ott-language';
import { FIXTURES_DIR, OTT_UNPARSEABLE, collectOttFiles } from './helpers.js';

// Grammar-derived fuzzing: parse, formatter and LSP properties from langium-fuzz.
// LANGIUM_FUZZ_RUNS and LANGIUM_FUZZ_SEED override the run count and the fixed seed.
const corpus = collectOttFiles(FIXTURES_DIR)
    .filter((file) => !OTT_UNPARSEABLE.has(relative(FIXTURES_DIR, file)))
    .map((file) => readFileSync(file, 'utf8')); // eslint-disable-line security/detect-non-literal-fs-filename

fuzzSuite('ott', () => {
    const services = createOttServices(EmptyFileSystem).Ott;
    return { services, format: langiumFormatter(services), lsp: true, corpus };
});
