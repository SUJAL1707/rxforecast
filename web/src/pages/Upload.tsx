import { useCallback, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, ArrowRight, CheckCircle2, Clock, Download, FileSpreadsheet, LineChart, Loader2, UploadCloud, X } from "lucide-react";
import { Page, PageHeader } from "@/components/PageHeader";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { api, CATEGORY_CODES, type UploadResponse } from "@/lib/api";
import { parseCsv, downloadText, toCsv } from "@/lib/csv";
import { DEFAULT_DATASET_ID, useDataset } from "@/lib/dataset";
import { formatDate, parseApiDate } from "@/lib/dates";
import { formatFull } from "@/lib/format";
import { cn } from "@/lib/utils";

const MAX_BYTES = 5 * 1024 * 1024; // matches MAX_UPLOAD_BYTES in /api
const REQUIRED = ["datum", ...CATEGORY_CODES];
const PREVIEW_ROWS = 8;
const TEMPLATE_DAYS = 14;

interface Preview {
  header: string[];
  rows: string[][];
}

/** Quick checks in plain language before sending. The API repeats them and checks every row. */
function precheck(file: File, text: string): { problems: string[]; preview: Preview | null } {
  const problems: string[] = [];
  if (!/\.csv$/i.test(file.name)) problems.push(`"${file.name}" is not a .csv file. Export your spreadsheet as CSV (comma separated) first.`);
  if (file.size > MAX_BYTES) problems.push(`The file is ${(file.size / 1024 / 1024).toFixed(1)} MB. The limit is 5 MB.`);
  if (!text.trim()) return { problems: [...problems, "The file is empty."], preview: null };
  const rows = parseCsv(text, PREVIEW_ROWS + 1);
  const header = (rows[0] ?? []).map((h) => h.trim());
  const preview = { header, rows: rows.slice(1, PREVIEW_ROWS + 1) };
  const missing = REQUIRED.filter((c) => !header.includes(c));
  if (missing.length === REQUIRED.length) {
    problems.push(
      `The first row should be the column names (datum, ${CATEGORY_CODES.join(", ")}), but it is: ${header.slice(0, 6).join(", ") || "(empty)"}${header.length > 6 ? ", …" : ""}.`,
    );
  } else if (missing.length) {
    problems.push(
      `Missing ${missing.length === 1 ? "a column" : "columns"}: ${missing.join(", ")}. Names are case sensitive. Download the template to see the expected layout.`,
    );
  }
  if (rows.length < 2) problems.push("The file has a header row but no data rows.");
  return { problems, preview };
}

