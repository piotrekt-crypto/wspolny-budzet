import "./mobile-ui.css";
import Jewelry from "./Jewelry";
import { suggestBudgetMonth, readBankFile, validDate } from "./lib/bankImport";
import type { BankOperation } from "./lib/bankImport";
import { useEffect, useMemo, useState, useRef } from "react";
import type { FormEvent } from "react";
import { BarChart3, CalendarDays, ChartNoAxesCombined, CircleHelp, FileUp, Gem, LayoutDashboard, LogOut, Menu, PiggyBank, Plus, Settings, Wallet, X } from "lucide-react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis, PieChart, Pie, Cell, LineChart, Line, Legend } from "recharts";
import { isSupabaseConfigured, supabase } from "./lib/supabase";

type Tx = { id: string; kind: "expense" | "income"; amount_grosz: number; description: string | null; transaction_date: string; budget_month: string; category_id: string | null; created_by: string };
type Category = { id: string; name: string; kind: "expense" | "income"; color: string; icon: string | null };
type BudgetLimit = { id: string; category_id: string | null; period: string; amount_grosz: number };
type Bill = {id:string; name:string; amount_grosz:number; category_id:string|null; start_date:string; interval_months:number; end_date:string|null};
type Payment = {bill_id:string; period:string; transaction_id:string};
function billDue(b:Bill, month:string) {
 const [y,m]=month.split('-').map(Number), [sy,sm,sd]=b.start_date.split('-').map(Number);
 const diff=(y-sy)*12+m-sm;
 const due=month+'-'+String(Math.min(sd,new Date(y,m,0).getDate())).padStart(2,'0');
 return diff>=0 && diff%b.interval_months===0 && (!b.end_date || due<=b.end_date) ? due : null;
}
type ProfileHousehold = { household_id: string };

const localDate = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;
const money = (grosz: number) => new Intl.NumberFormat("pl-PL", { style: "currency", currency: "PLN" }).format(grosz / 100);
const monthStart = () => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1).toISOString().slice(0, 10); };

const categoryIcons: Record<string,string> = { cart:"🛒", car:"🚗", home:"🏠", sport:"🏃", health:"💊", food:"🍴", travel:"✈️", clothes:"👕", fun:"🎮", work:"💼", gift:"🎁", other:"•" };

