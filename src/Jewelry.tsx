import { useCallback, useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import {
  ChartNoAxesCombined, Gem, LayoutDashboard, List, Megaphone, Package,
  Plus, RefreshCw, ShoppingBag, Tag, Tags, Truck, Wrench, X
} from "lucide-react";
import {
  Bar, BarChart, CartesianGrid, Cell, Legend, Pie, PieChart,
  ResponsiveContainer, Tooltip, XAxis, YAxis
} from "recharts";
import { supabase } from "./lib/supabase";
import "./jewelry.css";

type Kind = "income" | "expense";
type Section = "Pulpit" | "Historia" | "Kategorie" | "Statystyki";
type SyncStatus = "connecting" | "connected" | "offline" | "error";
type JewelryCategory = {
  id: string; kind: Kind; name: string; color: string; icon: string;
};
type JewelryTransaction = {
  id: string; kind: Kind; amount_grosz: number; transaction_date: string;
  category_id: string | null; description: string | null; created_by: string;
  created_at: string;
};
type Snapshot = { categories: JewelryCategory[]; transactions: JewelryTransaction[] };
type JewelryProps = {
  hid: string;
  ownId: string;
  authors: Record<string, string>;
  notify: (message: string) => void;
  addOpen: boolean;
  onCloseAdd: () => void;
};
type EntryValues = {
  kind: Kind; amount_grosz: number; transaction_date: string;
  category_id: string | null; description: string | null;
};
type CategoryValues = { kind: Kind; name: string; color: string; icon: string };

const SECTIONS: { label: Section; icon: typeof Gem }[] = [
  { label: "Pulpit", icon: LayoutDashboard },
  { label: "Historia", icon: List },
  { label: "Kategorie", icon: Tags },
  { label: "Statystyki", icon: ChartNoAxesCombined }
];

const ICONS = {
  gem: { icon: Gem, label: "Biżuteria" },
  tag: { icon: Tag, label: "Etykieta" },
  "shopping-bag": { icon: ShoppingBag, label: "Zakupy" },
  package: { icon: Package, label: "Materiały / opakowania" },
  wrench: { icon: Wrench, label: "Narzędzia" },
  truck: { icon: Truck, label: "Wysyłka" },
  megaphone: { icon: Megaphone, label: "Reklama" }
};

function localDate(date = new Date()): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}
function initialMonth() {
  const current = localDate().slice(0, 7);
  return current < "2027-01" ? "2027-01" : current;
}
function monthLabel(month: string) {
  return new Intl.DateTimeFormat("pl-PL", { month: "long", year: "numeric" })
    .format(new Date(month + "-01T12:00:00"));
}
function shiftMonth(month: string, delta: number) {
  const [year, value] = month.split("-").map(Number);
  return localDate(new Date(year, value - 1 + delta, 1)).slice(0, 7);
}
function defaultDate(month: string) {
  const today = localDate();
  return today.startsWith(month) ? today : month + "-01";
}
function validDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(value + "T12:00:00Z");
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === value;
}
function parseAmount(value: string): number | null {
  const normalized = value.trim().replace(/\s/g, "").replace(",", ".");
  if (!/^\d+(?:\.\d{1,2})?$/.test(normalized)) return null;
  const [whole, fraction = ""] = normalized.split(".");
  const result = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  return Number.isSafeInteger(result) && result > 0 ? result : null;
}
function money(value: number) {
  return new Intl.NumberFormat("pl-PL", { style: "currency", currency: "PLN" }).format(value / 100);
}
function totals(rows: JewelryTransaction[]) {
  let income = 0, expense = 0;
  for (const row of rows) {
    if (row.kind === "income") income += Number(row.amount_grosz);
    else expense += Number(row.amount_grosz);
  }
  return { income, expense, balance: income - expense };
}
function categoryLabel(row: JewelryTransaction, categories: JewelryCategory[]) {
  return categories.find(c => c.id === row.category_id)?.name ?? "Bez kategorii";
}
function authorLabel(row: JewelryTransaction, ownId: string, authors: Record<string, string>) {
  return row.created_by === ownId ? "Ty" : (authors[row.created_by] || "Inny użytkownik");
}
function errorText(error: unknown) {
  const e = error as { code?: string; message?: string } | null;
  if (e?.code === "23505") return "Kategoria o tej nazwie już istnieje.";
  if (e?.code === "23503") return "Kategoria jest używana przez transakcje lub nie jest już dostępna.";
  if (e?.code === "42501") return "Brak uprawnień do wykonania operacji.";
  if (e?.code === "PGRST116" || e?.code === "P0002") return "Wpis lub kategoria nie jest już dostępna. Odśwież dane.";
  if (e?.code === "22023") return "Wybierz prawidłową kategorię docelową.";
  return "Nie udało się wykonać operacji. Sprawdź połączenie i spróbuj ponownie.";
}
async function loadRows<T>(hid: string, table: string, columns: string): Promise<T[]> {
  const client = supabase;
  if (!client) throw new Error("Brak konfiguracji");
  const rows: T[] = [];
  for (let offset = 0; ; offset += 500) {
    const { data, error } = await client.from(table).select(columns)
      .eq("household_id", hid).order("id").range(offset, offset + 499);
    if (error) throw error;
    const batch = (data ?? []) as unknown as T[];
    rows.push(...batch);
    if (batch.length < 500) return rows;
  }
}
function exportCsv(rows: JewelryTransaction[], categories: JewelryCategory[], authors: Record<string, string>, ownId: string, filename: string) {
  const cell = (value: string) => {
    const safe = /^[\s]*[=+@-]/.test(value) ? "'" + value : value;
    return '"' + safe.replace(/"/g, '""') + '"';
  };
  const header = ["Data", "Rodzaj", "Kwota PLN", "Kategoria", "Opis", "Autor"];
  const lines = [header, ...rows.map(row => [
    row.transaction_date, row.kind === "income" ? "Przychód" : "Wydatek",
    (Number(row.amount_grosz) / 100).toFixed(2).replace(".", ","),
    categoryLabel(row, categories), row.description ?? "",
    authors[row.created_by] || authorLabel(row, ownId, authors)
  ])].map(row => row.map(cell).join(";")).join("\r\n");
  const url = URL.createObjectURL(new Blob(["\uFEFF", lines], { type: "text/csv;charset=utf-8;" }));
  const link = document.createElement("a");
  link.href = url; link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function CategoryIcon({ category }: { category?: JewelryCategory }) {
  const selected = category && Object.prototype.hasOwnProperty.call(ICONS, category.icon)
    ? ICONS[category.icon as keyof typeof ICONS] : ICONS.tag;
  const Icon = selected.icon;
  return <div className="jewelry-icon" style={{ color: category?.color || "var(--bu-muted)" }}><Icon size={20} aria-hidden="true"/></div>;
}

export default function Jewelry({ hid, ownId, authors, notify, addOpen, onCloseAdd }: JewelryProps) {
  const [section, setSection] = useState<Section>("Pulpit");
  const [month, setMonth] = useState(initialMonth);
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [syncStatus, setSyncStatus] = useState<SyncStatus>(() => navigator.onLine ? "connecting" : "offline");
  const [loadError, setLoadError] = useState("");
  const [actionError, setActionError] = useState("");
  const [busy, setBusy] = useState(false);
  const [localAddOpen, setLocalAddOpen] = useState(false);
  const [editing, setEditing] = useState<JewelryTransaction | null>(null);
  const [kindFilter, setKindFilter] = useState<Kind | "all">("all");
  const [categoryFilter, setCategoryFilter] = useState("");
  const [search, setSearch] = useState("");
  const [period, setPeriod] = useState("3");
  const [chartKind, setChartKind] = useState<Kind>("expense");
  const sequence = useRef(0);
  const writeLock = useRef(false);
  const mounted = useRef(false);

  const refresh = useCallback(async (background = false) => {
    if (!mounted.current) return;
    const request = ++sequence.current;
    if (!background) setLoading(true);
    try {
      const [categories, transactions] = await Promise.all([
        loadRows<JewelryCategory>(hid, "jewelry_categories", "id,kind,name,color,icon"),
        loadRows<JewelryTransaction>(hid, "jewelry_transactions", "id,kind,amount_grosz,transaction_date,category_id,description,created_by,created_at")
      ]);
      if (request !== sequence.current) return;
      categories.sort((a, b) => a.name.localeCompare(b.name, "pl"));
      transactions.sort((a, b) => b.transaction_date.localeCompare(a.transaction_date) || b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id));
      setSnapshot({ categories, transactions });
      setLoadError("");
    } catch (error) {
      if (request === sequence.current) setLoadError(errorText(error));
    } finally {
      if (request === sequence.current) setLoading(false);
    }
  }, [hid]);

  useEffect(() => {
    mounted.current = true;
    const client = supabase;
    let active = true;
    let subscribed = false;
    let running = false;
    let pending = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    function schedule() {
      if (!active || !navigator.onLine) return;
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (!active || !navigator.onLine) return;
        if (writeLock.current) { schedule(); return; }
        if (running) { pending = true; return; }
        running = true;
        void refresh(true).finally(() => {
          running = false;
          if (active && pending) { pending = false; schedule(); }
        });
      }, 350);
    }
    const online = () => { if (active) { setSyncStatus(subscribed ? "connected" : "connecting"); schedule(); } };
    const offline = () => { if (active) setSyncStatus("offline"); };
    const visible = () => { if (document.visibilityState === "visible") schedule(); };
    setSyncStatus(navigator.onLine ? "connecting" : "offline");
    const channel = client?.channel("jewelry-sync-" + hid + "-" + ownId + "-" + Math.random().toString(36).slice(2))
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "jewelry_sync", filter: "household_id=eq." + hid }, schedule)
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "jewelry_sync", filter: "household_id=eq." + hid }, schedule)
      .subscribe(status => {
        if (!active) return;
        subscribed = status === "SUBSCRIBED";
        setSyncStatus(!navigator.onLine ? "offline" : subscribed ? "connected" : status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED" ? "error" : "connecting");
        if (subscribed) schedule();
      });
    if (!client && navigator.onLine) setSyncStatus("error");
    window.addEventListener("online", online);
    window.addEventListener("offline", offline);
    document.addEventListener("visibilitychange", visible);
    const poll = setInterval(() => {
      if (document.visibilityState === "visible" && navigator.onLine) schedule();
    }, 30000);
    void refresh();
    return () => {
      active = false;
      mounted.current = false;
      sequence.current++;
      clearTimeout(timer);
      clearInterval(poll);
      window.removeEventListener("online", online);
      window.removeEventListener("offline", offline);
      document.removeEventListener("visibilitychange", visible);
      if (client && channel) void client.removeChannel(channel);
    };
  }, [hid, ownId, refresh]);

  useEffect(() => { if (addOpen) setActionError(""); }, [addOpen]);

  const categories = snapshot?.categories ?? [];
  const transactions = snapshot?.transactions ?? [];
  const ready = !!snapshot && !loading && !loadError && syncStatus !== "offline";
  const locked = !ready || busy;
  const monthRows = transactions.filter(row => row.transaction_date.startsWith(month));
  const monthly = totals(monthRows);
  const cumulative = totals(transactions.filter(row => row.transaction_date.slice(0, 7) <= month));
  const filtered = monthRows.filter(row =>
    (kindFilter === "all" || row.kind === kindFilter) &&
    (!categoryFilter || (categoryFilter === "none" ? !row.category_id : row.category_id === categoryFilter)) &&
    (`${row.description ?? ""} ${categoryLabel(row, categories)} ${authorLabel(row, ownId, authors)}`).toLocaleLowerCase("pl").includes(search.trim().toLocaleLowerCase("pl"))
  );
  const filteredTotals = totals(filtered);
  const periodStart = period === "all" ? "" : shiftMonth(month, 1 - Number(period));
  const statsRows = period === "all" ? transactions : transactions.filter(row =>
    row.transaction_date.slice(0, 7) >= periodStart && row.transaction_date.slice(0, 7) <= month
  );
  const statTotals = totals(statsRows);
  const statMonths = period === "all"
    ? [...new Set(statsRows.map(row => row.transaction_date.slice(0, 7)))].sort()
    : Array.from({ length: Number(period) }, (_, index) => shiftMonth(periodStart, index));
  const chartRows = statMonths.map(value => {
    const sum = totals(statsRows.filter(row => row.transaction_date.startsWith(value)));
    return { month: value, Przychody: sum.income / 100, Wydatki: sum.expense / 100, Bilans: sum.balance / 100 };
  });
  const grouped = new Map<string, { key: string; name: string; value: number; color: string }>();
  for (const row of statsRows.filter(row => row.kind === chartKind)) {
    const category = categories.find(c => c.id === row.category_id);
    const key = category?.id || "none";
    const previous = grouped.get(key);
    grouped.set(key, { key, name: category?.name || "Bez kategorii", value: (previous?.value || 0) + Number(row.amount_grosz), color: category?.color || "#64748b" });
  }
  const distribution = [...grouped.values()].sort((a, b) => b.value - a.value);
  const distributionTotal = distribution.reduce((sum, item) => sum + item.value, 0);

  function closeEntry() {
    setLocalAddOpen(false);
    setEditing(null);
    onCloseAdd();
    setActionError("");
  }
  function openEntry(row?: JewelryTransaction) {
    if (locked) return;
    setEditing(row ?? null);
    setLocalAddOpen(true);
    setActionError("");
  }
  function selectSection(next: Section) {
    setSection(next);
    setActionError("");
  }
  async function mutate(action: () => Promise<void>, success: string): Promise<boolean> {
    if (writeLock.current || !ready || !supabase) return false;
    writeLock.current = true;
    setBusy(true);
    setActionError("");
    try {
      await action();
      notify(success);
      await refresh();
      return true;
    } catch (error) {
      setActionError(errorText(error));
      return false;
    } finally {
      writeLock.current = false;
      setBusy(false);
    }
  }
  async function saveEntry(values: EntryValues, id?: string) {
    const client = supabase;
    if (!client) return false;
    const ok = await mutate(async () => {
      const query = id
        ? client.from("jewelry_transactions").update(values).eq("household_id", hid).eq("id", id)
        : client.from("jewelry_transactions").insert({ ...values, household_id: hid, created_by: ownId });
      const { error } = await query.select("id").single();
      if (error) throw error;
    }, id ? "Zmieniono wpis biżuterii." : "Dodano wpis biżuterii.");
    if (ok) {
      setMonth(values.transaction_date.slice(0, 7));
      setSection(current => current === "Kategorie" ? "Historia" : current);
      setKindFilter("all"); setCategoryFilter(""); setSearch("");
      closeEntry();
    }
    return ok;
  }
  async function deleteEntry(row: JewelryTransaction) {
    const client = supabase;
    if (!client || locked || !window.confirm("Usunąć ten wpis z ewidencji biżuterii?")) return;
    await mutate(async () => {
      const { error } = await client.from("jewelry_transactions").delete().eq("household_id", hid).eq("id", row.id).select("id").single();
      if (error) throw error;
    }, "Usunięto wpis biżuterii.");
  }
  async function saveCategory(values: CategoryValues, id?: string) {
    const client = supabase;
    if (!client) return false;
    return mutate(async () => {
      const query = id
        ? client.from("jewelry_categories").update(values).eq("household_id", hid).eq("id", id)
        : client.from("jewelry_categories").insert({ ...values, household_id: hid });
      const { error } = await query.select("id").single();
      if (error) throw error;
    }, id ? "Zmieniono kategorię biżuterii." : "Dodano kategorię biżuterii.");
  }
  async function deleteCategory(category: JewelryCategory, target: string | null) {
    const client = supabase;
    if (!client || locked) return false;
    if (target && !categories.some(c => c.id === target && c.id !== category.id && c.kind === category.kind)) {
      setActionError("Wybierz prawidłową kategorię docelową.");
      return false;
    }
    const ok = await mutate(async () => {
      const { error } = await client.rpc("delete_jewelry_category", {
        p_household: hid, p_category: category.id, p_target: target
      });
      if (error) throw error;
    }, "Usunięto kategorię biżuterii. Wpisy pozostają w ewidencji.");
    if (ok && categoryFilter === category.id) setCategoryFilter("");
    return ok;
  }

  return <div className="jewelry-module">
    <section className="panel jewelry-navigation">
      <div className="jewelry-heading">
        <div><h3><Gem size={20} aria-hidden="true"/> Ewidencja biżuterii</h3><p className="muted">Sprzedaż i koszty, niezależnie od budżetu domowego.</p>
          <small className="muted" role="status">{syncStatus === "connected" ? "● Synchronizacja aktywna" : syncStatus === "offline" ? "○ Brak połączenia" : syncStatus === "error" ? "○ Synchronizacja: ponowne łączenie" : "○ Łączenie z bazą…"}</small>
        </div>
        <button type="button" className="jewelry-secondary" onClick={() => void refresh()} disabled={loading || busy}><RefreshCw size={17}/> Odśwież</button>
      </div>
      <nav className="jewelry-tabs" aria-label="Nawigacja modułu biżuterii">
        {SECTIONS.map(item => <button key={item.label} type="button" className={section === item.label ? "selected" : ""} aria-current={section === item.label ? "page" : undefined} onClick={() => selectSection(item.label)}><item.icon size={19}/><span>{item.label}</span></button>)}
      </nav>
    </section>
    {loadError && <div className="notice" role="alert">{loadError} {snapshot ? "Wyświetlane dane mogą być nieaktualne." : "Nie pobrano danych biżuterii."}</div>}
    {actionError && !editing && !localAddOpen && !addOpen && section !== "Kategorie" && <div className="notice" role="alert">{actionError}</div>}
    {loading && <p className="muted" role="status">Pobieranie danych biżuterii…</p>}
    {snapshot && <>
      {section !== "Kategorie" && <div className="jewelry-controls">
        <div className="jewelry-month">
          <button type="button" className="icon-btn" aria-label="Poprzedni miesiąc biżuterii" onClick={() => setMonth(shiftMonth(month, -1))}>‹</button>
          <label>Miesiąc<input type="month" value={month} onChange={event => { if (/^\d{4}-\d{2}$/.test(event.target.value)) setMonth(event.target.value); }}/></label>
          <button type="button" className="icon-btn" aria-label="Następny miesiąc biżuterii" onClick={() => setMonth(shiftMonth(month, 1))}>›</button>
        </div>
        <button type="button" className="primary" disabled={locked} onClick={() => openEntry()}><Plus size={18}/> Dodaj wpis</button>
      </div>}
      {section === "Pulpit" && <>
        <div className="jewelry-summary">
          <SummaryCard label="Przychody" value={monthly.income} detail={monthLabel(month)} />
          <SummaryCard label="Wydatki" value={monthly.expense} detail={monthLabel(month)} />
          <SummaryCard label="Bilans miesiąca" value={monthly.balance} detail="Przychody minus wydatki" highlight />
          <SummaryCard label="Bilans narastająco" value={cumulative.balance} detail={"Do końca: " + monthLabel(month)} highlight />
        </div>
        <section className="panel">
          <div className="panel-heading"><div><h3>Ostatnie wpisy</h3><p>{monthLabel(month)}</p></div><button type="button" className="jewelry-secondary" onClick={() => selectSection("Historia")}>Zobacz historię</button></div>
          <EntryList rows={monthRows.slice(0, 6)} categories={categories} authors={authors} ownId={ownId} locked={locked} onEdit={openEntry} onDelete={row => void deleteEntry(row)}/>
        </section>
      </>}
      {section === "Historia" && <section className="panel">
        <div className="panel-heading"><div><h3>Historia biżuterii</h3><p>{monthLabel(month)}</p></div><button type="button" className="jewelry-secondary" disabled={!ready || !filtered.length} onClick={() => exportCsv(filtered, categories, authors, ownId, `bizuteria-${month}.csv`)}>Eksport CSV</button></div>
        <div className="jewelry-filters">
          <label>Szukaj<input type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder="Opis, kategoria lub autor"/></label>
          <label>Rodzaj<select value={kindFilter} onChange={event => {setKindFilter(event.target.value as Kind | "all"); setCategoryFilter("");}}><option value="all">Wszystkie wpisy</option><option value="income">Przychody</option><option value="expense">Wydatki</option></select></label>
          <label>Kategoria<select value={categoryFilter} onChange={event => setCategoryFilter(event.target.value)}><option value="">Wszystkie kategorie</option><option value="none">Bez kategorii</option>{categories.filter(c => kindFilter === "all" || c.kind === kindFilter).map(c => <option key={c.id} value={c.id}>{c.name}{kindFilter === "all" ? c.kind === "income" ? " (przychód)" : " (wydatek)" : ""}</option>)}</select></label>
        </div>
        <button type="button" className="text-button" onClick={() => {setKindFilter("all");setCategoryFilter("");setSearch("");}}>Wyczyść filtry</button>
        <div className="jewelry-inline-totals"><span>Przychody: <strong>{money(filteredTotals.income)}</strong></span><span>Wydatki: <strong>{money(filteredTotals.expense)}</strong></span><span>Bilans: <strong>{money(filteredTotals.balance)}</strong></span></div>
        <p className="muted">Liczba wpisów: {filtered.length}</p>
        <EntryList rows={filtered} categories={categories} authors={authors} ownId={ownId} locked={locked} onEdit={openEntry} onDelete={row => void deleteEntry(row)}/>
      </section>}
      {section === "Kategorie" && <CategoryPanel categories={categories} transactions={transactions} locked={locked} onSave={saveCategory} onDelete={deleteCategory} error={actionError} clearError={() => setActionError("")}/>}
      {section === "Statystyki" && <section className="panel jewelry-statistics">
        <div className="panel-heading"><h3>Statystyki biżuterii</h3><button type="button" className="jewelry-secondary" disabled={!ready || !statsRows.length} onClick={() => exportCsv(statsRows, categories, authors, ownId, `bizuteria-statystyki-${month}.csv`)}>Eksport CSV</button></div>
        <label>Okres<select value={period} onChange={event => setPeriod(event.target.value)}><option value="1">Wybrany miesiąc</option><option value="3">3 miesiące do wybranego miesiąca</option><option value="6">6 miesięcy do wybranego miesiąca</option><option value="12">12 miesięcy do wybranego miesiąca</option><option value="all">Wszystkie wpisy</option></select></label>
        <div className="stats-row"><div><span>Przychody</span><strong>{money(statTotals.income)}</strong></div><div><span>Wydatki</span><strong>{money(statTotals.expense)}</strong></div><div><span>Bilans</span><strong>{money(statTotals.balance)}</strong></div></div>
        {statsRows.length ? <>
          <h3>Przychody, wydatki i bilans</h3>
          <div className="jewelry-chart"><ResponsiveContainer width="100%" height="100%"><BarChart data={chartRows} margin={{top:8,right:8,left:0,bottom:0}}><CartesianGrid strokeDasharray="3 3" vertical={false}/><XAxis dataKey="month" tick={{fontSize:11}}/><YAxis tick={{fontSize:11}} width={55}/><Tooltip formatter={(value: unknown) => money(Number(value) * 100)}/><Legend/><Bar dataKey="Przychody" fill="#16a34a" radius={[4,4,0,0]}/><Bar dataKey="Wydatki" fill="#ef4444" radius={[4,4,0,0]}/><Bar dataKey="Bilans" fill="#8b5cf6" radius={[4,4,0,0]}/></BarChart></ResponsiveContainer></div>
          <h3>Podział według kategorii</h3>
          <div className="segmented"><button type="button" className={chartKind === "expense" ? "selected" : ""} onClick={() => setChartKind("expense")}>Wydatki</button><button type="button" className={chartKind === "income" ? "selected" : ""} onClick={() => setChartKind("income")}>Przychody</button></div>
          {distribution.length ? <>
            <div className="jewelry-chart jewelry-pie"><ResponsiveContainer width="100%" height="100%"><PieChart><Pie data={distribution} dataKey="value" nameKey="name" innerRadius="50%" outerRadius="82%" paddingAngle={1}>{distribution.map(item => <Cell key={item.key} fill={item.color}/>)}</Pie><Tooltip formatter={(value: unknown) => money(Number(value))}/></PieChart></ResponsiveContainer></div>
            <div className="jewelry-distribution">{distribution.map(item => <div key={item.key} className="jewelry-distribution-row"><span><i style={{background:item.color}}/>{item.name}</span><strong>{money(item.value)}</strong><small>{(100 * item.value / distributionTotal).toFixed(1).replace(".", ",")}%</small></div>)}</div>
          </> : <div className="empty">Brak wpisów tego rodzaju w wybranym okresie.</div>}
        </> : <div className="empty">Dodaj wpisy w wybranym okresie, aby zobaczyć wykresy.</div>}
      </section>}
    </>}
    {(addOpen || localAddOpen || editing) && <EntryForm key={editing?.id || "new"} initial={editing} month={month} categories={categories} locked={locked} busy={busy} error={actionError} onSave={saveEntry} onClose={closeEntry}/>}
  </div>;
}

