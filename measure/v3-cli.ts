// `node --experimental-strip-types measure/v3-cli.ts --rows <v3-rows.json> --out <dir>`, or `--fixture` for the fake
// rows: writes summary-v3.json and REPORT-v3.md. Offline; the v2 pipeline in measure/cli.ts is separate and untouched.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { fixtureRows } from "./v3-fixture.ts";
import { renderV3Report } from "./v3-report.ts";
import { summarizeFairness } from "./v3-fair.ts";
import { summarizeV3, v3RowsSchema } from "./v3.ts";

const { values } = parseArgs({ options: { rows: { type: "string" }, out: { type: "string" }, fixture: { type: "boolean" } } });
if (!values.out || (!values.rows && !values.fixture) || (values.rows && values.fixture)) {
  process.stderr.write("usage: v3-cli.ts (--rows <file> | --fixture) --out <dir>\n");
  process.exit(2);
}
const raw: unknown = values.rows ? JSON.parse(await readFile(values.rows, "utf8")) : fixtureRows();
const rows = v3RowsSchema.parse(raw);
const summary = summarizeV3(rows);
const fairness = summarizeFairness(rows);
await mkdir(values.out, { recursive: true });
await writeFile(join(values.out, "summary-v3.json"), `${JSON.stringify({ ...summary, fairness }, null, 2)}\n`);
await writeFile(join(values.out, "REPORT-v3.md"), renderV3Report(summary, fairness));
process.stderr.write(`wrote ${join(values.out, "REPORT-v3.md")}\n`);