function polishError(value: string) {
  const rules: [RegExp,string][] = [
    [/invalid login credentials/i,"Nieprawidłowy e-mail lub hasło."], [/email not confirmed/i,"Potwierdź adres e-mail."], [/rate limit|too many requests/i,"Zbyt wiele prób. Spróbuj później."], [/expired|otp_expired/i,"Link lub sesja wygasły. Spróbuj ponownie."], [/same password/i,"Nowe hasło musi różnić się od poprzedniego."], [/weak password|password should/i,"Hasło nie spełnia wymagań bezpieczeństwa."], [/already registered/i,"Konto już istnieje."], [/permission denied|row.level security|not authorized/i,"Brak uprawnień do wykonania operacji."], [/duplicate key|already paid/i,"Taki wpis już istnieje."], [/foreign key/i,"Operacja jest niemożliwa ze względu na powiązane dane."], [/failed to fetch|network|fetch error/i,"Błąd połączenia. Spróbuj ponownie."]];
  return rules.find(([pattern])=>pattern.test(value))?.[1] ?? "Nie udało się wykonać operacji. Spróbuj ponownie lub skontaktuj się z administratorem.";
}
export default function App() {
  const [authors,setAuthors]=useState<Record<string,string>>({});
  const [syncStatus,setSyncStatus]=useState("connecting");
  const [billRevision,setBillRevision]=useState(0);
  const [limits, setLimits] = useState<BudgetLimit[]>([]);
  const [limitsReady, setLimitsReady] = useState(false);
  const [limitMonth, setLimitMonth] = useState(() => localDate().slice(0,7));
  const [limitScope, setLimitScope] = useState("default");
  const [limitCategory, setLimitCategory] = useState("");
  const [limitAmount, setLimitAmount] = useState("");
  const [limitBusy, setLimitBusy] = useState(false);
  const [catKind, setCatKind] = useState<"expense" | "income">("expense");
  const [catEdit, setCatEdit] = useState<string | null>(null);
  const [catName, setCatName] = useState("");
  const [catColor, setCatColor] = useState("#64748b");
  const [catIcon, setCatIcon] = useState("other");
  const [catBusy, setCatBusy] = useState(false);
  const [catDelete, setCatDelete] = useState<Category | null>(null);
  const [catTarget, setCatTarget] = useState("");
  const [session, setSession] = useState<any>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [authMode, setAuthMode] = useState<"login" | "signup" | "forgot">("login");
  const [authReady,setAuthReady]=useState(false);
  const [recovering,setRecovering]=useState(()=>new URLSearchParams(location.hash.slice(1)).get("type")==="recovery");
  const [householdLoading,setHouseholdLoading]=useState(true);
  const [householdFailed,setHouseholdFailed]=useState(false);
  const writeLock=useRef(false);
  const [message, setMessage] = useState("");
  const [toast,setToast] = useState("");
  const [theme,setTheme] = useState(() => { try { return localStorage.getItem("budget-theme") || "system"; } catch { return "system"; } });
  useEffect(() => { document.documentElement.dataset.budgetTheme=theme; try { localStorage.setItem("budget-theme",theme); } catch {} },[theme]);
  useEffect(() => { if (!toast) return; const timer=window.setTimeout(()=>setToast(""),4000); return ()=>window.clearTimeout(timer); },[toast]);
  const [householdId, setHouseholdId] = useState<string | null>(null);
  const [transactions, setTransactions] = useState<Tx[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [tab, setTab] = useState("Pulpit");
  const [showAdd, setShowAdd] = useState(false);
  const [jewelryAddOpen, setJewelryAddOpen] = useState(false);
  useEffect(() => {
    if (tab !== "Biżuteria" || !session) setJewelryAddOpen(false);
    if (tab === "Biżuteria") setShowAdd(false);
  }, [tab, session?.user?.id]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [historyBasis,setHistoryBasis]=useState<"actual"|"budget">("actual");
  const [historyMonth, setHistoryMonth] = useState(() => localDate().slice(0,7));
  const [filterKind, setFilterKind] = useState("all");
  const [filterCategory, setFilterCategory] = useState("");
  const [search, setSearch] = useState("");
  const [kind, setKind] = useState<"expense" | "income">("expense");
  const [amount, setAmount] = useState("");
  const [description, setDescription] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [date, setDate] = useState(localDate());
  const [budgetMonth,setBudgetMonth]=useState(localDate().slice(0,7));
  const [manualBudgetMonth,setManualBudgetMonth]=useState(false);
  function suggestedBudgetMonth(d:string,k:"expense"|"income",id:string) {
    const name=categories.find(c=>c.id===id)?.name.trim().toLocaleLowerCase("pl") ?? "";
    return suggestBudgetMonth(d, k==="income" && /^(wynagrodzeni[ea]|pensja|wypłata)(\s|$)/.test(name));
  }
  useEffect(()=>{if(showAdd && !manualBudgetMonth) setBudgetMonth(suggestedBudgetMonth(date,kind,categoryId));},[showAdd,manualBudgetMonth,date,kind,categoryId,categories]);
  const [busy, setBusy] = useState(false);
  const [mobileMenu, setMobileMenu] = useState(false);
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [passwordMessage, setPasswordMessage] = useState("");

  useEffect(() => {
    if (!supabase) return;
    const { data: listener } = supabase.auth.onAuthStateChange((event, next) => {
      if(event === "PASSWORD_RECOVERY") setRecovering(true);
      setSession(next); setAuthReady(true);
    });
    return () => listener.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (!session || !supabase) { setHouseholdId(null); setTransactions([]); setCategories([]); setLimits([]); setLimitsReady(false); setHouseholdLoading(false); return; }
    if (!recovering) void loadHousehold();
  }, [session?.user?.id,recovering]);

  useEffect(() => {
    if (!supabase || !householdId || !session?.user?.id || recovering) return;
    const client=supabase, hid=householdId;
    let active=true, running=false, pending=false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    setAuthors({}); setSyncStatus("connecting");
    async function refresh() {
      if (!active) return;
      if (running) { pending=true; return; }
      running=true;
      try {
        await loadData(hid);
        const result=await client.rpc("list_household_members",{p_household:hid});
        if(active) {
          if(!result.error) setAuthors(Object.fromEntries((result.data??[]).map((m:Member)=>[m.user_id,m.email])));
          setBillRevision(v=>v+1);
        }
      } catch { if(active) setSyncStatus("error"); }
      finally { running=false; if(active&&pending){pending=false;schedule();} }
    }
    function schedule(){ if(!active)return; clearTimeout(timer); timer=setTimeout(()=>void refresh(),350); }
    let channel=client.channel("budget-sync-"+hid);
    for(const table of ["transactions","categories","budget_limits","recurring_bills","savings_accounts","savings_movements"]) {
      channel=channel.on("postgres_changes",{event:"INSERT",schema:"public",table,filter:"household_id=eq."+hid},schedule)
        .on("postgres_changes",{event:"UPDATE",schema:"public",table,filter:"household_id=eq."+hid},schedule)
        .on("postgres_changes",{event:"DELETE",schema:"public",table},schedule);
    }
    channel.subscribe(status=>{if(!active)return;setSyncStatus(status==="SUBSCRIBED"?"connected":"connecting");if(status==="SUBSCRIBED")schedule();});
    const online=()=>{setSyncStatus("connecting");schedule();};
    const offline=()=>setSyncStatus("offline");
    const visible=()=>{if(document.visibilityState==="visible")schedule();};
    window.addEventListener("online",online);window.addEventListener("offline",offline);document.addEventListener("visibilitychange",visible);
    const poll=setInterval(()=>{if(document.visibilityState==="visible"&&navigator.onLine)schedule();},30000);
    schedule();
    return ()=>{active=false;clearTimeout(timer);clearInterval(poll);window.removeEventListener("online",online);window.removeEventListener("offline",offline);document.removeEventListener("visibilitychange",visible);void client.removeChannel(channel);};
  },[householdId,session?.user?.id,recovering]);

  async function loadHousehold() {
    if (!supabase || !session) return;
    setHouseholdLoading(true); setHouseholdFailed(false);
    try {
      const { data, error } = await supabase.from("household_members").select("household_id").eq("user_id", session.user.id).limit(1).maybeSingle();
      if(error) throw error;
      if (!data) { setHouseholdId(null); return; }
      await loadData((data as ProfileHousehold).household_id);
      setHouseholdId((data as ProfileHousehold).household_id);
    } catch { setHouseholdFailed(true); } finally { setHouseholdLoading(false); }
  }

  async function loadTransactions(hid: string) {
    if (!supabase) return {data: [] as Tx[], error: null};
    const rows: Tx[] = [];
    for (let offset = 0; ; offset += 500) {
      const {data, error} = await supabase.from("transactions").select("*").eq("household_id",hid).order("transaction_date",{ascending:false}).order("id").range(offset,offset+499);
      if (error) return {data:null,error};
      rows.push(...((data ?? []) as Tx[]));
      if (!data || data.length < 500) return {data:rows,error:null};
    }
  }

  function openAdd() {
    setEditingId(null); setKind("expense"); setAmount(""); setDescription(""); setCategoryId(""); setDate(localDate()); setBudgetMonth(localDate().slice(0,7)); setManualBudgetMonth(false); setShowAdd(true);
  }
  function openContextAdd() {
    if (tab === "Biżuteria") setJewelryAddOpen(true);
    else openAdd();
  }
  function openEdit(t: Tx) {
    setEditingId(t.id); setKind(t.kind); setAmount((t.amount_grosz/100).toFixed(2).replace(".",",")); setDescription(t.description ?? ""); setCategoryId(t.category_id ?? ""); setDate(t.transaction_date); setBudgetMonth((t.budget_month || t.transaction_date).slice(0,7)); setManualBudgetMonth(true); setShowAdd(true);
  }
  function moveMonth(delta: number) {
    const [y,m] = historyMonth.split("-").map(Number);
    setHistoryMonth(localDate(new Date(y,m-1+delta,1)).slice(0,7));
  }

  async function loadData(hid: string) {
    if (!supabase) return;
    const [tx, cats, lim] = await Promise.all([
      loadTransactions(hid),
      supabase.from("categories").select("*").eq("household_id", hid).order("name"),
      supabase.from("budget_limits").select("*").eq("household_id",hid)
    ]);
    setLimitsReady(!lim.error && !tx.error && !cats.error);
    if (lim.error) { setLimits([]); setMessage(polishError(lim.error.message)); } else setLimits((lim.data ?? []) as BudgetLimit[]);
    if (tx.error) setMessage(polishError(tx.error.message)); else setTransactions((tx.data ?? []) as Tx[]);
    if (cats.error) setMessage(polishError(cats.error.message)); else setCategories((cats.data ?? []) as Category[]);
  }

  async function saveLimit(e: FormEvent, remove = false) {
    e.preventDefault();
    if (!supabase || !householdId || limitBusy || !limitsReady) return;
    const period = limitScope === "default" ? "default" : limitMonth;
    const cid = limitCategory || null;
    const existing = limits.find(l=>l.period===period && l.category_id===cid);
    const raw = limitAmount.trim().replace(",", ".");
    const value = Math.round(Number(raw)*100);
    if (!remove && (!/^\d+(\.\d{1,2})?$/.test(raw) || !Number.isSafeInteger(value) || value<0)) { setMessage("Podaj prawidłową kwotę (maksymalnie dwa miejsca po przecinku)."); return; }
    setLimitBusy(true); setMessage("");
    try {
      if (remove && !existing) return;
      const result = remove ? await supabase.from("budget_limits").delete().eq("id",existing!.id).eq("household_id",householdId).select("id").single() : existing ? await supabase.from("budget_limits").update({amount_grosz:value}).eq("id",existing.id).eq("household_id",householdId).select("id").single() : await supabase.from("budget_limits").insert({household_id:householdId,category_id:cid,period,amount_grosz:value}).select("id").single();
      if (result.error) { setMessage(polishError(result.error.message)); return; }
      await loadData(householdId); setLimitAmount(""); setToast("Zapisano ustawienia limitu.");
    } catch { setMessage("Błąd połączenia."); } finally { setLimitBusy(false); }
  }
  function resetCategory() { setCatEdit(null); setCatName(""); setCatColor("#64748b"); setCatIcon("other"); }
  async function saveCategory(e: FormEvent) {
    e.preventDefault(); if (!supabase || !householdId || catBusy) return;
    const name = catName.trim();
    if (!name) { setMessage("Podaj nazwę kategorii."); return; }
    if (categories.some(c=>c.kind===catKind && c.id!==catEdit && c.name.toLocaleLowerCase()===name.toLocaleLowerCase())) { setMessage("Taka kategoria już istnieje."); return; }
    setCatBusy(true); setMessage("");
    try {
      const values = {name, color:catColor, icon:catIcon};
      const result = catEdit ? await supabase.from("categories").update(values).eq("id",catEdit).eq("household_id",householdId).select("id").single() : await supabase.from("categories").insert({...values,kind:catKind,household_id:householdId}).select("id").single();
      if (result.error) { setMessage(polishError(result.error.message)); return; }
      resetCategory(); await loadData(householdId); setToast("Zapisano kategorię.");
    } catch { setMessage("Błąd połączenia."); } finally { setCatBusy(false); }
  }
  async function removeCategory(e: FormEvent) {
    e.preventDefault(); if (!supabase || !householdId || !catDelete || catBusy) return;
    setCatBusy(true); setMessage("");
    try {
      const {error} = await supabase.rpc("remove_budget_category", {p_household:householdId,p_category:catDelete.id,p_target:catTarget || null});
      if (error) { setMessage(polishError(error.message)); return; }
      if (filterCategory===catDelete.id) setFilterCategory("");
      resetCategory(); setCatDelete(null); await loadData(householdId); setToast("Usunięto kategorię.");
    } catch { setMessage("Błąd połączenia."); } finally { setCatBusy(false); }
  }

  async function authenticate(e: FormEvent) {
    e.preventDefault(); if (!supabase || writeLock.current) return;
    writeLock.current=true; setBusy(true); setMessage("");
    try {
      if(authMode === "forgot") {
        const {error}=await supabase.auth.resetPasswordForEmail(email.trim(),{redirectTo:location.origin+location.pathname});
        if(error) setMessage(polishError(error.message));
        else setMessage("Jeśli konto istnieje, otrzymasz wiadomość z linkiem do zmiany hasła.");
      } else {
        const result=authMode === "login" ? await supabase.auth.signInWithPassword({email:email.trim(),password}) : await supabase.auth.signUp({email:email.trim(),password});
        if(result.error) setMessage(polishError(result.error.message));
        else if(authMode === "signup") setMessage("Sprawdź pocztę i potwierdź adres e-mail.");
      }
    } catch { setMessage("Błąd połączenia. Spróbuj ponownie."); } finally {writeLock.current=false;setBusy(false);}
  }
  async function resetPassword(e:FormEvent) {
    e.preventDefault(); if(!supabase || !session || writeLock.current) return;
    if(newPassword.length<8 || newPassword!==confirmPassword){setMessage("Hasła muszą być identyczne i mieć minimum 8 znaków.");return;}
    writeLock.current=true;setBusy(true);setMessage("");
    try {const {error}=await supabase.auth.updateUser({password:newPassword});if(error){setMessage(polishError(error.message));return;} setNewPassword("");setConfirmPassword("");setPassword("");await supabase.auth.signOut();setRecovering(false);setAuthMode("login");setMessage("Hasło zmienione. Zaloguj się ponownie.");} catch {setMessage("Błąd połączenia.");} finally {writeLock.current=false;setBusy(false);}
  }

  async function changePassword(e: FormEvent) {
    e.preventDefault();
    if (!supabase || !session || passwordBusy) return;
    if (newPassword.length < 8) {
      setPasswordMessage("Hasło musi mieć minimum 8 znaków.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordMessage("Hasła nie są identyczne.");
      return;
    }
    setPasswordBusy(true);
    setPasswordMessage("");
    try {
      const { error } = await supabase.auth.updateUser({ password: newPassword });
      if (error) {
        setPasswordMessage(polishError(error.message));
        return;
      }
      setNewPassword("");
      setConfirmPassword("");
      setPasswordMessage("Hasło zostało zmienione.");
    } catch {
      setPasswordMessage("Błąd połączenia. Spróbuj ponownie.");
    } finally {
      setPasswordBusy(false);
    }
  }

  async function createHousehold(e: FormEvent) {
    e.preventDefault(); if (writeLock.current || !supabase || !session) return;
    writeLock.current=true; setBusy(true);
    try {
    setBusy(true); setMessage("");
    const { data, error } = await supabase.rpc("create_household", { household_name: "Nasz dom" });

    if (error) setMessage(polishError(error.message));
    else { setHouseholdId(data as string); await loadData(data as string); }    } catch { setMessage("Błąd połączenia."); } finally {writeLock.current=false;setBusy(false);}
  }

  async function addTransaction(e: FormEvent) {
    e.preventDefault();
    if (writeLock.current || !supabase || !session || !householdId) return;
    const parsed = Number(amount.replace(",", "."));
    if (!Number.isFinite(parsed) || parsed <= 0) { setMessage("Wpisz prawidłową kwotę."); return; }
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(budgetMonth)) { setMessage("Wybierz prawidłowy miesiąc budżetowy."); return; }
    writeLock.current=true; setBusy(true);
    try {
    setBusy(true);
    const values = {kind, amount_grosz: Math.round(parsed * 100), description: description.trim() || null, category_id: categoryId || null, transaction_date: date, budget_month: budgetMonth+"-01"};
    const { error } = editingId
      ? await supabase.from("transactions").update(values).eq("id",editingId).eq("household_id",householdId).select("id").single()
      : await supabase.from("transactions").insert({...values, household_id:householdId, created_by:session.user.id});

    if (error) setMessage(polishError(error.message));
    else { setShowAdd(false); setAmount(""); setDescription(""); await loadData(householdId); setToast(editingId?"Zapisano zmiany.":"Dodano transakcję."); }    } catch { setMessage("Błąd połączenia."); } finally {writeLock.current=false;setBusy(false);}
  }

  async function deleteTransaction(id: string) {
    if (writeLock.current || !supabase || !householdId || !confirm("Usunąć ten wpis?")) return;
    writeLock.current=true; setBusy(true);
    try {
    const { error } = await supabase.from("transactions").delete().eq("id", id).eq("household_id", householdId).select("id").single();
    if (error) setMessage(polishError(error.message)); else { await loadData(householdId); setToast("Usunięto transakcję."); }    } catch { setMessage("Błąd połączenia."); } finally {writeLock.current=false;setBusy(false);}
  }

  const [savingsSnapshot,setSavingsSnapshot]=useState<{key:string;accounts:SavingsAccount[];movements:SavingsMovement[]}|null>(null);
  const savingsKey=householdId&&session?.user?.id?householdId+":"+session.user.id:"";
  useEffect(()=>{
    let active=true;
    if(!householdId||!savingsKey||recovering||!supabase)return;
    const db=supabase,hid=householdId;
    async function load(){
      try {
        const accounts:SavingsAccount[]=[], movements:SavingsMovement[]=[];
        for(let offset=0;;offset+=500){const r=await db.from("savings_accounts").select("id,name,initial_balance_grosz,opening_date,is_active").eq("household_id",hid).order("id").range(offset,offset+499);if(r.error)throw r.error;accounts.push(...(r.data??[]) as SavingsAccount[]);if((r.data??[]).length<500)break;}
        for(let offset=0;;offset+=500){const r=await db.from("savings_movements").select("id,savings_account_id,created_by,kind,amount_grosz,movement_date,description").eq("household_id",hid).order("id").range(offset,offset+499);if(r.error)throw r.error;movements.push(...(r.data??[]) as SavingsMovement[]);if((r.data??[]).length<500)break;}
        if(active)setSavingsSnapshot({key:savingsKey,accounts,movements});
      }catch{if(active)setSavingsSnapshot(null);}
    }
    void load();return()=>{active=false;};
  },[householdId,savingsKey,billRevision,recovering,tab]);
  const savingsData=savingsSnapshot?.key===savingsKey?savingsSnapshot:null;
  const [currentMonth,setDashboardMonth] = useState(() => localDate().slice(0,7));
  const monthTx = transactions.filter(t => (t.budget_month || t.transaction_date).startsWith(currentMonth));
  const expenses = monthTx.filter(t => t.kind === "expense").reduce((s,t) => s+t.amount_grosz, 0);
  const income = monthTx.filter(t => t.kind === "income").reduce((s,t) => s+t.amount_grosz, 0);
  const monthlySaved=savingsData?savingsNet(savingsData.movements.filter(m=>m.movement_date.startsWith(currentMonth))):null;
  const totalSaved=savingsData?savingsData.accounts.reduce((n,a)=>n+Number(a.initial_balance_grosz),0)+savingsNet(savingsData.movements):null;
  const categoryTotals = useMemo(() => categories.filter(c => c.kind === "expense").map(c => ({
    name: c.name, amount: monthTx.filter(t => t.kind === "expense" && t.category_id === c.id).reduce((s,t)=>s+t.amount_grosz,0)/100
  })).filter(c => c.amount > 0).sort((a,b)=>b.amount-a.amount).slice(0,6), [categories, transactions, currentMonth]);
  const filtered = transactions.filter(t => (historyBasis==="budget"?budgetMonthOf(t):t.transaction_date).startsWith(historyMonth) && (filterKind === "all" || t.kind === filterKind) && (!filterCategory || t.category_id === filterCategory) && `${t.description ?? ""} ${categories.find(c=>c.id===t.category_id)?.name ?? ""}`.toLocaleLowerCase("pl").includes(search.trim().toLocaleLowerCase("pl")));
  const filteredIncome = filtered.filter(t=>t.kind==="income").reduce((sum,t)=>sum+t.amount_grosz,0);
  const filteredExpense = filtered.filter(t=>t.kind==="expense").reduce((sum,t)=>sum+t.amount_grosz,0);
  const selectedLimit = limits.find(l=>l.category_id===(limitCategory||null) && l.period===(limitScope==="default"?"default":limitMonth));
  const effectiveLimit = (cid: string | null) => limits.find(l=>l.category_id===cid && l.period===limitMonth) ?? limits.find(l=>l.category_id===cid && l.period==="default");
  const limitExpenses = transactions.filter(t=>t.kind==="expense" && (t.budget_month || t.transaction_date).startsWith(limitMonth));
  const limitRows = [{id:null as string|null,name:"Budżet miesięczny"},...categories.filter(c=>c.kind==="expense").map(c=>({id:c.id,name:c.name}))].map(c=>({...c,limit:effectiveLimit(c.id),spent:limitExpenses.filter(t=>c.id===null||t.category_id===c.id).reduce((a,t)=>a+t.amount_grosz,0)}));
  const nav = [{ label:"Pulpit", icon:LayoutDashboard },{ label:"Transakcje", icon:Wallet },{ label:"Oszczędności", icon:PiggyBank },{ label:"Limity", icon:Wallet },{ label:"Import", icon:FileUp },{ label:"Statystyki", icon:ChartNoAxesCombined },{ label:"Stałe opłaty", icon:CalendarDays },{ label:"Biżuteria", icon:Gem },{ label:"Ustawienia", icon:Settings }];

  if (!isSupabaseConfigured) return <main className="center"><section className="auth-card"><h1>Domowy Budżet</h1><p>Brakuje konfiguracji Supabase. Skopiuj <code>.env.example</code> do <code>.env</code> i uzupełnij dane projektu.</p></section></main>;
  if (!authReady) return <main className="center"><p role="status">Sprawdzanie sesji…</p></main>;
  if (recovering) return <main className="center"><form className="auth-card" onSubmit={resetPassword}><h1>Ustaw nowe hasło</h1>{session?<><label>Nowe hasło<input type="password" autoComplete="new-password" required minLength={8} value={newPassword} onChange={e=>setNewPassword(e.target.value)}/></label><label>Powtórz hasło<input type="password" autoComplete="new-password" required minLength={8} value={confirmPassword} onChange={e=>setConfirmPassword(e.target.value)}/></label><button className="primary full" disabled={busy}>{busy?"Zapisywanie…":"Zmień hasło"}</button></>:<p>Link jest nieważny lub wygasł.</p>}<button type="button" disabled={busy} onClick={async()=>{await supabase?.auth.signOut();setRecovering(false);setAuthMode("login");setMessage("");}}>Wróć do logowania</button>{message&&<p role="status" className="notice">{message}</p>}</form></main>;
  if (!session) return <main className="center"><form className="auth-card" onSubmit={authenticate}>
    <div className="brand-icon"><Wallet /></div><p className="eyebrow">WSPÓLNE FINANSE</p><h1>Domowy Budżet</h1><p className="muted">Zaloguj się do rodzinnego budżetu.</p>
    <label>E-mail<input type="email" required value={email} onChange={e=>setEmail(e.target.value)} placeholder="adres@email.pl" /></label>
    {authMode!=="forgot"&&<label>Hasło<input type="password" required minLength={8} value={password} onChange={e=>setPassword(e.target.value)} placeholder="Minimum 8 znaków" /></label>}
    <button className="primary full" disabled={busy}>{busy ? "Proszę czekać…" : authMode === "forgot" ? "Wyślij link" : authMode === "login" ? "Zaloguj się" : "Utwórz konto"}</button>
    <button type="button" className="text-button" onClick={()=>setAuthMode(authMode==="login"?"signup":"login")}>{authMode==="login"?"Pierwsze konto? Zarejestruj się":"Masz już konto? Zaloguj się"}</button>
    {authMode==="login"&&<button type="button" disabled={busy} className="text-button" onClick={()=>{setAuthMode("forgot");setMessage("");}}>Nie pamiętasz hasła?</button>}
    {message && <p className="notice">{message}</p>}
  </form></main>;

  if (householdLoading) return <main className="center"><p role="status">Ładowanie budżetu…</p></main>;
  if (householdFailed) return <main className="center"><section className="auth-card"><p>Nie udało się pobrać budżetu.</p><button onClick={()=>void loadHousehold()}>Spróbuj ponownie</button><button onClick={()=>supabase?.auth.signOut()}>Wyloguj</button></section></main>;
  if (!householdId) return <main className="center" style={{display:"flex",flexDirection:"column",alignItems:"center",justifyContent:"center"}}><form className="auth-card" onSubmit={createHousehold}><div className="brand-icon"><Wallet /></div><h1>Utwórz budżet domowy</h1><p className="muted">To pierwsze konto w gospodarstwie? Utwórz wspólną przestrzeń. Jeśli masz zaproszenie, zaakceptuj je poniżej zamiast tworzyć nowy budżet.</p><button className="primary full" disabled={busy}>{busy?"Tworzenie…":"Utwórz wspólny budżet"}</button>{message&&<p className="notice">{message}</p>}</form><InvitePanel key={session.user.id} onJoined={loadHousehold}/></main>;

  return <div className="app-shell">
    <aside className={`sidebar ${mobileMenu?"open":""}`}><div className="brand"><div className="brand-icon small"><Wallet/></div><div><strong>Domowy Budżet</strong><small>Wspólne finanse</small></div><button className="icon-btn close-menu" onClick={()=>setMobileMenu(false)}><X/></button></div>
      <nav>{nav.map(item=><button key={item.label} className={`nav-item ${tab===item.label?"active":""}`} onClick={()=>{setTab(item.label);setMobileMenu(false)}}><item.icon size={19}/>{item.label}</button>)}</nav>
      <div className="sidebar-bottom"><span className="status-dot"/> {tab==="Biżuteria"?"Biżuteria: osobna ewidencja":"Synchronizacja z bazą aktywna"} <button className="nav-item" onClick={()=>supabase?.auth.signOut()}><LogOut size={18}/> Wyloguj</button></div>
    </aside>
    {mobileMenu&&<button className="scrim" onClick={()=>setMobileMenu(false)} aria-label="Zamknij menu"/>}
    <main className="main-content">
      <header className="topbar"><button className="icon-btn menu-toggle" onClick={()=>setMobileMenu(true)}><Menu/></button><div><p className="eyebrow">{tab==="Biżuteria"?"EWIDENCJA BIŻUTERII":"TWOJE GOSPODARSTWO"}</p><h2>{tab}</h2>{tab!=="Biżuteria"&&<small className="muted" role="status">{syncStatus==="connected"?"● Synchronizacja aktywna":syncStatus==="offline"?"○ Brak połączenia":"○ Synchronizacja: ponowne łączenie"}</small>}</div><div className="top-actions"><span className="user-chip">{session.user.email}</span><button className="primary" aria-label={tab==="Biżuteria"?"Dodaj wpis biżuterii":"Dodaj wpis do budżetu domowego"} onClick={openContextAdd}><Plus size={18}/> Dodaj wpis</button></div></header>
      {busy&&<p role="status" className="muted">Trwa operacja…</p>}
      {message&&<div className="notice global-notice" role="alert">{message}<button onClick={()=>setMessage("")}>×</button></div>}
      {tab==="Pulpit"&&<><section className="welcome"><div><h1>Dzień dobry!</h1><p>Oto podsumowanie Waszych finansów w wybranym miesiącu.</p></div><label>Miesiąc<input type="month" value={currentMonth} onChange={e=>{if(e.target.value)setDashboardMonth(e.target.value)}}/></label></section>
        <section className="summary-grid savings-dashboard"><article className="summary-card"><span>Przychody</span><strong>{money(income)}</strong><small>Według miesiąca budżetowego</small></article><article className="summary-card"><span>Wydatki</span><strong>{money(expenses)}</strong><small>Bez przelewów na oszczędności</small></article><article className="summary-card"><span>Odłożono netto</span><strong>{monthlySaved===null?"—":money(monthlySaved)}</strong><small>Wpłaty minus wypłaty</small></article><article className="summary-card highlight"><span>Dostępny budżet</span><strong>{monthlySaved===null?"—":money(income-expenses-monthlySaved)}</strong><small>Przychody minus wydatki i oszczędności netto</small></article><article className="summary-card savings-total"><span>Łączne oszczędności</span><strong>{totalSaved===null?"—":money(totalSaved)}</strong><small>Aktualne saldo wszystkich kont, także archiwalnych</small><button className="text-button" onClick={()=>setTab("Oszczędności")}>Zobacz oszczędności</button></article></section>{!savingsData&&<p className="muted">Dane oszczędności niedostępne lub w trakcie pobierania.</p>}
        <BillsPanel key={householdId+"-summary-"+currentMonth} initialMonth={currentMonth} hid={householdId} categories={categories} transactions={transactions} revision={billRevision} refresh={async()=>{await loadData(householdId);setBillRevision(v=>v+1)}} summary onOpen={()=>setTab("Stałe opłaty")}/>
        <section className="panel" style={{marginBottom:16}}><div className="panel-heading"><h3>Limity budżetowe</h3><button className="primary" onClick={()=>{setLimitMonth(currentMonth);setTab("Limity")}}>Zarządzaj</button></div>{limitsReady?<LimitOverview rows={limitRowsFor(currentMonth,limits,categories,transactions)}/>:<p className="muted">Limity niedostępne – sprawdź połączenie z bazą.</p>}</section>
        <section className="content-grid"><article className="panel chart-panel"><div className="panel-heading"><div><h3>Wydatki według kategorii</h3><p>Podział w wybranym miesiącu</p></div><BarChart3/></div>{categoryTotals.length?<div className="chart"><ResponsiveContainer width="100%" height="100%"><BarChart data={categoryTotals} margin={{top:10,right:8,left:0,bottom:0}}><CartesianGrid strokeDasharray="3 3" vertical={false}/><XAxis dataKey="name" tick={{fontSize:11}}/><YAxis tick={{fontSize:11}}/><Tooltip formatter={(v:any)=>money(Number(v)*100)}/><Bar dataKey="amount" fill="#6c8cff" radius={[6,6,0,0]}/></BarChart></ResponsiveContainer></div>:<div className="empty">Dodaj pierwsze wydatki, aby zobaczyć wykres.</div>}</article>
          <article className="panel"><div className="panel-heading"><div><h3>Ostatnie wpisy</h3><p>Najnowsze transakcje w wybranym budżecie</p></div></div><TransactionList authors={authors} ownId={session.user.id} items={monthTx.slice(0,6)} categories={categories} onDelete={deleteTransaction} onEdit={openEdit}/></article></section>
      </>}
      {tab==="Transakcje"&&<section className="panel">
        <div className="panel-heading"><div><h3>Historia transakcji</h3><p>Przeglądaj i edytuj wpisy</p></div><button className="primary" onClick={openAdd}><Plus size={17}/> Dodaj</button></div>
        <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",gap:8,marginBottom:16}}><button className="icon-btn" aria-label="Poprzedni miesiąc" onClick={()=>moveMonth(-1)}>‹</button><strong>{new Intl.DateTimeFormat("pl-PL",{month:"long",year:"numeric"}).format(new Date(historyMonth+"-01T12:00:00"))}</strong><button className="icon-btn" aria-label="Następny miesiąc" onClick={()=>moveMonth(1)}>›</button></div>
        <div style={{display:"grid",gap:12,marginBottom:16}}>
          <label>Przeglądaj według<select value={historyBasis} onChange={e=>setHistoryBasis(e.target.value==="budget"?"budget":"actual")}><option value="actual">Daty operacji</option><option value="budget">Miesiąca budżetowego</option></select></label>
          <label>Szukaj<input type="search" value={search} onChange={e=>setSearch(e.target.value)} placeholder="Opis lub kategoria"/></label>
          <div className="segmented">{[["all","Wszystkie"],["expense","Wydatki"],["income","Przychody"]].map(([value,label])=><button key={value} className={filterKind===value?"selected":""} onClick={()=>{setFilterKind(value);setFilterCategory("")}}>{label}</button>)}</div>
          <label>Kategoria<select value={filterCategory} onChange={e=>setFilterCategory(e.target.value)}><option value="">Wszystkie kategorie</option>{categories.filter(c=>filterKind==="all"||c.kind===filterKind).map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
          <button className="text-button" onClick={()=>{setSearch("");setFilterKind("all");setFilterCategory("");setHistoryBasis("actual");setHistoryMonth(localDate().slice(0,7))}}>Wyczyść filtry i wróć do bieżącego miesiąca</button>
        </div>
        <div style={{display:"flex",flexWrap:"wrap",gap:16,marginBottom:16}}><span>Przychody: <strong>{money(filteredIncome)}</strong></span><span>Wydatki: <strong>{money(filteredExpense)}</strong></span><span>Bilans: <strong>{money(filteredIncome-filteredExpense)}</strong></span></div>
        <p className="muted">Liczba pasujących wpisów: {filtered.length}</p><TransactionList authors={authors} ownId={session.user.id} items={filtered} categories={categories} onDelete={deleteTransaction} onEdit={openEdit}/>
      </section>}
      {tab==="Biżuteria"&&<Jewelry key={householdId+"-"+session.user.id} hid={householdId} ownId={session.user.id} authors={authors} notify={setToast} addOpen={jewelryAddOpen} onCloseAdd={()=>setJewelryAddOpen(false)}/>}
      {tab==="Oszczędności"&&<SavingsAccounts key={householdId+session.user.id} hid={householdId} revision={billRevision} notify={setToast} authors={authors} ownId={session.user.id}/>}
      {tab==="Limity"&&<section className="panel">
        <h3>Limity budżetowe</h3>
        <label>Miesiąc<input type="month" required value={limitMonth} onChange={e=>{if(e.target.value){setLimitMonth(e.target.value);setLimitAmount("")}}}/></label>
        {limitsReady?<><LimitOverview rows={limitRows}/><form onSubmit={e=>void saveLimit(e)} style={{display:"grid",gap:12,maxWidth:440,marginTop:24}}>
          <h3>Ustaw limit</h3>
          <label>Zakres<select value={limitScope} onChange={e=>{setLimitScope(e.target.value);setLimitAmount("")}}><option value="default">Domyślny – każdy miesiąc</option><option value="month">Tylko wybrany miesiąc</option></select></label>
          <label>Kategoria<select value={limitCategory} onChange={e=>{setLimitCategory(e.target.value);setLimitAmount("")}}><option value="">Globalny limit wydatków</option>{categories.filter(c=>c.kind==="expense").map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
          <p className="muted">Obecne ustawienie: {selectedLimit?(selectedLimit.amount_grosz===0?"Bez limitu":money(selectedLimit.amount_grosz)):"Nie ustawiono"}. Kwota 0 wyłącza limit. Usunięcie wyjątku przywraca limit domyślny.</p>
          <label>Kwota (PLN)<input required inputMode="decimal" value={limitAmount} onChange={e=>setLimitAmount(e.target.value)} placeholder="np. 1500"/></label>
          <button className="primary" disabled={limitBusy}>Zapisz limit</button>
          {selectedLimit&&<button type="button" disabled={limitBusy} onClick={e=>void saveLimit(e,true)}>Usuń ustawienie</button>}
        </form></>:<p className="muted">Nie udało się załadować limitów.</p>}
      </section>}
      {tab==="Import"&&<BankImportPreview key={session.user.id+householdId} categories={categories} accounts={savingsData?.accounts??[]} hid={householdId} ownId={session.user.id} refresh={async()=>{await loadData(householdId);setBillRevision(v=>v+1)}}/>}
      {tab==="Statystyki"&&<Statistics transactions={transactions} categories={categories} savings={savingsData?.movements??null}/>}
      {tab==="Stałe opłaty"&&<BillsPanel key={householdId} hid={householdId} categories={categories} transactions={transactions} revision={billRevision} refresh={async()=>{await loadData(householdId);setBillRevision(v=>v+1)}}/>}
      {tab==="Ustawienia"&&<section className="panel">
        <h3>Ustawienia</h3><InvitePanel key={householdId} hid={householdId} onJoined={loadHousehold}/>
        <p className="muted">Zalogowano jako {session.user.email}. Zarządzaj kategoriami i swoim kontem.</p><div className="theme-picker"><label>Motyw aplikacji<select value={theme} onChange={e=>setTheme(e.target.value)}><option value="system">Systemowy</option><option value="light">Jasny</option><option value="dark">Ciemny</option></select></label></div>
        <div style={{marginTop:24}}>
          <h3>Kategorie</h3>
          <div className="segmented">
            <button type="button" disabled={catBusy} className={catKind==="expense"?"selected":""} onClick={()=>{setCatKind("expense");resetCategory();setCatDelete(null)}}>Wydatki</button>
            <button type="button" disabled={catBusy} className={catKind==="income"?"selected":""} onClick={()=>{setCatKind("income");resetCategory();setCatDelete(null)}}>Przychody</button>
          </div>
          {categories.filter(c=>c.kind===catKind).map(c=><div key={c.id} className="transaction">
            <div className="transaction-icon" style={{color:c.color}}>{categoryIcons[c.icon || "other"] || "•"}</div>
            <div className="transaction-info"><strong>{c.name}</strong></div>
            <button type="button" className="icon-btn" disabled={catBusy} aria-label={"Edytuj "+c.name} onClick={()=>{setCatDelete(null);setCatEdit(c.id);setCatName(c.name);setCatColor(/^#[0-9a-f]{6}$/i.test(c.color)?c.color:"#64748b");setCatIcon(c.icon || "other")}}>✎</button>
            <button type="button" className="delete-btn" disabled={catBusy} aria-label={"Usuń "+c.name} onClick={()=>{resetCategory();setCatDelete(c);setCatTarget("")}}>×</button>
          </div>)}
          {catDelete ? <form onSubmit={removeCategory} style={{display:"grid",gap:12,marginTop:20,maxWidth:440}}>
            <h3>Usuń kategorię: {catDelete.name}</h3>
            <p className="muted">Transakcje pozostaną w budżecie.</p>
            <label>Przenieś transakcje do<select value={catTarget} onChange={e=>setCatTarget(e.target.value)}><option value="">Bez kategorii</option>{categories.filter(c=>c.kind===catDelete.kind && c.id!==catDelete.id).map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
            <button className="primary" disabled={catBusy}>Potwierdź usunięcie</button><button type="button" disabled={catBusy} onClick={()=>setCatDelete(null)}>Anuluj</button>
          </form> : <form onSubmit={saveCategory} style={{display:"grid",gap:12,marginTop:20,maxWidth:440}}>
            <h3>{catEdit?"Edytuj kategorię":"Nowa kategoria"}</h3>
            <label>Nazwa<input required maxLength={60} value={catName} onChange={e=>setCatName(e.target.value)}/></label>
            <label>Kolor<input type="color" value={catColor} onChange={e=>setCatColor(e.target.value)}/></label>
            <label>Ikona<select value={catIcon} onChange={e=>setCatIcon(e.target.value)}>{!categoryIcons[catIcon]&&<option value={catIcon}>Dotychczasowa ikona</option>}{Object.entries(categoryIcons).map(([key,value])=><option key={key} value={key}>{value}</option>)}</select></label>
            <button className="primary" disabled={catBusy}>{catBusy?"Zapisywanie…":catEdit?"Zapisz zmiany":"Dodaj kategorię"}</button>
            {catEdit&&<button type="button" disabled={catBusy} onClick={resetCategory}>Anuluj</button>}
          </form>}
        </div>
        <div style={{marginTop:24,maxWidth:440}}>
          <h3>Zmiana hasła</h3>
          <form onSubmit={changePassword} style={{display:"grid",gap:12}}>
            <label>Nowe hasło<input type="password" required minLength={8} autoComplete="new-password" value={newPassword} onChange={e=>setNewPassword(e.target.value)}/></label>
            <label>Powtórz nowe hasło<input type="password" required minLength={8} autoComplete="new-password" value={confirmPassword} onChange={e=>setConfirmPassword(e.target.value)}/></label>
            <button className="primary" disabled={passwordBusy}>{passwordBusy?"Zapisywanie…":"Zmień hasło"}</button>
            {passwordMessage&&<p className="notice" role="status">{passwordMessage}</p>}
          </form>
        </div>
      </section>}
    </main>
    <nav className="budget-mobile-nav" aria-label="Nawigacja mobilna">
      <button className={tab==="Pulpit"?"active":""} onClick={()=>{setTab("Pulpit");setMobileMenu(false)}}><LayoutDashboard size={21}/><span>Pulpit</span></button>
      <button className={tab==="Transakcje"?"active":""} onClick={()=>{setTab("Transakcje");setMobileMenu(false)}}><Wallet size={21}/><span>Historia</span></button>
      <button className="quick-add" aria-label={tab==="Biżuteria"?"Dodaj wpis biżuterii":"Dodaj wpis do budżetu domowego"} onClick={()=>{setMobileMenu(false);openContextAdd()}}><Plus size={24}/><span>Dodaj</span></button>
      <button className={tab==="Statystyki"?"active":""} onClick={()=>{setTab("Statystyki");setMobileMenu(false)}}><ChartNoAxesCombined size={21}/><span>Statystyki</span></button>
      <button className={tab==="Biżuteria"?"active":""} aria-expanded={mobileMenu} onClick={()=>setMobileMenu(v=>!v)}><Menu size={21}/><span>Więcej</span></button>
    </nav>
    {toast&&<div className="budget-toast" role="status">{toast}<button aria-label="Zamknij powiadomienie" onClick={()=>setToast("")}>×</button></div>}
    {showAdd&&tab!=="Biżuteria"&&<div className="modal-backdrop" onMouseDown={e=>{if(e.target===e.currentTarget)setShowAdd(false)}}><form className="modal" role="dialog" aria-modal="true" aria-label={editingId?"Edytuj wpis":"Dodaj wpis"} onSubmit={addTransaction}><div className="modal-head"><h2>{editingId?"Edytuj wpis":"Dodaj wpis"}</h2><button type="button" className="icon-btn" onClick={()=>setShowAdd(false)}><X/></button></div><div className="segmented"><button type="button" className={kind==="expense"?"selected":""} onClick={()=>{setKind("expense");setCategoryId("")}}>Wydatek</button><button type="button" className={kind==="income"?"selected":""} onClick={()=>{setKind("income");setCategoryId("")}}>Przychód</button></div><label>Kwota (PLN)<input autoFocus inputMode="decimal" required value={amount} onChange={e=>setAmount(e.target.value)} placeholder="np. 125,50"/></label><label>Kategoria<select value={categoryId} onChange={e=>setCategoryId(e.target.value)}><option value="">Bez kategorii</option>{categories.filter(c=>c.kind===kind).map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label><label>Opis<input value={description} onChange={e=>setDescription(e.target.value)} placeholder="np. Zakupy spożywcze"/></label><label>Data<input type="date" required value={date} onChange={e=>setDate(e.target.value)}/></label><label>Miesiąc budżetowy<input type="month" required value={budgetMonth} onChange={e=>{setManualBudgetMonth(true);setBudgetMonth(e.target.value)}}/></label><small>{manualBudgetMonth?"Zachowano wybrany miesiąc budżetowy.":"Miesiąc dobrany automatycznie na podstawie daty i kategorii."}</small>{manualBudgetMonth&&<button type="button" onClick={()=>{setBudgetMonth(suggestedBudgetMonth(date,kind,categoryId));setManualBudgetMonth(false)}}>Dobierz miesiąc automatycznie</button>}<button className="primary full" disabled={busy}>{busy?"Zapisywanie…":"Zapisz wpis"}</button></form></div>}
  </div>;
}

type ImportHistoryRow = {id:string; bank_import_id:string|null; kind:string; amount_grosz:number; date:string};
async function readImportHistory(hid:string):Promise<ImportHistoryRow[]> {
  const db=supabase;
  if(!db)throw new Error('Brak połączenia z bazą.');
  const all:ImportHistoryRow[]=[];
  for(const table of ['transactions','savings_movements'] as const){
    const date=table==='transactions'?'transaction_date':'movement_date';
    for(let offset=0;;offset+=500){
      const {data,error}=await db.from(table).select(`id,bank_import_id,kind,amount_grosz,date:${date}`).eq('household_id',hid).order('id').range(offset,offset+499);
      if(error)throw new Error('Nie udało się sprawdzić historii. Import został wstrzymany.');
      const page=(data??[]) as unknown as ImportHistoryRow[];
      all.push(...page);
      if(page.length<500)break;
    }
  }
  return all;
}
function classifyImport(rows:BankOperation[],history:ImportHistoryRow[]){
  const ids=new Set(history.map(r=>r.bank_import_id).filter(Boolean));
  const key=(date:string,amount:number,out:boolean)=>`${date}|${amount}|${out}`;
  const manual=new Set(history.filter(r=>!r.bank_import_id).map(r=>key(r.date,Number(r.amount_grosz),r.kind==='expense'||r.kind==='deposit')));
  return rows.map(r=>(r.bankImportId && ids.has(r.bankImportId))?'saved' as const:(manual.has(key(r.orderDate,Math.abs(r.amountGrosz),r.amountGrosz<0))||(r.executionDate!==null&&manual.has(key(r.executionDate,Math.abs(r.amountGrosz),r.amountGrosz<0))))?'possible' as const:'new' as const);
}
type BankRule = {id:string; merchant_key:string; kind:"income"|"expense"; category_id:string};
const normalizeMerchant=(name:string)=>name.normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase().replace(/ł/g,'l').replace(/[^a-z0-9]+/g,' ').trim();
const merchantLocation=(r:BankOperation)=>r.description.match(/Lokalizacja\s*:\s*Adres\s*:\s*(.*?)(?:\s+Miasto\s*:|$)/iu)?.[1]??'';
function matchRule(r:BankOperation,rules:BankRule[],categories:Category[]){
 const location=' '+normalizeMerchant(merchantLocation(r))+' ';
 const brand=merchantKey(r);
 return rules.filter(x=>x.kind===r.kind&&categories.some(c=>c.id===x.category_id&&c.kind===r.kind)&& (x.merchant_key===brand || (!!normalizeMerchant(x.merchant_key)&&location.includes(' '+normalizeMerchant(x.merchant_key)+' ')))).sort((a,b)=>Number(b.merchant_key===brand)-Number(a.merchant_key===brand)||b.merchant_key.length-a.merchant_key.length||a.merchant_key.localeCompare(b.merchant_key))[0];
}
function BankRulesPanel({hid,categories,revision,disabled}:{hid:string;categories:Category[];revision:number;disabled:boolean}){
 const [rules,setRules]=useState<BankRule[]>([]),[error,setError]=useState(''),[busy,setBusy]=useState(false),[editing,setEditing]=useState(''),[name,setName]=useState(''),[kind,setKind]=useState<'income'|'expense'>('expense'),[category,setCategory]=useState('');
 const lock=useRef(false);
 async function reload(){const db=supabase;if(!db)return;const res=await db.from('bank_category_rules').select('id,merchant_key,kind,category_id').eq('household_id',hid).order('merchant_key');if(res.error){setError('Nie udało się pobrać reguł.');return;}setRules(res.data as BankRule[]);}
 useEffect(()=>{void reload();},[hid,revision]);
 function reset(){setEditing('');setName('');setKind('expense');setCategory('');}
 async function save(){const db=supabase;if(!db||lock.current||disabled)return;const key=name.trim().replace(/\s+/g,' ');if(key.length>200||!normalizeMerchant(key)||!categories.some(c=>c.id===category&&c.kind===kind)){setError('Podaj nazwę sprzedawcy i właściwą kategorię.');return;}if(rules.some(r=>r.id!==editing&&r.kind===kind&&normalizeMerchant(r.merchant_key)===normalizeMerchant(key))){setError('Taka reguła już istnieje. Edytuj ją na liście.');return;}lock.current=true;setBusy(true);setError('');try{const values={merchant_key:key,kind,category_id:category};const res=editing?await db.from('bank_category_rules').update(values).eq('household_id',hid).eq('id',editing).select('id').single():await db.from('bank_category_rules').insert({...values,household_id:hid});if(res.error)throw res.error;reset();await reload();}catch{setError('Nie udało się zapisać reguły. Odśwież listę i spróbuj ponownie.');}finally{lock.current=false;setBusy(false);}}
 async function remove(r:BankRule){const db=supabase;if(!db||lock.current||disabled||!confirm('Usunąć regułę '+r.merchant_key+'?'))return;lock.current=true;setBusy(true);setError('');try{const res=await db.from('bank_category_rules').delete().eq('household_id',hid).eq('id',r.id);if(res.error)throw res.error;if(editing===r.id)reset();await reload();}catch{setError('Nie udało się usunąć reguły.');}finally{lock.current=false;setBusy(false);}}
 return <details style={{marginBottom:16}}><summary>Reguły kategorii ({rules.length})</summary><fieldset disabled={busy||disabled} style={{border:0,padding:0,display:'grid',gap:8,minWidth:0}}><p className="muted">Wpisz fragment nazwy sprzedawcy widoczny w lokalizacji płatności, bez danych osobowych. Zmiany obowiązują przy kolejnym wczytaniu XML.</p><button type="button" onClick={()=>void reload()}>Odśwież reguły</button>{error&&<p role="alert">{error}</p>}{rules.map(r=><div key={r.id} style={{borderBottom:'1px solid var(--bu-border)',padding:'8px 0'}}><strong>{r.merchant_key}</strong><p>{categories.find(c=>c.id===r.category_id)?.name??'Brak kategorii'} · {r.kind==='expense'?'Wydatek':'Przychód'}</p><button type="button" onClick={()=>{setEditing(r.id);setName(r.merchant_key);setKind(r.kind);setCategory(r.category_id);}}>Edytuj</button> <button type="button" onClick={()=>void remove(r)}>Usuń</button></div>)}<strong>{editing?'Edytuj regułę':'Dodaj własną regułę'}</strong><label>Nazwa sprzedawcy<input maxLength={200} value={name} onChange={e=>setName(e.target.value)}/></label><label>Rodzaj<select value={kind} onChange={e=>{setKind(e.target.value as 'income'|'expense');setCategory('');}}><option value="expense">Wydatek</option><option value="income">Przychód</option></select></label><label>Kategoria<select value={category} onChange={e=>setCategory(e.target.value)}><option value="">Wybierz kategorię</option>{categories.filter(c=>c.kind===kind).map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label><button type="button" onClick={()=>void save()}>Zapisz regułę</button>{editing&&<button type="button" onClick={reset}>Anuluj edycję</button>}</fieldset></details>;
}
// Recognised brands are persisted; custom names are entered explicitly.
function merchantKey(r:BankOperation):string {
  const name=r.description.match(/Lokalizacja\s*:\s*Adres\s*:\s*(.*?)(?:\s+Miasto\s*:|$)/iu)?.[1]??'';
  const normalized=name.normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase().replace(/ł/g,'l');
  const brands:[RegExp,string][]=[[/\bbiedronka\b/,'Biedronka'],[/\blidl\b/,'Lidl'],[/\brossmann\b/,'Rossmann'],[/\borlen\b/,'Orlen'],[/\bdelikatesy centrum\b/,'Delikatesy Centrum'],[/\bnetto\b/,'Netto'],[/\baldi\b/,'Aldi'],[/\bkaufland\b/,'Kaufland'],[/\bzabka\b/,'Żabka'],[/\bleroy merlin\b/,'Leroy Merlin'],[/\bapple\.com\/bill\b/,'Apple.com/bill'],[/\bcocolita\b/,'Cocolita'],[/\bauchan\b/,'Auchan'],[/\bcarrefour\b/,'Carrefour'],[/\bhebe\b/,'Hebe'],[/\bdecathlon\b/,'Decathlon']];
  return brands.find(([pattern])=>pattern.test(normalized))?.[1]??'';
}
type ImportDraft = BankOperation & { merchantKey:string; remember:boolean; suggested:boolean; rowId:number; selected:boolean; duplicateStatus:"new"|"saved"|"possible"; categoryId:string; accountId:string; editedDescription:string; manualMonth:boolean };
function BankImportPreview({categories,accounts,hid,ownId,refresh}:{categories:Category[];accounts:SavingsAccount[];hid:string;ownId:string;refresh:()=>Promise<void>}) {
  const [rows,setRows]=useState<ImportDraft[]>([]);
  const [ruleRevision,setRuleRevision]=useState(0);
  const [saving,setSaving]=useState(false);
  const lock=useRef(false);
  const [report,setReport]=useState<{saved:number;duplicates:number;errors:string[];ruleWarnings:string[]}|null>(null);
  async function saveSelected(){
    const db=supabase;
    if(!db||lock.current)return;
    const chosen=rows.filter(r=>r.selected&&!r.pending&&r.duplicateStatus!=='saved');
    if(!chosen.length)return;
    const invalid=chosen.filter(r=>validation(r).length>0);
    if(invalid.length){setFilter('invalid');setQuery('');setError(`Nie można zapisać: ${invalid.length} zaznaczonych operacji wymaga poprawy. Wyświetlono operacje z błędami.`);return;}
    if(!confirm(`Zapisać ${chosen.length} operacji w rzeczywistym budżecie? Możliwe duplikaty zaznaczone ręcznie również zostaną zapisane.`))return;
    lock.current=true;setSaving(true);setError('');setReport(null);
    const result={saved:0,duplicates:0,errors:[] as string[],ruleWarnings:[] as string[]};
    const completed=new Set<number>();
    try{
      for(const r of chosen){
        try{
          const common={household_id:hid,created_by:ownId,bank_import_id:r.bankImportId,kind:r.kind,amount_grosz:Math.abs(r.amountGrosz),description:r.editedDescription.trim()||null};
          const response=r.kind==='expense'||r.kind==='income'
            ?await db.from('transactions').insert({...common,category_id:r.categoryId||null,transaction_date:r.orderDate,budget_month:r.budgetMonth+'-01'})
            :await db.from('savings_movements').insert({...common,savings_account_id:r.accountId,movement_date:r.executionDate});
          if(response.error){if(response.error.code==='23505'&&(response.error.message.includes('bank_import_id')||response.error.message.includes('Operacja została już zaimportowana'))){result.duplicates++;completed.add(r.rowId);}else result.errors.push(`Operacja ${r.rowId+1} (${r.orderDate}): ${polishError(response.error.message)}`);}
          else{result.saved++;completed.add(r.rowId);
            if(r.remember&&r.merchantKey&&r.categoryId&&(r.kind==='expense'||r.kind==='income')){
              try{const rule=await db.from('bank_category_rules').upsert({household_id:hid,merchant_key:r.merchantKey,kind:r.kind,category_id:r.categoryId},{onConflict:'household_id,merchant_key,kind'});if(rule.error)throw rule.error;}
              catch{result.ruleWarnings.push(`Operacja ${r.rowId+1}: zapisana, ale nie potwierdzono zapisu reguły.`);}
            }
          }
        }catch{result.errors.push(`Operacja ${r.rowId+1}: nie potwierdzono zapisu. Ponów import, aby sprawdzić wynik.`);}
      }
      setRows(old=>old.map(r=>completed.has(r.rowId)?{...r,selected:false,duplicateStatus:"saved"}:r));
      try{await refresh();}catch{setError('Zapis zakończony. Odśwież aplikację, aby zobaczyć aktualne dane.');}
    }finally{setReport(result);setRuleRevision(v=>v+1);lock.current=false;setSaving(false);}
  }
  function validation(r:ImportDraft):string[]{
    if(r.pending||r.duplicateStatus==='saved')return [];
    const issues:string[]=[];
    if(!r.bankImportId)issues.push('Brak identyfikatora bankowego.');
    const savings=r.kind==='deposit'||r.kind==='withdrawal';
    const date=savings?r.executionDate:r.orderDate;
    if(!date||!validDate(date))issues.push('Brak prawidłowej daty zapisu.');
    else if(date>localDate())issues.push('Data zapisu jest w przyszłości.');
    if(r.kind==='deposit'||r.kind==='withdrawal'){
      const account=accounts.find(a=>a.id===r.accountId&&a.is_active);
      if(!account)issues.push('Wybierz aktywne konto oszczędnościowe.');
      else if(date&&date<account.opening_date)issues.push(`Operacja sprzed otwarcia konta (${account.opening_date}).`);
    }else{
      if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(r.budgetMonth))issues.push('Nieprawidłowy miesiąc budżetowy.');
      if(r.categoryId&&!categories.some(c=>c.id===r.categoryId&&c.kind===r.kind))issues.push('Kategoria nie istnieje lub nie pasuje do typu operacji.');
    }
    return issues;
  }
  const activeAccounts=accounts.filter(a=>a.is_active);
  const salaryCategory=(id:string)=>/^(wynagrodzenie|wynagrodzenia|pensja|wypłata)$/iu.test(categories.find(c=>c.id===id)?.name.trim()??'');
  function update(id:number, patch:Partial<ImportDraft>){setError('');setRows(old=>old.map(r=>r.rowId===id&&!r.pending&&r.duplicateStatus!=='saved'?{...r,...patch}:r));}
  function changeKind(r:ImportDraft,kind:BankOperation['kind']){
    const salary=kind==='income'&&r.salary;
    update(r.rowId,{kind,categoryId:'',remember:false,suggested:false,accountId:activeAccounts.find(a=>a.name===r.savingsHint)?.id??'',budgetMonth:r.manualMonth?r.budgetMonth:suggestBudgetMonth(r.orderDate,salary)});
  }
  function changeCategory(r:ImportDraft,categoryId:string){update(r.rowId,{categoryId,remember:false,suggested:false,budgetMonth:r.manualMonth?r.budgetMonth:suggestBudgetMonth(r.orderDate,r.kind==='income'&&(categoryId?salaryCategory(categoryId):r.salary))});}

  const [filename,setFilename]=useState("");
  const [error,setError]=useState("");
  const [loading,setLoading]=useState(false);
  const [filter,setFilter]=useState("all");
  const [query,setQuery]=useState("");
  const [loaded,setLoaded]=useState(false);
  const input=useRef<HTMLInputElement>(null);
  const labels={expense:"Wydatek",income:"Przychód",deposit:"Wpłata na oszczędności",withdrawal:"Wypłata z oszczędności"};
  const settled=rows.filter(r=>!r.pending);
  const count=(kind:BankOperation['kind'])=>settled.filter(r=>r.kind===kind).length;
  const total=(kind:BankOperation['kind'])=>settled.filter(r=>r.kind===kind).reduce((s,r)=>s+Math.abs(r.amountGrosz),0);
  const visible=rows.filter(r=>(filter==='all'||(filter==='invalid'?validation(r).length>0:filter==='pending'?r.pending:!r.pending&&(['new','saved','possible'].includes(filter)?r.duplicateStatus===filter:(filter==='savings'?r.kind==='deposit'||r.kind==='withdrawal':r.kind===filter))))&&`${r.description} ${r.editedDescription} ${r.type} ${r.orderDate}`.toLocaleLowerCase('pl').includes(query.trim().toLocaleLowerCase('pl')));
  function clear(){setReport(null);setRows([]);setFilename("");setError("");setLoaded(false);setFilter('all');setQuery('');if(input.current)input.current.value='';}
  async function load(file:File){clear();setLoading(true);try{const result=await readBankFile(file);const history=await readImportHistory(hid);const statuses=classifyImport(result,history);const db=supabase;if(!db)throw new Error('Brak połączenia z bazą.');const rules=await db.from('bank_category_rules').select('id,merchant_key,kind,category_id').eq('household_id',hid);if(rules.error)throw new Error('Nie udało się pobrać reguł kategorii.');setRows(result.map((r,rowId)=>{const rule=matchRule(r,(rules.data??[]) as BankRule[],categories);const key=rule?.merchant_key??merchantKey(r);return {...r,rowId,merchantKey:key,remember:false,suggested:!!rule,duplicateStatus:statuses[rowId],selected:!r.pending&&statuses[rowId]==='new',categoryId:rule?.category_id??(r.salary?categories.find(c=>c.kind==='income'&&salaryCategory(c.id))?.id??'':''),accountId:activeAccounts.find(a=>a.name===r.savingsHint)?.id??'',editedDescription:r.savingsHint??r.description.match(/Tytuł\s*:\s*(.*?)(?:\s+Referencje własne|$)/iu)?.[1]?.trim()??r.description.match(/Lokalizacja\s*:\s*Adres\s*:\s*(.*?)(?:\s+Miasto\s*:|$)/iu)?.[1]?.trim()??r.type,manualMonth:false};}));setFilename(file.name);setLoaded(true);}catch(e){setError(e instanceof Error?e.message:'Nie udało się odczytać pliku.');}finally{setLoading(false);}}
  return <section className="panel" style={{minWidth:0}}>
    <h3>Import operacji bankowych</h3>
    <BankRulesPanel hid={hid} categories={categories} revision={ruleRevision} disabled={saving||loading}/>
    <p className="muted">Plik XML jest odczytywany lokalnie. Zapis następuje dopiero po potwierdzeniu importu.</p>
    <label>Wybierz plik XML<input ref={input} type="file" accept=".xml,application/xml,text/xml" disabled={loading||saving} onChange={e=>{const f=e.target.files?.[0];if(f)void load(f);}}/></label>
    {loading&&<p role="status">Odczytywanie pliku…</p>}
    {error&&<p className="notice" role="alert">{error}</p>}
    {loaded&&<><fieldset disabled={saving} style={{border:0,padding:0,minWidth:0}}><p style={{overflowWrap:'anywhere'}}><strong>{filename}</strong></p><button type="button" onClick={clear}>Wyczyść podgląd</button>
      <div className="summary-grid" style={{marginTop:16,marginBottom:16}}>
        <article className="summary-card"><span>Wszystkie operacje</span><strong>{rows.length}</strong></article>
        <article className="summary-card"><span>Rozliczone</span><strong>{settled.length}</strong></article>
        <article className="summary-card"><span>Nierozliczone</span><strong>{rows.length-settled.length}</strong></article>
        {(['expense','income','deposit','withdrawal'] as const).map(k=><article className="summary-card" key={k}><span>{labels[k]} ({count(k)})</span><strong>{money(total(k))}</strong></article>)}
      </div>
      <p className="muted">Typy są sugestiami. Sumy obejmują wszystkie rozliczone operacje, także odznaczone. Już zaimportowane są zablokowane. Możliwe duplikaty wpisów ręcznych wymagają świadomego zaznaczenia. Statusy odzwierciedlają historię z chwili wczytania pliku.</p>
      <div style={{display:'grid',gap:12,marginBottom:16}}><label>Rodzaj operacji<select value={filter} onChange={e=>setFilter(e.target.value)}><option value="all">Wszystkie</option><option value="expense">Wydatki rozliczone</option><option value="income">Przychody rozliczone</option><option value="savings">Oszczędności rozliczone</option><option value="new">Nowe</option><option value="saved">Już zaimportowane</option><option value="possible">Możliwe duplikaty</option><option value="invalid">Wymagają poprawy ({rows.filter(r=>validation(r).length>0).length})</option><option value="pending">Nierozliczone</option></select></label><label>Szukaj<input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Opis, typ lub data"/></label></div>
      <div style={{display:'flex',flexWrap:'wrap',gap:8}}><button type="button" onClick={()=>setRows(old=>old.map(r=>({...r,selected:!r.pending&&r.duplicateStatus==='new'})))}>Zaznacz wszystkie nowe</button><button type="button" onClick={()=>setRows(old=>old.map(r=>({...r,selected:false})))}>Odznacz wszystkie</button><button type="button" onClick={()=>{const ids=new Set(visible.map(r=>r.rowId));setRows(old=>old.map(r=>ids.has(r.rowId)&&!r.pending&&r.duplicateStatus==='new'?{...r,selected:true}:r));}}>Zaznacz widoczne nowe</button></div>
      <button type="button" onClick={()=>setRows(old=>old.map(r=>validation(r).length?{...r,selected:false}:r))}>Odznacz operacje z błędami</button>
      <p role="status">Zaznaczone z błędami: {rows.filter(r=>r.selected&&validation(r).length>0).length}</p><p role="status">Nowe: {settled.filter(r=>r.duplicateStatus==='new').length} · Już zaimportowane: {settled.filter(r=>r.duplicateStatus==='saved').length} · Możliwe duplikaty: {settled.filter(r=>r.duplicateStatus==='possible').length}</p><p role="status">Widoczne: {visible.length} z {rows.length} · Wybrane: {rows.filter(r=>r.selected&&!r.pending&&r.duplicateStatus!=='saved').length}</p>
      {visible.map(r=><article key={r.rowId} style={{borderTop:'1px solid var(--bu-border)',padding:'12px 0',display:'grid',gap:6,minWidth:0}}>
        <div style={{display:'flex',flexWrap:'wrap',justifyContent:'space-between',gap:8}}><strong>{r.type}</strong><strong className={r.amountGrosz<0?'negative':'positive'}>{money(r.amountGrosz)}</strong></div>
        <small>{r.orderDate} · Realizacja: {r.executionDate??'oczekuje'}</small>
        <strong>{r.pending?'Nierozliczona — pomijana':labels[r.kind]}{r.savingsHint?' · '+r.savingsHint:''}</strong>
        {!r.pending&&(r.kind==='deposit'||r.kind==='withdrawal')&&<small>Data zapisu oszczędności: {r.executionDate}</small>}
        {!r.pending&&(r.kind==='expense'||r.kind==='income')&&<small>Budżet: {r.budgetMonth}{r.salary?' · Wynagrodzenie':''}</small>}
        {validation(r).length>0&&<div role="status" style={{border:'1px solid #dc2626',borderRadius:8,padding:8}}><strong className="negative">Operacja {r.rowId+1}: {r.editedDescription} — wymaga poprawy</strong>{validation(r).map(issue=><p key={issue}>{issue}</p>)}</div>}
        <label style={{display:'flex',alignItems:'center',gap:8}}><input style={{width:'auto'}} type="checkbox" checked={r.selected&&!r.pending&&r.duplicateStatus!=='saved'} disabled={r.pending||r.duplicateStatus==='saved'} onChange={e=>update(r.rowId,{selected:e.target.checked})}/> Uwzględnij w imporcie</label>
        {!r.pending&&<strong>{r.duplicateStatus==='saved'?'Już zaimportowana':r.duplicateStatus==='possible'?'Możliwy duplikat — sprawdź historię':'Nowa operacja'}</strong>}
        {!r.pending&&r.duplicateStatus!=='saved'&&<details><summary>Edytuj klasyfikację</summary><div style={{display:'grid',gap:10,marginTop:10}}>
          <label>Typ<select value={r.kind} onChange={e=>changeKind(r,e.target.value as BankOperation['kind'])}>{(r.amountGrosz<0?(['expense','deposit'] as const):(['income','withdrawal'] as const)).map(k=><option key={k} value={k}>{labels[k]}</option>)}</select></label>
          {r.kind==='expense'||r.kind==='income'?<><label>Kategoria<select value={r.categoryId} onChange={e=>changeCategory(r,e.target.value)}><option value="">Bez kategorii</option>{categories.filter(c=>c.kind===r.kind).map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label>{r.suggested&&<small>Podpowiedź z zapamiętanej reguły: {r.merchantKey}</small>}{r.merchantKey&&<label style={{display:'flex',alignItems:'center',gap:8}}><input type="checkbox" style={{width:'auto'}} disabled={!r.categoryId} checked={r.remember} onChange={e=>update(r.rowId,{remember:e.target.checked})}/> Zapamiętaj kategorię na przyszłość ({r.merchantKey})</label>}<label>Miesiąc budżetowy<input type="month" value={r.budgetMonth} onChange={e=>{if(e.target.value)update(r.rowId,{budgetMonth:e.target.value,manualMonth:true});}}/></label><button type="button" onClick={()=>update(r.rowId,{manualMonth:false,budgetMonth:suggestBudgetMonth(r.orderDate,r.kind==='income'&&(r.categoryId?salaryCategory(r.categoryId):r.salary))})}>Dobierz miesiąc automatycznie</button></>:<><label>Konto oszczędnościowe<select value={r.accountId} onChange={e=>update(r.rowId,{accountId:e.target.value})}><option value="">Wybierz konto</option>{activeAccounts.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}</select></label>{!activeAccounts.some(a=>a.id===r.accountId)?<small>Wybierz aktywne konto przed zapisem.</small>:r.executionDate&&r.executionDate<(activeAccounts.find(a=>a.id===r.accountId)?.opening_date??'')?<small>Uwaga: operacja sprzed daty otwarcia konta. Wymaga uzgodnienia salda początkowego.</small>:null}</>}
          <label>Opis do budżetu<input value={r.editedDescription} onChange={e=>update(r.rowId,{editedDescription:e.target.value})}/></label>
        </div></details>}
        <details><summary>Opis bankowy</summary><p style={{overflowWrap:'anywhere',whiteSpace:'pre-wrap'}}>{r.description}</p></details>
      </article>)}
      {!visible.length&&<p className="muted">Brak operacji do wyświetlenia.</p>}
      <button className="primary" type="button" disabled={saving||!rows.some(r=>r.selected&&!r.pending&&r.duplicateStatus!=='saved')} onClick={()=>void saveSelected()}>{saving?'Zapisywanie…':`Importuj zaznaczone operacje (${rows.filter(r=>r.selected&&!r.pending&&r.duplicateStatus!=='saved').length})`}</button>
      </fieldset>
      {report&&<div role="status" className="notice"><strong>Raport importu</strong><p>Zapisane: {report.saved} · Duplikaty: {report.duplicates} · Błędy: {report.errors.length}</p>{report.errors.map((e,i)=><p key={i}>{e}</p>)}{report.ruleWarnings.map((e,i)=><p key={`rule-${i}`}>{e}</p>)}</div>}
    </>}
  </section>;
}

function TransactionList({items,categories,onDelete,onEdit,authors,ownId}:{authors:Record<string,string>;ownId:string;items:Tx[];categories:Category[];onDelete:(id:string)=>void;onEdit:(t:Tx)=>void}) {
  if (!items.length) return <div className="empty">Brak transakcji do wyświetlenia.</div>;
  return <div className="transactions">{items.map(t=>{const c=categories.find(x=>x.id===t.category_id);return <div className="transaction" key={t.id}><div className="transaction-icon" style={{color:c?.color}}>{categoryIcons[c?.icon || ""] || (t.kind==="income"?"↙":"↗")}</div><div className="transaction-info"><strong>{t.description||c?.name||"Transakcja"}</strong><small>{c?.name||"Bez kategorii"} · {new Date(t.transaction_date+"T12:00:00").toLocaleDateString("pl-PL")}</small><small>Budżet: {new Intl.DateTimeFormat("pl-PL",{month:"long",year:"numeric"}).format(new Date(budgetMonthOf(t)+"-01T12:00:00"))}</small><small style={{overflowWrap:"anywhere"}}>Dodał(a): {t.created_by===ownId?"Ty":authors[t.created_by]||"Nieznany użytkownik"}</small></div><strong className={t.kind==="income"?"positive":"negative"}>{t.kind==="income"?"+":"−"}{money(t.amount_grosz)}</strong><button className="icon-btn" title="Edytuj wpis" aria-label="Edytuj wpis" onClick={()=>onEdit(t)}>✎</button><button className="delete-btn" title="Usuń wpis" onClick={()=>onDelete(t.id)}>×</button></div>})}</div>;
}

function limitRowsFor(month:string,limits:BudgetLimit[],categories:Category[],transactions:Tx[]) {
  const tx=transactions.filter(t=>t.kind==="expense"&&(t.budget_month || t.transaction_date).startsWith(month));
  return [{id:null as string|null,name:"Budżet miesięczny"},...categories.filter(c=>c.kind==="expense").map(c=>({id:c.id,name:c.name}))].map(c=>({...c,limit:limits.find(l=>l.category_id===c.id&&l.period===month)??limits.find(l=>l.category_id===c.id&&l.period==="default"),spent:tx.filter(t=>c.id===null||t.category_id===c.id).reduce((a,t)=>a+t.amount_grosz,0)}));
}
function LimitOverview({rows}:{rows:ReturnType<typeof limitRowsFor>}) {
  const active=rows.filter(r=>r.id===null || (r.limit && r.limit.amount_grosz>0));
  return <div style={{display:"grid",gap:16,marginTop:16}}>{active.map(r=>{
    const cap=r.limit?.amount_grosz??0;
    const pct=cap>0?r.spent/cap*100:0;
    const color=pct>100?"#dc4444":pct>=80?"#e5a323":"#269b62";
    return <div key={r.id??"global"}><strong>{r.name}</strong><p>{money(r.spent)} {cap>0?" / "+money(cap):" · Bez limitu"}</p>{cap>0&&<><div role="progressbar" aria-label={r.name} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100,Math.round(pct))} style={{height:10,background:"#94a3b844",borderRadius:8,overflow:"hidden"}}><div style={{height:"100%",width:Math.min(100,pct)+"%",background:color}}/></div><small>{pct.toFixed(1)}% · {r.spent>cap?"Przekroczono o "+money(r.spent-cap):"Pozostało "+money(cap-r.spent)} · {r.limit?.period==="default"?"Domyślny":"Miesięczny"}</small></>}</div>;
  })}</div>;
}

function BillsPanel({hid,categories,transactions,revision,refresh,summary=false,onOpen,initialMonth}:{hid:string;categories:Category[];transactions:Tx[];revision:number;refresh:()=>Promise<void>;summary?:boolean;onOpen?:()=>void;initialMonth?:string}) {
 const [bills,setBills]=useState<Bill[]>([]), [payments,setPayments]=useState<Payment[]>([]);
 const [month,setMonth]=useState(initialMonth??localDate().slice(0,7)), [ready,setReady]=useState(false), [error,setError]=useState(''), [busy,setBusy]=useState(false);
 const [name,setName]=useState(''), [amount,setAmount]=useState(''), [category,setCategory]=useState(''), [start,setStart]=useState(localDate()), [interval,setInterval]=useState(1);
 const billLock=useRef(false);
 const [pay,setPay]=useState<Bill|null>(null), [actual,setActual]=useState(''), [paidDate,setPaidDate]=useState(localDate());
 useEffect(()=>{let active=true; async function load(){if(!supabase)return; setReady(false); const [b,p]=await Promise.all([supabase.from('recurring_bills').select('*').eq('household_id',hid),supabase.from('bill_payments').select('bill_id,period,transaction_id').eq('period',month+'-01')]); if(!active)return; if(b.error||p.error){setError(polishError(b.error?.message||p.error?.message||'Błąd'));return;}setBills(b.data as Bill[]);setPayments(p.data as Payment[]);setReady(true);} void load();return()=>{active=false};},[hid,month,revision]);
 const rows=bills.map(b=>({b,due:billDue(b,month),payment:payments.find(p=>p.bill_id===b.id)})).filter(r=>r.due||r.payment).sort((a,b)=>(a.due||'').localeCompare(b.due||''));
 const paid=rows.filter(r=>r.payment), pending=rows.filter(r=>!r.payment), remaining=pending.reduce((n,r)=>n+r.b.amount_grosz,0), paidTotal=paid.reduce((n,r)=>n+(transactions.find(t=>t.id===r.payment?.transaction_id)?.amount_grosz??0),0);
 async function run(action:()=>PromiseLike<{error:{message:string}|null}>,done?:()=>void){if(billLock.current)return;billLock.current=true;setBusy(true);setError('');try{const r=await action();if(r.error)throw new Error(r.error.message);done?.();await refresh();}catch(e){setError(e instanceof Error?polishError(e.message):'Błąd zapisu');}finally{billLock.current=false;setBusy(false);}}
 function cents(v:string){return Math.round(Number(v.replace(',','.'))*100);}
 function save(e:FormEvent){e.preventDefault();if(!supabase)return;const db=supabase;const n=cents(amount);if(!name.trim()||!Number.isSafeInteger(n)||n<=0){setError('Podaj nazwę i poprawną kwotę');return;}void run(()=>db.from('recurring_bills').insert({household_id:hid,name:name.trim(),amount_grosz:n,category_id:category||null,start_date:start,interval_months:interval}),()=>{setName('');setAmount('');});}
 function confirmPay(e:FormEvent){e.preventDefault();if(!supabase||!pay)return;const db=supabase,n=cents(actual);if(!Number.isSafeInteger(n)||n<=0){setError('Podaj poprawną kwotę');return;}void run(()=>db.rpc('pay_recurring_bill',{p_bill:pay.id,p_period:month+'-01',p_amount:n,p_date:paidDate}),()=>setPay(null));}
 return <section className="panel" style={{marginBottom:16}}><div className="panel-heading"><h3>Stałe opłaty</h3>{summary&&<button className="primary" onClick={onOpen}>Zobacz opłaty</button>}</div>
 {!summary&&<label>Miesiąc<input type="month" required value={month} disabled={busy} onChange={e=>{if(e.target.value){setMonth(e.target.value);setPay(null);}}}/></label>}
 {error&&<p className="notice">{error}</p>}{!ready?<p>Ładowanie opłat lub brak dostępu.</p>:<><div className="stats-row"><div><span>Plan</span><strong>{money(rows.reduce((n,r)=>n+r.b.amount_grosz,0))}</strong></div><div><span>Opłacono ({paid.length}/{rows.length})</span><strong>{money(paidTotal)}</strong></div><div><span>Pozostało</span><strong>{money(remaining)}</strong></div></div>
 {(summary?pending.slice(0,5):rows).map(r=><div className="transaction" key={r.b.id}><div className="transaction-info"><strong>{r.b.name}</strong><small>{r.due||month} · {r.payment?'Opłacono':r.due&&r.due<localDate()?'Po terminie':'Do zapłaty'}</small></div><strong>{money(r.payment?(transactions.find(t=>t.id===r.payment?.transaction_id)?.amount_grosz??r.b.amount_grosz):r.b.amount_grosz)}</strong>{!summary&&(r.payment?<button disabled={busy} onClick={()=>{const db=supabase;if(db&&confirm('Cofnąć płatność i usunąć powiązaną transakcję?'))void run(()=>db.rpc('undo_recurring_bill',{p_bill:r.b.id,p_period:month+'-01'}));}}>Cofnij</button>:<button className="primary" disabled={busy} onClick={()=>{setPay(r.b);setActual((r.b.amount_grosz/100).toFixed(2));setPaidDate(localDate());}}>Opłać</button>)}</div>)}
 {!summary&&<>{pay&&<form onSubmit={confirmPay} style={{display:'grid',gap:12,marginTop:16,maxWidth:440}}><h3>Potwierdź: {pay.name}</h3><label>Faktyczna kwota<input required value={actual} onChange={e=>setActual(e.target.value)}/></label><label>Data płatności<input required type="date" value={paidDate} onChange={e=>setPaidDate(e.target.value)}/></label><button className="primary" disabled={busy}>Zaksięguj</button><button type="button" onClick={()=>setPay(null)}>Anuluj</button></form>}
 <form onSubmit={save} style={{display:'grid',gap:12,marginTop:24,maxWidth:440}}><h3>Nowa opłata</h3><label>Nazwa<input required maxLength={150} value={name} onChange={e=>setName(e.target.value)}/></label><label>Kwota PLN<input required inputMode="decimal" value={amount} onChange={e=>setAmount(e.target.value)}/></label><label>Kategoria<select value={category} onChange={e=>setCategory(e.target.value)}><option value="">Bez kategorii</option>{categories.filter(c=>c.kind==='expense').map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label><label>Pierwszy termin<input type="date" required value={start} onChange={e=>setStart(e.target.value)}/></label><label>Częstotliwość<select value={interval} onChange={e=>setInterval(Number(e.target.value))}>{[1,2,3,6,12].map(n=><option key={n} value={n}>{n===1?'Co miesiąc':'Co '+n+' mies.'}</option>)}</select></label><button className="primary" disabled={busy}>Dodaj opłatę</button></form><h3 style={{marginTop:24}}>Harmonogramy</h3>{bills.map(b=><div className="transaction" key={b.id}><div className="transaction-info"><strong>{b.name}</strong><small>{b.end_date?'Zakończono: '+b.end_date:'Co '+b.interval_months+' mies.'}</small></div>{!b.end_date&&<button disabled={busy} onClick={()=>{const db=supabase;if(db&&confirm('Zakończyć harmonogram od dzisiaj? Historia pozostanie.'))void run(()=>db.from('recurring_bills').update({end_date:localDate(new Date(Date.now()-86400000))}).eq('id',b.id).eq('household_id',hid));}}>Zakończ</button>}</div>)}</>}
 </>}</section>;
}


function budgetMonthOf(t:Tx){return (t.budget_month || t.transaction_date).slice(0,7);}
function monthShift(month:string, delta:number) {
  const [y,m]=month.split("-").map(Number);
  return localDate(new Date(y,m-1+delta,1)).slice(0,7);
}
function monthEnd(month:string) {
  const [y,m]=month.split("-").map(Number);
  return localDate(new Date(y,m,0));
}
function totals(rows:Tx[]) {
  return rows.reduce((a,t)=>{a[t.kind]+=Number(t.amount_grosz);return a;},{income:0,expense:0});
}
function Statistics({transactions,categories,savings}:{transactions:Tx[];categories:Category[];savings:SavingsMovement[]|null}) {
  const now=localDate().slice(0,7);
  const [period,setPeriod]=useState("6");
  const [anchor,setAnchor]=useState(now);
  const [from,setFrom]=useState(now+"-01");
  const [to,setTo]=useState(localDate());
  const start=period==="custom"?from:monthShift(anchor,1-Number(period))+"-01";
  const end=period==="custom"?to:monthEnd(anchor);
  const valid=!!start&&!!end&&start<=end;
  const rows=valid?transactions.filter(t=>period==="custom"?t.transaction_date>=start&&t.transaction_date<=end:budgetMonthOf(t)>=start.slice(0,7)&&budgetMonthOf(t)<=end.slice(0,7)):[];
  const sum=totals(rows);
  const savingRows=savings?.filter(m=>valid&&m.movement_date>=start&&m.movement_date<=end)??[];
  const saved=savingsNet(savingRows);
  const months:string[]=[];
  if(valid) for(let m=start.slice(0,7);m<=end.slice(0,7)&&months.length<1200;m=monthShift(m,1)) months.push(m);
  const trend=months.map(m=>{const t=totals(rows.filter(r=>(period==="custom"?r.transaction_date:budgetMonthOf(r)).startsWith(m)));return {month:m,Przychody:t.income/100,Wydatki:t.expense/100,Bilans:(t.income-t.expense)/100};});
  const groups=new Map<string,{name:string;amount:number;color:string}>();
  for(const t of rows) if(t.kind==="expense") {
    const c=categories.find(c=>c.id===t.category_id), key=c?.id??"none";
    const g=groups.get(key)??{name:c?.name??"Bez kategorii",amount:0,color:c?.color??"#94a3b8"};
    g.amount+=Number(t.amount_grosz)/100;groups.set(key,g);
  }
  const ranking=[...groups.values()].sort((a,b)=>b.amount-a.amount);
  const current=totals(transactions.filter(t=>budgetMonthOf(t)===anchor));
  const previous=totals(transactions.filter(t=>budgetMonthOf(t)===monthShift(anchor,-1)));
  const percent=(n:number)=>n.toLocaleString("pl-PL",{maximumFractionDigits:1})+"%";
  const chartMoney=(v:any)=>money(Number(v)*100);
  function exportCsv(){
    const cell=(v:unknown)=>{let x=String(v??"");if(/^[\s]*[=+@-]/.test(x))x="'"+x;return '"'+x.replace(/"/g,'""')+'"';};
    const lines=[["Data","Miesiąc budżetowy","Typ","Kategoria","Opis","Kwota PLN"],...rows.map(t=>[t.transaction_date,budgetMonthOf(t),t.kind==="income"?"Przychód":"Wydatek",categories.find(c=>c.id===t.category_id)?.name??"Bez kategorii",t.description??"",(Number(t.amount_grosz)/100).toFixed(2).replace(".",",")])];
    const url=URL.createObjectURL(new Blob(["\uFEFF"+lines.map(r=>r.map(cell).join(";")).join("\r\n")],{type:"text/csv;charset=utf-8"}));
    const a=document.createElement("a");a.href=url;a.download=`transakcje-${start}-${end}.csv`;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  return <div style={{display:"grid",gap:16,minWidth:0}}>
    <section className="panel"><div className="panel-heading"><h3>Statystyki finansowe</h3><button className="primary" disabled={!valid||!rows.length} onClick={exportCsv}>Eksport CSV</button></div>
      <div style={{display:"flex",flexWrap:"wrap",gap:12}}><label>Okres<select value={period} onChange={e=>setPeriod(e.target.value)}><option value="1">Miesiąc</option><option value="3">3 miesiące</option><option value="6">6 miesięcy</option><option value="12">12 miesięcy</option><option value="custom">Własny zakres dat operacji</option></select></label>
      {period==="custom"?<><label>Od<input type="date" value={from} onChange={e=>setFrom(e.target.value)}/></label><label>Do<input type="date" value={to} onChange={e=>setTo(e.target.value)}/></label></>:<label>Miesiąc końcowy<input type="month" value={anchor} onChange={e=>{if(e.target.value)setAnchor(e.target.value)}}/></label>}</div>
      <p className="muted">{period==="custom"?"Według rzeczywistych dat operacji.":"Według miesięcy budżetowych. Oszczędności według dat operacji."}</p>
      <p className="muted">{valid?`${start} – ${end} · ${rows.length} transakcji`:"Wybierz prawidłowy zakres dat."}</p></section>
    {valid&&<><section className="summary-grid">{[["Przychody",money(sum.income)],["Wydatki",money(sum.expense)],["Bilans przed oszczędnościami",money(sum.income-sum.expense)],["Średnie wydatki / miesiąc",money(sum.expense/Math.max(1,months.length))],["Pozostało z przychodów",sum.income>0?percent(100*(sum.income-sum.expense)/sum.income):"—"]].map(([label,value])=><article className="summary-card" key={label}><span>{label}</span><strong>{value}</strong></article>)}</section>
    <section className="panel"><h3>Oszczędności w wybranym okresie</h3>{savings===null?<p className="muted">Dane oszczędności niedostępne.</p>:<div className="stats-row"><div><span>Wpłaty</span><strong>{money(savingRows.filter(m=>m.kind==="deposit").reduce((n,m)=>n+Number(m.amount_grosz),0))}</strong></div><div><span>Wypłaty</span><strong>{money(savingRows.filter(m=>m.kind==="withdrawal").reduce((n,m)=>n+Number(m.amount_grosz),0))}</strong></div><div><span>Odłożono netto</span><strong>{money(saved)}</strong></div><div><span>Dostępny budżet</span><strong>{money(sum.income-sum.expense-saved)}</strong></div></div>}</section>
    <p className="muted">Średnia obejmuje wszystkie miesiące zakresu, także niepełne i bez transakcji.</p>
    {!rows.length?<section className="panel"><p>Brak transakcji w wybranym okresie.</p></section>:<>
    <section className="panel"><h3>Przychody i wydatki</h3><div style={{height:300,minWidth:0}}><ResponsiveContainer width="100%" height="100%"><BarChart data={trend}><CartesianGrid strokeDasharray="3 3" vertical={false}/><XAxis dataKey="month" tick={{fontSize:11}}/><YAxis tick={{fontSize:11}}/><Tooltip formatter={chartMoney}/><Legend/><Bar dataKey="Przychody" fill="#16a34a"/><Bar dataKey="Wydatki" fill="#6c8cff"/></BarChart></ResponsiveContainer></div></section>
    <section className="panel"><h3>Struktura wydatków</h3>{ranking.length?<><div style={{height:260}}><ResponsiveContainer width="100%" height="100%"><PieChart><Pie data={ranking} dataKey="amount" nameKey="name" innerRadius="45%" outerRadius="80%">{ranking.map((r,i)=><Cell key={i} fill={r.color}/>)}</Pie><Tooltip formatter={chartMoney}/></PieChart></ResponsiveContainer></div>{ranking.map((r,i)=><div className="transaction" key={i}><div className="transaction-info"><strong><span style={{color:r.color}}>● </span>{r.name}</strong><small>{percent(r.amount*10000/sum.expense)}</small></div><strong>{money(r.amount*100)}</strong></div>)}</>:<p className="muted">Brak wydatków.</p>}</section>
    <section className="panel"><h3>Bilans miesięczny</h3><div style={{height:260}}><ResponsiveContainer width="100%" height="100%"><LineChart data={trend}><CartesianGrid strokeDasharray="3 3"/><XAxis dataKey="month" tick={{fontSize:11}}/><YAxis tick={{fontSize:11}}/><Tooltip formatter={chartMoney}/><Line dataKey="Bilans" stroke="#6c8cff" strokeWidth={2}/></LineChart></ResponsiveContainer></div></section></>}
    </>}
    <section className="panel"><h3>Porównanie miesięcy</h3><label>Miesiąc porównania<input type="month" value={anchor} onChange={e=>{if(e.target.value)setAnchor(e.target.value)}}/></label><p className="muted">{anchor} vs {monthShift(anchor,-1)} · według miesięcy budżetowych</p>{[["Przychody",current.income,previous.income],["Wydatki",current.expense,previous.expense],["Bilans",current.income-current.expense,previous.income-previous.expense]].map(([label,a,b])=><div className="transaction" key={String(label)}><div className="transaction-info"><strong>{label}</strong><small>Poprzednio: {money(Number(b))}</small></div><div><strong>{money(Number(a))}</strong><div className="muted">Zmiana: {Number(a)-Number(b)>0?"+":""}{money(Number(a)-Number(b))}</div></div></div>)}</section>
  </div>;
}


type Invitation = {id:string;household_name:string;email:string;expires_at:string;can_revoke:boolean};
type Member = {user_id:string;email:string;role:string};
function InvitePanel({hid,onJoined}:{hid?:string;onJoined:()=>Promise<void>}) {
 const [inv,setInv]=useState<Invitation[]>([]), [members,setMembers]=useState<Member[]>([]), [owner,setOwner]=useState(false), [addr,setAddr]=useState(""), [msg,setMsg]=useState(""), [working,setWorking]=useState(false);
 const lock=useRef(false);
 async function refresh(){
  if(!supabase)return;
  const a=await supabase.rpc("list_household_invitations");
  if(a.error)throw a.error;
  setInv(a.data??[]);
  if(hid){const [b,u]=await Promise.all([supabase.rpc("list_household_members",{p_household:hid}),supabase.auth.getUser()]);if(b.error)throw b.error;if(u.error)throw u.error;setMembers(b.data??[]);setOwner((b.data??[]).some((m:Member)=>m.user_id===u.data.user?.id&&m.role==="owner"));}
 }
 async function run(action:()=>Promise<void>){if(lock.current)return;lock.current=true;setWorking(true);setMsg("");try{await action();}catch(e){setMsg("Nie udało się wykonać operacji. Sprawdź zaproszenie, konto i połączenie.");}finally{lock.current=false;setWorking(false);}}
 useEffect(()=>{void run(refresh);},[hid]);
 return <section className="panel" style={{marginTop:16,maxWidth:560,width:"100%",overflowWrap:"anywhere"}}><h3>{hid?"Wspólny budżet":"Dołącz do budżetu"}</h3>
 {members.map(m=><p key={m.user_id}>{m.email} — {m.role==="owner"?"Właściciel":"Członek"}</p>)}
 {hid&&owner&&<form onSubmit={e=>{e.preventDefault();void run(async()=>{if(!supabase)return;const r=await supabase.rpc("invite_household",{p_household:hid,p_email:addr});if(r.error)throw r.error;setAddr("");await refresh();setMsg("Zaproszenie zapisane. Przekaż tej osobie adres aplikacji.");});}}><label>E-mail zapraszanej osoby<input type="email" required maxLength={254} value={addr} onChange={e=>setAddr(e.target.value)}/></label><button className="primary" disabled={working}>Zaproś</button></form>}
 {!hid&&inv.length===0&&<p className="muted">Brak aktywnych zaproszeń dla potwierdzonego adresu e-mail.</p>}
 {inv.map(i=><div key={i.id} style={{marginTop:12}}><strong>{i.household_name}</strong><p>{i.email} · ważne do {new Date(i.expires_at).toLocaleString("pl-PL")}</p>{i.can_revoke?<button disabled={working} onClick={()=>void run(async()=>{if(!supabase)return;const r=await supabase.rpc("revoke_household_invitation",{p_id:i.id});if(r.error)throw r.error;await refresh();})}>Anuluj zaproszenie</button>:!hid&&<button className="primary" disabled={working} onClick={()=>void run(async()=>{if(!supabase)return;const r=await supabase.rpc("accept_household_invitation",{p_id:i.id});if(r.error)throw r.error;await onJoined();})}>Dołącz</button>}</div>)}
 <button type="button" disabled={working} onClick={()=>void run(refresh)}>Odśwież</button>{!hid&&<button type="button" onClick={()=>supabase?.auth.signOut()}>Wyloguj</button>}{msg&&<p role="status">{msg}</p>}</section>;
}


function savingsNet(rows:SavingsMovement[]){return rows.reduce((n,m)=>n+(m.kind==="deposit"?1:-1)*Number(m.amount_grosz),0);}
type SavingsAccount = {id:string; name:string; initial_balance_grosz:number; opening_date:string; is_active:boolean};
type SavingsMovement = {id:string; savings_account_id:string; created_by:string; kind:"deposit"|"withdrawal"; amount_grosz:number; movement_date:string; description:string|null};
function SavingsAccounts({hid,revision,notify,authors,ownId}:{hid:string;revision:number;notify:(message:string)=>void;authors:Record<string,string>;ownId:string}) {
  const [movements,setMovements]=useState<SavingsMovement[]>([]);
  const [movementForm,setMovementForm]=useState(false), [movementEdit,setMovementEdit]=useState<SavingsMovement|null>(null);
  const [accountId,setAccountId]=useState(""), [direction,setDirection]=useState<"deposit"|"withdrawal">("deposit"), [movementAmount,setMovementAmount]=useState(""), [movementDate,setMovementDate]=useState(localDate()), [movementDescription,setMovementDescription]=useState("");
  const [filterAccount,setFilterAccount]=useState(""), [filterMonth,setFilterMonth]=useState(""), [filterDirection,setFilterDirection]=useState("all");
  function balance(a:SavingsAccount, exclude?:string){return Number(a.initial_balance_grosz)+movements.filter(m=>m.savings_account_id===a.id&&m.id!==exclude).reduce((sum,m)=>sum+(m.kind==="deposit"?1:-1)*Number(m.amount_grosz),0);}
  function openMovement(a: SavingsAccount,m: SavingsMovement|null=null){setForm(false);setMovementEdit(m);setAccountId(a.id);setDirection(m?.kind??"deposit");setMovementAmount(m?(Number(m.amount_grosz)/100).toFixed(2).replace(".",","):"");setMovementDate(m?.movement_date??localDate());setMovementDescription(m?.description??"");setError("");setMovementForm(true);}
  async function saveMovement(e:FormEvent){
    e.preventDefault();if(!supabase||!ready||lock.current)return;
    const a=accounts.find(a=>a.id===accountId), raw=movementAmount.trim().replace(",","."), cents=Math.round(Number(raw)*100);
    if(!a||(!a.is_active&&movementEdit?.savings_account_id!==a.id)||!/^\d+(\.\d{1,2})?$/.test(raw)||!Number.isSafeInteger(cents)||cents<=0||!movementDate||movementDate<a.opening_date||movementDate>localDate()){setError("Wybierz konto, dodatnią kwotę i datę od dnia salda początkowego do dziś.");return;}
    const db=supabase, values={savings_account_id:a.id,kind:direction,amount_grosz:cents,movement_date:movementDate,description:movementDescription.trim()||null};
    await run(()=>movementEdit?db.from("savings_movements").update(values).eq("id",movementEdit.id).eq("household_id",hid).select("id").single():db.from("savings_movements").insert({...values,household_id:hid,created_by:ownId}).select("id").single(),"Zapisano operację.");
  }
  function removeMovement(m:SavingsMovement){if(!supabase||!ready||!confirm("Usunąć operację oszczędnościową?"))return;const db=supabase;void run(()=>db.from("savings_movements").delete().eq("id",m.id).eq("household_id",hid).select("id").single(),"Usunięto operację.");}

  const [accounts,setAccounts]=useState<SavingsAccount[]>([]);
  const [ready,setReady]=useState(false), [error,setError]=useState("");
  const [busy,setBusy]=useState(false), [reload,setReload]=useState(0);
  const [editing,setEditing]=useState<SavingsAccount|null>(null);
  const [form,setForm]=useState(false), [archived,setArchived]=useState(false);
  const [name,setName]=useState(""), [amount,setAmount]=useState("0"), [opening,setOpening]=useState(localDate());
  const lock=useRef(false);
  useEffect(()=>{
    let active=true;
    async function load(){
      if(!supabase)return;
      try {
        const rows:SavingsAccount[]=[];
        for(let offset=0;;offset+=500){
          const {data,error}=await supabase.from("savings_accounts").select("id,name,initial_balance_grosz,opening_date,is_active").eq("household_id",hid).order("name").order("id").range(offset,offset+499);
          if(error)throw error;
          rows.push(...(data??[]) as SavingsAccount[]);
          if(!data||data.length<500)break;
        }
        const ops:SavingsMovement[]=[];
        for(let offset=0;;offset+=500){
          const {data,error}=await supabase.from("savings_movements").select("id,savings_account_id,created_by,kind,amount_grosz,movement_date,description").eq("household_id",hid).order("movement_date",{ascending:false}).order("id").range(offset,offset+499);
          if(error)throw error;ops.push(...(data??[]) as SavingsMovement[]);if(!data||data.length<500)break;
        }
        if(active){setAccounts(rows);setMovements(ops);setReady(true);}
      }catch{if(active){setReady(false);setError("Nie udało się pobrać kont oszczędnościowych.");}}
    }
    void load();return()=>{active=false;};
  },[hid,revision,reload]);
  function open(a: SavingsAccount|null){setMovementForm(false);setEditing(a);setName(a?.name??"");setAmount(a?(a.initial_balance_grosz/100).toFixed(2).replace(".",","):"0");setOpening(a?.opening_date??localDate());setError("");setForm(true);}
  async function save(e:FormEvent){
    e.preventDefault();if(!supabase||lock.current||!ready)return;
    const raw=amount.trim().replace(",","."), cents=Math.round(Number(raw)*100), clean=name.trim();
    if(!clean||!/^\d+(\.\d{1,2})?$/.test(raw)||!Number.isSafeInteger(cents)||cents<0||!opening||opening>localDate()){setError("Podaj nazwę, poprawną kwotę (do dwóch miejsc po przecinku) i datę nie późniejszą niż dziś.");return;}
    if(accounts.some(a=>a.id!==editing?.id&&a.name.toLocaleLowerCase("pl")===clean.toLocaleLowerCase("pl"))){setError("Konto o tej nazwie już istnieje.");return;}
    if(editing&&movements.some(m=>m.savings_account_id===editing.id&&m.movement_date<opening)){setError("Data salda początkowego nie może być późniejsza niż pierwsza operacja.");return;}
    const db=supabase, values={name:clean,initial_balance_grosz:cents,opening_date:opening};
    await run(()=>editing?db.from("savings_accounts").update(values).eq("id",editing.id).eq("household_id",hid).select("id").single():db.from("savings_accounts").insert({...values,household_id:hid}).select("id").single(),"Zapisano konto.");
  }
  async function run(action:()=>PromiseLike<{error:{message:string}|null}>,message:string){
    if(lock.current)return;lock.current=true;setBusy(true);setError("");
    try{const result=await action();if(result.error){setError(polishError(result.error.message));return;}setForm(false);setMovementForm(false);setMovementEdit(null);setEditing(null);setReady(false);setReload(v=>v+1);notify(message);}
    catch{setError("Błąd połączenia. Sprawdź stan kont przed ponowną próbą.");setReload(v=>v+1);}
    finally{lock.current=false;setBusy(false);}
  }
  function toggle(a:SavingsAccount){if(!supabase||!ready||!confirm(a.is_active?"Zarchiwizować konto? Dane pozostaną zachowane.":"Przywrócić konto?"))return;const db=supabase;void run(()=>db.from("savings_accounts").update({is_active:!a.is_active}).eq("id",a.id).eq("household_id",hid).select("id").single(),a.is_active?"Zarchiwizowano konto.":"Przywrócono konto.");}
  return <section className="panel savings-panel">
    <div className="panel-heading"><div><h3>Konta oszczędnościowe</h3><p>Wasze wspólne oszczędności</p></div><button className="primary" disabled={busy||!ready} onClick={()=>open(null)}><Plus size={18}/> Dodaj konto</button></div>
    <p className="muted">Saldo uwzględnia wpłaty i wypłaty. Ujemne saldo oznacza konieczność sprawdzenia ewidencji.</p>
    {error&&<p className="notice" role="alert">{error}</p>}
    {!ready?<><p role="status">Ładowanie kont lub brak dostępu.</p><button disabled={busy} onClick={()=>{setError("");setReload(v=>v+1);}}>Odśwież</button></>:<>
      <div className="stats-row"><div><span>Łączne aktualne saldo (także archiwalne)</span><strong>{money(accounts.reduce((sum,a)=>sum+balance(a),0))}</strong></div><div><span>Aktywne konta</span><strong>{accounts.filter(a=>a.is_active).length}</strong></div></div>
      <button className="text-button" onClick={()=>setArchived(v=>!v)}>{archived?"Ukryj archiwalne":"Pokaż archiwalne"} ({accounts.filter(a=>!a.is_active).length})</button>
      <div className="savings-list">{accounts.filter(a=>a.is_active||archived).map(a=><article className="savings-account" key={a.id}><div className="savings-account-info"><PiggyBank size={24}/><div><strong>{a.name}</strong><small>{a.is_active?"Aktywne":"Archiwalne"} · stan na {new Date(a.opening_date+"T12:00:00").toLocaleDateString("pl-PL")}</small></div></div><div className="savings-amount"><small>Aktualne saldo</small><strong>{money(balance(a))}</strong><small>Początkowe: {money(Number(a.initial_balance_grosz))}</small></div><div className="savings-actions">{a.is_active&&<button className="primary" disabled={busy} onClick={()=>openMovement(a)}>Wpłata / wypłata</button>}<button disabled={busy} onClick={()=>open(a)}>Edytuj</button><button disabled={busy} onClick={()=>toggle(a)}>{a.is_active?"Archiwizuj":"Przywróć"}</button></div></article>)}</div>
      {!accounts.some(a=>a.is_active||archived)&&<div className="empty">Brak kont do wyświetlenia.</div>}
    </>}
    {form&&<form className="savings-form" onSubmit={save}><h3>{editing?"Edytuj konto":"Nowe konto oszczędnościowe"}</h3><label>Nazwa<input required maxLength={80} disabled={busy} value={name} onChange={e=>setName(e.target.value)}/></label><label>Saldo początkowe (PLN)<input required inputMode="decimal" disabled={busy} value={amount} onChange={e=>setAmount(e.target.value)}/></label><label>Data salda początkowego<input required type="date" max={localDate()} disabled={busy} value={opening} onChange={e=>setOpening(e.target.value)}/></label><small>Saldo początkowe nie jest przychodem ani wpłatą w bieżącym miesiącu.</small><button className="primary" disabled={busy||!ready}>{busy?"Zapisywanie…":"Zapisz konto"}</button><button type="button" disabled={busy} onClick={()=>{setForm(false);setError("");}}>Anuluj</button></form>}
    {movementForm&&<form className="savings-form" onSubmit={saveMovement}><h3>{movementEdit?"Edytuj operację":"Nowa operacja"}</h3>
      <label>Konto<select required disabled={busy} value={accountId} onChange={e=>setAccountId(e.target.value)}>{accounts.filter(a=>a.is_active||a.id===movementEdit?.savings_account_id).map(a=><option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
      <label>Rodzaj<select disabled={busy} value={direction} onChange={e=>setDirection(e.target.value as "deposit"|"withdrawal")}><option value="deposit">Wpłata</option><option value="withdrawal">Wypłata</option></select></label>
      <label>Kwota (PLN)<input required inputMode="decimal" disabled={busy} value={movementAmount} onChange={e=>setMovementAmount(e.target.value)}/></label>
      <label>Data<input required type="date" min={accounts.find(a=>a.id===accountId)?.opening_date} max={localDate()} disabled={busy} value={movementDate} onChange={e=>setMovementDate(e.target.value)}/></label>
      <label>Opis<input maxLength={300} disabled={busy} value={movementDescription} onChange={e=>setMovementDescription(e.target.value)}/></label>
      <button className="primary" disabled={busy||!ready}>Zapisz operację</button><button type="button" disabled={busy} onClick={()=>{setMovementForm(false);setError("");}}>Anuluj</button></form>}
    {ready&&<div className="savings-history"><h3>Historia oszczędności</h3><div className="savings-filters"><label>Konto<select value={filterAccount} onChange={e=>setFilterAccount(e.target.value)}><option value="">Wszystkie</option>{accounts.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}</select></label><label>Miesiąc<input type="month" value={filterMonth} onChange={e=>setFilterMonth(e.target.value)}/></label><label>Rodzaj<select value={filterDirection} onChange={e=>setFilterDirection(e.target.value)}><option value="all">Wszystkie</option><option value="deposit">Wpłaty</option><option value="withdrawal">Wypłaty</option></select></label></div><button className="text-button" onClick={()=>{setFilterAccount("");setFilterMonth("");setFilterDirection("all");}}>Wyczyść filtry</button>
    {movements.filter(m=>(!filterAccount||m.savings_account_id===filterAccount)&&(!filterMonth||m.movement_date.startsWith(filterMonth))&&(filterDirection==="all"||m.kind===filterDirection)).map(m=>{const a=accounts.find(a=>a.id===m.savings_account_id);return <div className="transaction" key={m.id}><div className="transaction-info"><strong>{m.description||(m.kind==="deposit"?"Wpłata":"Wypłata")}</strong><small>{a?.name} · {m.movement_date}</small><small>Dodał(a): {m.created_by===ownId?"Ty":authors[m.created_by]||"Nieznany użytkownik"}</small></div><strong>{m.kind==="deposit"?"+":"−"}{money(Number(m.amount_grosz))}</strong><button disabled={busy||!a} onClick={()=>{if(a)openMovement(a,m);}}>Edytuj</button><button disabled={busy} onClick={()=>removeMovement(m)}>Usuń</button></div>;})}
    {!movements.some(m=>(!filterAccount||m.savings_account_id===filterAccount)&&(!filterMonth||m.movement_date.startsWith(filterMonth))&&(filterDirection==="all"||m.kind===filterDirection))&&<p className="muted">Brak operacji do wyświetlenia.</p>}</div>}
  </section>;
}