function SummaryCard({ label, value, detail, highlight = false }: { label: string; value: number; detail: string; highlight?: boolean }) {
  return <article className={`summary-card${highlight ? " highlight" : ""}`}><span>{label}</span><strong>{money(value)}</strong><small>{detail}</small></article>;
}
function EntryList({ rows, categories, authors, ownId, locked, onEdit, onDelete }: {
  rows: JewelryTransaction[]; categories: JewelryCategory[]; authors: Record<string,string>; ownId: string; locked: boolean;
  onEdit: (row: JewelryTransaction) => void; onDelete: (row: JewelryTransaction) => void;
}) {
  if (!rows.length) return <div className="empty">Brak wpisów do wyświetlenia.</div>;
  return <div className="jewelry-list">{rows.map(row => {
    const category = categories.find(c => c.id === row.category_id);
    return <article className="jewelry-entry" key={row.id}>
      <CategoryIcon category={category}/>
      <div className="jewelry-entry-description"><strong>{row.description || categoryLabel(row, categories)}</strong><small>{row.transaction_date} · {categoryLabel(row, categories)} · {authorLabel(row, ownId, authors)}</small></div>
      <strong className={`jewelry-amount ${row.kind}`}>{row.kind === "income" ? "+" : "−"}{money(Number(row.amount_grosz))}</strong>
      <div className="jewelry-row-actions"><button type="button" className="icon-btn" aria-label="Edytuj wpis biżuterii" disabled={locked} onClick={() => onEdit(row)}>✎</button><button type="button" className="delete-btn" aria-label="Usuń wpis biżuterii" disabled={locked} onClick={() => onDelete(row)}>×</button></div>
    </article>;
  })}</div>;
}

