export type BankKind = 'expense' | 'income' | 'deposit' | 'withdrawal';
export type BankOperation = {
  bankImportId?: string; orderDate: string; executionDate: string | null; type: string;
  amountGrosz: number; balanceGrosz: number; description: string;
  kind: BankKind; salary: boolean; budgetMonth: string;
  savingsHint: 'Autooszczędzanie' | 'Oszczędności' | null; pending: boolean;
};
export function validDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(s + 'T00:00:00Z');
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0,10) === s;
}
export function suggestBudgetMonth(date: string, salary: boolean): string {
  if (!validDate(date)) return date.slice(0,7);
  const [y,m,d] = date.split('-').map(Number);
  if (!salary || d <= 20) return date.slice(0,7);
  return `${m === 12 ? y+1 : y}-${String(m === 12 ? 1 : m+1).padStart(2,'0')}`;
}
function cents(s: string): number {
  if (!/^[+-]?\d+\.\d{2}$/.test(s)) throw new Error('Nieprawidłowa kwota.');
  const n = Number(s.replace('.', ''));
  if (!Number.isSafeInteger(n)) throw new Error('Kwota poza zakresem.');
  return n;
}
function child(el: Element, name: string): Element {
  const matches = Array.from(el.children).filter(x=>x.tagName===name);
  if(matches.length!==1) throw new Error(`Brak lub powtórzenie pola ${name}.`);
  return matches[0];
}
export function parseBankXml(xml: string): BankOperation[] {
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new Error('Niedozwolona deklaracja XML.');
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length || doc.documentElement.tagName !== 'account-history') throw new Error('Nieprawidłowy format wyciągu XML.');
  const operations = child(doc.documentElement, 'operations');
  return Array.from(operations.children).map((el,i)=>{
    try {
      if(el.tagName !== 'operation') throw new Error('Nieznany element.');
      const get = (name:string)=>child(el,name).textContent?.trim() ?? '';
      const orderDate=get('order-date'), executionDate=get('exec-date') || null;
      if(!validDate(orderDate) || (executionDate!==null && !validDate(executionDate))) throw new Error('Nieprawidłowa data.');
      const type=get('type'), description=get('description');
      if(!type) throw new Error('Brak typu operacji.');
      const amount=child(el,'amount'), balance=child(el,'ending-balance');
      if(amount.getAttribute('curr')!=='PLN' || balance.getAttribute('curr')!=='PLN') throw new Error('Obsługiwana jest tylko waluta PLN.');
      const amountGrosz=cents(get('amount')), balanceGrosz=cents(get('ending-balance'));
      if(!amountGrosz) throw new Error('Kwota zerowa.');
      const auto=type.toLocaleLowerCase('pl')==='autooszczędzanie';
      const savings=amountGrosz<0 && /Tytuł\s*:\s*OSZCZĘDNOŚCI(?:\s|$)/iu.test(description);
      const savingsHint=auto?'Autooszczędzanie':savings?'Oszczędności':null;
      const kind:BankKind=savingsHint?(amountGrosz<0?'deposit':'withdrawal'):(amountGrosz<0?'expense':'income');
      const salary=kind==='income' && /Tytuł\s*:\s*[^]*?wynagrodzeni[ea]/iu.test(description);
      return {orderDate,executionDate,type,amountGrosz,balanceGrosz,description,kind,salary,budgetMonth:suggestBudgetMonth(orderDate,salary),savingsHint,pending:executionDate===null};
    } catch(e) {throw new Error(`Operacja ${i+1}: ${e instanceof Error?e.message:'Błąd odczytu.'}`);}
  });
}
export async function readBankFile(file: File): Promise<BankOperation[]> {
  if(file.size>20*1024*1024) throw new Error('Plik przekracza 20 MB.');
  const xml = new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer());
  const rows = parseBankXml(xml);
  const doc = new DOMParser().parseFromString(xml,'application/xml');
  const account = child(child(doc.documentElement,'search'),'account').textContent?.replace(/\s/g,'') ?? '';
  if (!/^(PL)?\d{26}$/i.test(account)) throw new Error('Brak prawidłowego rachunku źródłowego.');
  if (!globalThis.crypto?.subtle) throw new Error('Import wymaga HTTPS lub localhost.');
  const source = account.replace(/^PL/i,'');
  return Promise.all(rows.map(async r=>{
    const bytes = new TextEncoder().encode(JSON.stringify(['bank-xml-v1',source,r.orderDate,r.executionDate,r.type,r.amountGrosz,r.balanceGrosz,r.description]));
    const digest = await crypto.subtle.digest('SHA-256',bytes);
    return {...r,bankImportId:Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('')};
  }));
}
