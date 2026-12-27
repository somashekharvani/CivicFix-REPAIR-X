import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import { api, go, useAction } from "./lib.tsx";
import Defect from "./Defect.tsx";
import { Audit, Claims, Dashboard, Defects, Passport, Report, ReviewQueue, Roads, Watch } from "./pages.tsx";

const NAV: Record<string, [string, string][]> = {
  CITIZEN: [["home", "My reports"], ["report", "Report damage"], ["roads", "Road map"]],
  CONTRACTOR: [["home", "My jobs"], ["claims", "Claims"], ["roads", "Road map"]],
  INSPECTOR: [["home", "Review queue"], ["watch", "Survival watch"], ["defects", "All defects"], ["roads", "Road passports"]],
  ADMIN: [["home", "Overview"], ["defects", "Defects"], ["claims", "Recovery ledger"], ["watch", "Survival watch"], ["roads", "Road passports"], ["audit", "Audit trail"]],
};

const Brand = () => <span className="text-xl font-extrabold">CivicFix <span className="rounded bg-green px-1.5 text-white">REPAIR-X</span></span>;

function App() {
  const [meta, setMeta] = useState<any>(null), [user, setUser] = useState<any>(undefined), [hash, setHash] = useState(location.hash);
  const me = () => api("/auth/me").then(setUser, () => setUser(null));
  useEffect(() => { api("/config").then(setMeta); me(); const f = () => { setHash(location.hash); scrollTo(0, 0); }; addEventListener("hashchange", f); return () => removeEventListener("hashchange", f); }, []);
  if (!meta || user === undefined) return <p className="p-8">Loading…</p>;
  if (!user) return <SignIn demo={meta.demo} done={async () => { go("/home"); await me(); }} />;
  const [, page = "home", arg] = hash.split("/");
  const role = user.role, allowed = NAV[role].map((n) => n[0]);
  let body;
  if (page === "defect") body = <Defect key={arg} id={Number(arg)} user={user} demo={meta.demo} />;
  else if (page === "road" && ["ADMIN", "INSPECTOR"].includes(role)) body = <Passport id={Number(arg)} />;
  else if (!allowed.includes(page) || page === "home") body = role === "ADMIN" ? <Dashboard /> : role === "INSPECTOR" ? <ReviewQueue /> : <Defects role={role} />;
  else if (page === "report") body = <Report meta={meta} />;
  else if (page === "claims") body = <Claims role={role} />;
  else if (page === "watch") body = <Watch />;
  else if (page === "audit") body = <Audit />;
  else if (page === "roads") body = <Roads role={role} />;
  else body = <Defects role={role} />;
  return (
    <div className="min-h-screen md:grid md:grid-cols-[15rem_1fr]">
      <div className="bg-navy text-white"><aside className="md:sticky md:top-0 md:flex md:h-screen md:flex-col">
        <div className="p-4"><Brand /></div>
        <nav aria-label="Main" className="flex gap-1 overflow-x-auto px-2 pb-2 md:flex-col md:overflow-visible">
          {NAV[role].map(([k, t]) => <a key={k} href={`#/${k}`} aria-current={page === k ? "page" : undefined}
            className={`whitespace-nowrap rounded border-l-4 px-3 py-2 ${page === k || (k === "home" && !allowed.includes(page) && !["defect", "road"].includes(page)) ? "border-[#f4c542] bg-white/15 font-extrabold" : "border-transparent hover:bg-white/10"}`}>{t}</a>)}
        </nav>
        <div className="mt-auto flex items-center justify-between gap-2 border-t border-white/20 p-4 text-sm md:block">
          <p><b>{user.name}</b><br />{role[0] + role.slice(1).toLowerCase()}</p>
          <button className="cursor-pointer underline md:mt-2" onClick={async () => { await api("/auth/logout", {}); go("/"); setUser(null); }}>Sign out</button>
        </div>
      </aside></div>
      <div className="min-w-0">
        {meta.demo && <p className="bg-amber-soft px-4 py-1.5 text-sm text-amber">Demonstration mode. All records are sample data and no real money or road is involved.</p>}
        <main className="mx-auto max-w-6xl p-4 md:p-8">{body}</main>
      </div>
    </div>
  );
}

function SignIn({ demo, done }: { demo: boolean; done: () => unknown }) {
  const a = useAction(), [join, setJoin] = useState(false), [f, setF] = useState({ name: "", email: "", password: "" });
  const field = (k: keyof typeof f) => ({ value: f[k], onChange: (e: any) => setF({ ...f, [k]: e.target.value }) });
  const login = (email: string, password: string) => a.run(async () => { await api("/auth/login", { email, password }); await done(); });
  return (
    <div className="min-h-screen lg:grid lg:grid-cols-2">
      <section className="flex flex-col justify-center gap-6 bg-navy p-8 text-white lg:p-14">
        <Brand />
        <h1 className="max-w-lg text-4xl sm:text-5xl">A repair is only a claim until the road proves it.</h1>
        <p className="max-w-md text-lg">Report damage, check the evidence of each repair, enforce the warranty and watch whether the patch lasts.</p>
        <div className="relative h-14 rounded bg-black/30" aria-hidden><span className="lane absolute inset-x-4 top-1/2 h-1" /></div>
      </section>
      <section className="flex items-center justify-center p-6">
        <div className="w-full max-w-sm space-y-4">
          <h2 className="text-2xl">{join ? "Create a citizen account" : "Sign in"}</h2>
          <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (join) a.run(async () => { await api("/auth/register", f); await done(); }); else login(f.email, f.password); }}>
            {join && <label className="block"><span>Name</span><input required minLength={2} autoComplete="name" {...field("name")} /></label>}
            <label className="block"><span>Email</span><input type="email" required autoComplete="email" {...field("email")} /></label>
            <label className="block"><span>Password</span><input type="password" required minLength={join ? 8 : 1} autoComplete={join ? "new-password" : "current-password"} {...field("password")} /></label>
            <button className="btn w-full" disabled={a.busy}>{join ? "Create account" : "Sign in"}</button>
          </form>
          {a.error}
          <button className="cursor-pointer underline" onClick={() => setJoin(!join)}>{join ? "I already have an account" : "New citizen? Create an account"}</button>
          {demo && <div className="rounded border border-dashed border-line bg-white p-3">
            <p className="mb-2 text-sm font-semibold">Demo accounts (password Demo@1234)</p>
            <div className="grid grid-cols-2 gap-2">{[["Citizen", "citizen"], ["Administrator", "admin"], ["Contractor", "contractor"], ["Inspector", "inspector"]].map(([t, e]) => (
              <button key={e} className="btn alt" disabled={a.busy} onClick={() => login(`${e}@demo.in`, "Demo@1234")}>{t}</button>))}</div>
          </div>}
        </div>
      </section>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