function EntryForm({ initial, month, categories, locked, busy, error, onSave, onClose }: {
  initial: JewelryTransaction | null; month: string; categories: JewelryCategory[]; locked: boolean; busy: boolean; error: string;
  onSave: (values: EntryValues, id?: string) => Promise<boolean>; onClose: () => void;
}) {
  const [kind, setKind] = useState<Kind>(initial?.kind ?? "expense");
  const [amount, setAmount] = useState(initial ? (Number(initial.amount_grosz)/100).toFixed(2).replace(".", ",") : "");
  const [category, setCategory] = useState(initial?.category_id ?? "");
  const [description, setDescription] = useState(initial?.description ?? "");
  const [date, setDate] = useState(initial?.transaction_date ?? defaultDate(month));
  const [validation, setValidation] = useState("");
  async function submit(event: FormEvent) {
    event.preventDefault();
    const grosz = parseAmount(amount);
    if (grosz === null) { setValidation("Podaj dodatnią kwotę z maksymalnie dwoma miejscami po przecinku.");return; }
    if (!validDate(date)) { setValidation("Wybierz prawidłową datę."); return; }
    if (category && !categories.some(c => c.id === category && c.kind === kind)) { setValidation("Wybierz właściwą kategorię."); return; }
    setValidation("");
    await onSave({ kind, amount_grosz: grosz, transaction_date: date, category_id: category || null, description: description.trim() || null }, initial?.id);
  }
  return <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget && !busy) onClose(); }}>
    <form className="modal jewelry-form-modal" role="dialog" aria-modal="true" aria-label="Wpis biżuterii" onSubmit={event => void submit(event)}>
      <div className="modal-head"><h2>{initial ? "Edytuj wpis biżuterii" : "Dodaj wpis biżuterii"}</h2><button type="button" className="icon-btn" aria-label="Zamknij" disabled={busy} onClick={onClose}><X/></button></div>
      <div className="segmented"><button type="button" disabled={busy} className={kind === "expense" ? "selected" : ""} onClick={() => {setKind("expense");setCategory("");}}>Wydatek</button><button type="button" disabled={busy} className={kind === "income" ? "selected" : ""} onClick={() => {setKind("income");setCategory("");}}>Przychód</button></div>
      <label>Kwota (PLN)<input required autoFocus inputMode="decimal" value={amount} onChange={event => setAmount(event.target.value)} placeholder="np. 125,50" disabled={busy}/></label>
      <label>Kategoria<select value={category} onChange={event => setCategory(event.target.value)} disabled={busy}><option value="">Bez kategorii</option>{categories.filter(c => c.kind === kind).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
      <label>Opis<input value={description} onChange={event => setDescription(event.target.value)} placeholder="np. Koraliki lub sprzedany naszyjnik" disabled={busy}/></label>
      <label>Data<input type="date" required value={date} onChange={event => setDate(event.target.value)} disabled={busy}/></label>
      <small>Wpis nie zmieni budżetu domowego.</small>
      {(validation || error) && <div className="notice" role="alert">{validation || error}</div>}
      {locked && !busy && <p className="muted">Poczekaj na aktualne dane lub zamknij formularz i odśwież moduł.</p>}
      <button type="submit" className="primary full" disabled={locked}>{busy ? "Zapisywanie…" : "Zapisz wpis"}</button>
    </form>
  </div>;
}

