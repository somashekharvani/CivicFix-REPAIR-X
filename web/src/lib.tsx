import { useCallback, useEffect, useState, type ReactNode } from "react";

export async function api<T = any>(url: string, body?: unknown, method?: string): Promise<T> {
  const form = body instanceof FormData;
  let res: Response;
  try {
    res = await fetch(`/api${url}`, {
      method: method ?? (body === undefined ? "GET" : "POST"),
      headers: { "x-repairx": "1", ...(body !== undefined && !form ? { "content-type": "application/json" } : {}) },
      body: body === undefined ? undefined : form ? (body as FormData) : JSON.stringify(body),
    });
  } catch { throw new Error("Cannot reach the server. Check that it is running."); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as any).error || "Something went wrong.");
  return data as T;
}

export function useLoad<T = any>(url: string) {
  const [data, setData] = useState<T | null>(null), [error, setError] = useState("");
  const reload = useCallback(() => api<T>(url).then((d) => { setData(d); setError(""); }, (e) => setError(e.message)), [url]);
  useEffect(() => { setData(null); void reload(); }, [reload]);
  return { data, error, reload };
}
export function Loaded<T>({ q, children }: { q: { data: T | null; error: string }; children: (d: T) => ReactNode }) {
  if (q.error) return <p role="alert" className="panel border-red text-red">{q.error}</p>;
  return q.data === null ? <p className="panel" aria-live="polite">Loading…</p> : <>{children(q.data)}</>;
}

/** Runs an action with a busy flag and shows its error next to the button. */
export function useAction() {
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true); setError("");
    try { await fn(); } catch (e: any) { setError(e.message); } finally { setBusy(false); }
  };
  return { busy, run, error: error && <p role="alert" className="mt-2 font-semibold text-red">{error}</p> };
}

export const rupees = (n: number) => "₹" + Math.round(n).toLocaleString("en-IN");
export const date = (s: string) => new Date(s).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
export const stamp = (s: string) => new Date(s).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
export const go = (path: string) => (location.hash = path);

const TONE: Record<string, string> = {
  VERIFIED: "green", CLOSED: "green", PASS: "green", INTACT: "green", RECOVERED: "green", ACCEPTED: "green",
  MANUAL_REVIEW: "amber", UNSURE: "amber", DRAFT: "amber", SUBMITTED: "amber", ASSIGNED: "navy", IN_PROGRESS: "navy", REPORTED: "navy",
  REJECTED: "red", DISMISSED: "red", FAIL: "red", FAILED: "red", REOPENED: "red", DISPUTED: "red", FAILED_LATER: "red", High: "red", Medium: "amber", Low: "navy",
};
const BG: Record<string, string> = { green: "bg-green-soft text-green", amber: "bg-amber-soft text-amber", red: "bg-red-soft text-red", navy: "bg-navy-soft text-navy" };
export const words = (s: string) => (s === s.toUpperCase() ? s[0] + s.slice(1).toLowerCase().replaceAll("_", " ") : s);
export const Badge = ({ v }: { v: string }) => <span className={`inline-block whitespace-nowrap rounded-full px-2.5 py-0.5 text-sm font-semibold ${BG[TONE[v] ?? "navy"]}`}>{words(v)}</span>;

export const Title = ({ children, note, action }: { children: ReactNode; note?: ReactNode; action?: ReactNode }) => (
  <header className="mb-5 flex flex-wrap items-end justify-between gap-3">
    <div><h1>{children}</h1>{note && <p className="mt-1 max-w-2xl text-slate-600">{note}</p>}</div>{action}
  </header>
);

export function Table({ head, rows, empty }: { head: string[]; rows: ReactNode[][]; empty: string }) {
  if (!rows.length) return <p className="panel">{empty}</p>;
  return (
    <div className="panel overflow-x-auto p-0 sm:p-0">
      <table className="w-full"><thead><tr>{head.map((h) => <th key={h}>{h}</th>)}</tr></thead>
        <tbody>{rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{c}</td>)}</tr>)}</tbody></table>
    </div>
  );
}