export default function Upload() {
  const { registerUpload } = useDataset();
  const qc = useQueryClient();
  const inputRef = useRef<HTMLInputElement>(null);
  const [drag, setDrag] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [problems, setProblems] = useState<string[]>([]);
  const [templateError, setTemplateError] = useState<string | null>(null);
  const [templateBusy, setTemplateBusy] = useState(false);

  const upload = useMutation({
    mutationFn: (f: File) => api.upload(f),
    onSuccess: (info) => registerUpload(info),
  });

  const accept = useCallback(
    async (f: File) => {
      upload.reset();
      setFile(f);
      setProblems([]);
      setPreview(null);
      // Read only the start for the preview; large files still go to the server whole.
      const text = await f.slice(0, 256 * 1024).text();
      const check = precheck(f, text);
      setPreview(check.preview);
      setProblems(check.problems);
      if (!check.problems.length) upload.mutate(f);
    },
    [upload],
  );

  const clear = () => {
    upload.reset();
    setFile(null);
    setPreview(null);
    setProblems([]);
    if (inputRef.current) inputRef.current.value = "";
  };

  const downloadTemplate = async () => {
    setTemplateError(null);
    setTemplateBusy(true);
    try {
      const datasets = await qc.fetchQuery({ queryKey: ["datasets"], queryFn: api.datasets, staleTime: Infinity });
      const sample = datasets.datasets.find((d) => d.dataset_id === DEFAULT_DATASET_ID);
      if (!sample) throw new Error("The daily sample dataset is not available on the server.");
      const start = parseApiDate(sample.start);
      const end = new Date(start);
      end.setDate(end.getDate() + TEMPLATE_DAYS - 1);
      const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      const s = await api.series(DEFAULT_DATASET_ID, { start: iso(start), end: iso(end) });
      const rows: (string | number)[][] = [REQUIRED];
      s.dates.forEach((d, i) => {
        const dt = parseApiDate(d);
        rows.push([`${dt.getMonth() + 1}/${dt.getDate()}/${dt.getFullYear()}`, ...CATEGORY_CODES.map((c) => s.series[c][i])]);
      });
      downloadText("pharma_sales_template.csv", toCsv(rows));
    } catch (e) {
      setTemplateError((e as Error).message);
    } finally {
      setTemplateBusy(false);
    }
  };

  const result = upload.data;
  const busy = upload.isPending;

  return (
    <Page>
      <PageHeader
        title="Upload your data"
        description="Bring your own sales in the same layout as the Kaggle dataset: one row per period, one column per ATC category. Files stay in server memory for one hour and are never written to disk."
        actions={
          <Button variant="outline" onClick={downloadTemplate} disabled={templateBusy}>
            {templateBusy ? <Loader2 className="animate-spin" /> : <Download />} CSV template
          </Button>
        }
      />
      {templateError && (
        <p className="-mt-4 mb-6 text-sm text-destructive-foreground" role="alert">
          Could not build the template: {templateError}
        </p>
      )}

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="flex flex-col gap-4 lg:col-span-2">
          <label
            onDragOver={(e) => {
              e.preventDefault();
              setDrag(true);
            }}
            onDragLeave={() => setDrag(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDrag(false);
              const f = e.dataTransfer.files?.[0];
              if (f) accept(f);
            }}
            className={cn(
              "group relative flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed bg-card px-6 py-12 text-center transition-colors duration-200 sm:py-16",
              drag ? "border-primary bg-primary-subtle" : "border-input hover:border-primary/50 hover:bg-accent/40",
              busy && "pointer-events-none opacity-70",
            )}
          >
            <input
              ref={inputRef}
              type="file"
              accept=".csv,text/csv"
              className="sr-only"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) accept(f);
              }}
            />
            <span
              className={cn(
                "mb-4 flex size-12 items-center justify-center rounded-2xl bg-primary-subtle text-primary transition-transform duration-200 group-hover:-translate-y-0.5",
                drag && "scale-110",
              )}
            >
              {busy ? <Loader2 className="size-5 animate-spin" /> : <UploadCloud className="size-5" />}
            </span>
            <p className="font-medium">{busy ? "Checking your file on the server…" : drag ? "Drop to upload" : "Drag and drop a CSV here"}</p>
            <p className="mt-1 text-sm text-muted-foreground">
              or <span className="font-medium text-primary">browse your files</span>. CSV up to 5 MB.
            </p>
          </label>

          {file && (
            <Card className="animate-in fade-in-0 slide-in-from-bottom-1 duration-300">
              <CardContent className="flex flex-col gap-4">
                <div className="flex items-center gap-3">
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-secondary text-muted-foreground">
                    <FileSpreadsheet className="size-4" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{file.name}</p>
                    <p className="text-xs text-muted-foreground">{(file.size / 1024).toFixed(1)} KB</p>
                  </div>
                  {result && (
                    <Badge variant="accent" className="text-[13px]">
                      {result.frequency[0].toUpperCase() + result.frequency.slice(1)} data detected
                    </Badge>
                  )}
                  <Button variant="ghost" size="icon-sm" onClick={clear} aria-label="Remove file">
                    <X />
                  </Button>
                </div>

                {(problems.length > 0 || upload.error) && (
                  <div role="alert" className="rounded-xl border border-destructive/25 bg-destructive-subtle p-4 text-sm">
                    <p className="flex items-center gap-2 font-medium text-destructive-foreground">
                      <AlertCircle className="size-4" /> We could not use this file
                    </p>
                    <ul className="mt-2 list-disc space-y-1 pl-6 text-foreground/80">
                      {problems.map((p) => (
                        <li key={p}>{p}</li>
                      ))}
                      {upload.error && <li>{friendly(upload.error.message)}</li>}
                    </ul>
                  </div>
                )}

                {result && <Success result={result} />}

                {preview && preview.rows.length > 0 && (
                  <div>
                    <p className="mb-2 text-xs font-medium text-muted-foreground">
                      Preview, first {preview.rows.length} {preview.rows.length === 1 ? "row" : "rows"}
                    </p>
                    <div className="rounded-xl border">
                      <Table className="text-[13px]">
                        <TableHeader>
                          <TableRow className="hover:bg-transparent">
                            {preview.header.map((h, i) => (
                              <TableHead
                                key={`${h}-${i}`}
                                className={cn(
                                  "px-3 first:pl-3 last:pr-3",
                                  i > 0 && "text-right",
                                  !REQUIRED.includes(h) && "text-subtle-foreground",
                                )}
                              >
                                {h || <span className="italic">(blank)</span>}
                              </TableHead>
                            ))}
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {preview.rows.map((r, ri) => (
                            <TableRow key={ri}>
                              {preview.header.map((h, i) => (
                                <TableCell
                                  key={i}
                                  className={cn(
                                    "px-3 whitespace-nowrap first:pl-3 last:pr-3",
                                    i > 0 && "text-right tabular",
                                    !REQUIRED.includes(h) && "text-subtle-foreground",
                                  )}
                                >
                                  {r[i] ?? ""}
                                </TableCell>
                              ))}
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </div>
                    <p className="mt-2 text-xs text-subtle-foreground">Greyed columns are not used and will be ignored.</p>
                  </div>
                )}
              </CardContent>
            </Card>
          )}
        </div>

        <Card className="h-fit">
          <CardHeader>
            <CardTitle>File requirements</CardTitle>
            <CardDescription>The same layout as the Kaggle pharma sales files.</CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="space-y-3 text-[13px] leading-5">
              <Req title="A datum column">
                Dates like <Code>1/2/2014</Code>, <Code>1/2/2014 8:00</Code> or <Code>2014-01-31</Code>.
              </Req>
              <Req title="Eight category columns">
                {CATEGORY_CODES.map((c, i) => (
                  <span key={c}>
                    <Code>{c}</Code>
                    {i < CATEGORY_CODES.length - 1 ? " " : ""}
                  </span>
                ))}
              </Req>
              <Req title="Numbers only">Units sold per period. No blank cells, no duplicate dates.</Req>
              <Req title="Regular spacing">Hourly, daily, weekly or monthly. The frequency is detected for you.</Req>
              <Req title="Extra columns are fine">Year, Month, Hour and Weekday Name are ignored.</Req>
            </ul>
          </CardContent>
        </Card>
      </div>
    </Page>
  );
}

/** The API's messages are already specific; trim the technical prefix. */
function friendly(msg: string) {
  return msg.replace(/^Invalid CSV:\s*/, "");
}

function Success({ result }: { result: UploadResponse }) {
  const expires = result.expires_at ? new Date(result.expires_at) : null;
  return (
    <div className="rounded-xl border border-success/25 bg-success-subtle p-4">
      <p className="flex items-center gap-2 text-sm font-medium text-success-foreground">
        <CheckCircle2 className="size-4" /> Upload complete
      </p>
      <p className="mt-1 text-sm text-foreground/80">
        {formatFull(result.rows)} {result.frequency} rows from {formatDate(result.start, result.frequency)} to{" "}
        {formatDate(result.end, result.frequency)}. It is now your active dataset.
      </p>
      {expires && (
        <p className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
          <Clock className="size-3.5" /> Available until {expires.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
        </p>
      )}
      <div className="mt-3 overflow-x-auto">
        <table className="w-full min-w-[420px] text-xs">
          <thead>
            <tr className="text-left text-muted-foreground">
              <th className="py-1 pr-3 font-medium">Category</th>
              <th className="py-1 pr-3 text-right font-medium">Total</th>
              <th className="py-1 pr-3 text-right font-medium">Mean</th>
              <th className="py-1 pr-3 text-right font-medium">Max</th>
              <th className="py-1 text-right font-medium">Zero periods</th>
            </tr>
          </thead>
          <tbody className="tabular">
            {result.columns.map((c) => (
              <tr key={c.category} className="border-t border-success/15">
                <td className="py-1 pr-3 font-medium">{c.category}</td>
                <td className="py-1 pr-3 text-right">{formatFull(c.total, 0)}</td>
                <td className="py-1 pr-3 text-right">{formatFull(c.mean, 2)}</td>
                <td className="py-1 pr-3 text-right">{formatFull(c.max, 1)}</td>
                <td className="py-1 text-right">{formatFull(c.zero_periods)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        <Button asChild size="sm">
          <Link to="/dashboard">
            Open dashboard <ArrowRight />
          </Link>
        </Button>
        <Button asChild size="sm" variant="outline">
          <Link to="/forecast">
            <LineChart /> Forecast
          </Link>
        </Button>
      </div>
    </div>
  );
}

function Req({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <li className="flex gap-2.5">
      <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-primary" />
      <div>
        <p className="font-medium">{title}</p>
        <p className="text-muted-foreground">{children}</p>
      </div>
    </li>
  );
}

function Code({ children }: { children: React.ReactNode }) {
  return <code className="rounded bg-secondary px-1 py-0.5 font-mono text-[12px] text-foreground">{children}</code>;
}