function CategoryPanel({ categories, transactions, locked, onSave, onDelete, error, clearError }: {
  categories: JewelryCategory[]; transactions: JewelryTransaction[]; locked: boolean;
  onSave: (values: CategoryValues, id?: string) => Promise<boolean>;
  onDelete: (category: JewelryCategory, target: string | null) => Promise<boolean>; error: string; clearError: () => void;
}) {
  const [kind, setKind] = useState<Kind>("expense");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [target, setTarget] = useState("");
  const [name, setName] = useState("");
  const [color, setColor] = useState("#64748b");
  const [icon, setIcon] = useState("tag");
  const [validation, setValidation] = useState("");
  function reset() { setEditingId(null);setDeletingId(null);setTarget("");setName("");setColor("#64748b");setIcon("tag");setValidation("");clearError(); }
  const deleting = categories.find(c => c.id === deletingId);
  const affected = deleting ? transactions.filter(t => t.category_id === deleting.id).length : 0;
  async function submitDelete(event: FormEvent) {
    event.preventDefault();
    if (locked || !deleting) return;
    if (target && !categories.some(c => c.id === target && c.kind === deleting.kind && c.id !== deleting.id)) {
      setValidation("Wybierz prawidłową kategorię docelową.");
      return;
    }
    setValidation("");
    if (await onDelete(deleting, target || null)) reset();
  }
  function changeKind(next: Kind) { setKind(next); reset(); }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (locked) return;
    const trimmed = name.trim();
    if (!trimmed || trimmed.length > 80) {setValidation("Podaj nazwę kategorii (1–80 znaków).");return;}
    if (categories.some(c => c.id !== editingId && c.kind === kind && c.name.trim().toLocaleLowerCase("pl") === trimmed.toLocaleLowerCase("pl"))) {setValidation("Kategoria o tej nazwie już istnieje.");return;}
    setValidation("");
    const ok = await onSave({ kind, name: trimmed, color, icon }, editingId ?? undefined);
    if (ok) reset();
  }
  const filtered = categories.filter(c => c.kind === kind);
  return <section className="panel">
    <div className="panel-heading"><div><h3>Kategorie biżuterii</h3><p>Niezależne kategorie sprzedaży i kosztów</p></div></div>
    <div className="segmented"><button type="button" disabled={locked} className={kind === "expense" ? "selected" : ""} onClick={() => changeKind("expense")}>Wydatki</button><button type="button" disabled={locked} className={kind === "income" ? "selected" : ""} onClick={() => changeKind("income")}>Przychody</button></div>
    {!filtered.length && <div className="empty">Brak kategorii. Dodaj pierwszą poniżej.</div>}
    <div className="jewelry-list">{filtered.map(category => <article key={category.id} className="jewelry-entry">
      <CategoryIcon category={category}/>
      <div className="jewelry-entry-description"><strong>{category.name}</strong><small>Wpisy: {transactions.filter(t => t.category_id === category.id).length}</small></div>
      <div className="jewelry-row-actions"><button type="button" className="icon-btn" aria-label={"Edytuj kategorię " + category.name} disabled={locked} onClick={() => {reset();setEditingId(category.id);setName(category.name);setColor(category.color);setIcon(category.icon);}}>✎</button><button type="button" className="delete-btn" aria-label={"Usuń kategorię " + category.name} disabled={locked} onClick={() => {reset();setDeletingId(category.id);}}>×</button></div>
    </article>)}</div>
    {error && <div className="notice" role="alert">{error}</div>}
    {deletingId ? (deleting ? <form className="jewelry-category-form" onSubmit={event => void submitDelete(event)}>
      <h3>Usuń kategorię: {deleting.name}</h3>
      <p className="muted">Liczba powiązanych wpisów: {affected}. Wpisy, ich kwoty, daty i autorzy pozostaną bez zmian.</p>
      <label>Przenieś wpisy do<select value={target} onChange={event => {setTarget(event.target.value);setValidation("");clearError();}} disabled={locked}>
        <option value="">Bez kategorii</option>
        {categories.filter(c => c.kind === deleting.kind && c.id !== deleting.id).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
      </select></label>
      {validation && <p className="notice" role="alert">{validation}</p>}
      <button className="primary" type="submit" disabled={locked}>Potwierdź usunięcie</button>
      <button className="jewelry-secondary" type="button" disabled={locked} onClick={reset}>Anuluj</button>
    </form> : <div className="jewelry-category-form"><p role="status">Kategoria nie jest już dostępna.</p><button className="jewelry-secondary" type="button" onClick={reset}>Wróć</button></div>) : <form className="jewelry-category-form" onSubmit={event => void submit(event)}>
      <h3>{editingId ? "Edytuj kategorię" : "Nowa kategoria"}</h3>
      <label>Nazwa<input required maxLength={80} value={name} onChange={event => setName(event.target.value)} disabled={locked}/></label>
      <label>Kolor<input type="color" value={color} onChange={event => setColor(event.target.value)} disabled={locked}/></label>
      <label>Ikona<select value={icon} onChange={event => setIcon(event.target.value)} disabled={locked}>{!Object.prototype.hasOwnProperty.call(ICONS, icon) && <option value={icon}>Dotychczasowa ikona</option>}{Object.entries(ICONS).map(([key, value]) => <option key={key} value={key}>{value.label}</option>)}</select></label>
      {validation && <p className="notice" role="alert">{validation}</p>}
      <button className="primary" type="submit" disabled={locked}>{editingId ? "Zapisz zmiany" : "Dodaj kategorię"}</button>
      {editingId && <button className="jewelry-secondary" type="button" disabled={locked} onClick={reset}>Anuluj</button>}
    </form>}
  </section>;
}
