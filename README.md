# Domowy Budżet

Responsywna aplikacja PWA (React + TypeScript + Supabase) – wersja startowa.

## 1. Konfiguracja lokalna

Wymagany Node.js 20 lub nowszy.

```bash
npm install
cp .env.example .env
```

Otwórz `.env` i uzupełnij `VITE_SUPABASE_PUBLISHABLE_KEY` pełnym kluczem `sb_publishable_...`. Project URL jest już wpisany.

```bash
npm run dev
```

## 2. Przygotowanie Supabase

1. Otwórz projekt w Supabase.
2. Przejdź do SQL Editor -> New query.
3. Wklej zawartość `supabase/schema.sql` i uruchom.
4. W Authentication -> URL Configuration dodaj lokalny adres `http://localhost:5173` do Redirect URLs.
5. Na czas pierwszego testu możesz wyłączyć wymaganie potwierdzenia e-mail w Authentication -> Providers -> Email. Przed normalnym używaniem zalecane jest potwierdzanie adresów.

Pierwsza osoba rejestruje konto i tworzy gospodarstwo. Zapraszanie drugiego użytkownika wymaga bezpiecznej funkcji serwerowej (Supabase Edge Function z sekretem `service_role`) – nie wolno wykonywać zaproszeń administracyjnych bezpośrednio z przeglądarki. Ten mechanizm jest kolejnym krokiem implementacji.

## 3. Publikacja na GitHub Pages

1. Utwórz repozytorium na GitHubie i wypchnij kod.
2. W ustawieniach repozytorium dodaj Actions secrets/variables:
   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_PUBLISHABLE_KEY`
3. Włącz GitHub Actions i dodaj workflow publikacji.
4. Po publikacji dodaj adres GitHub Pages do Supabase Authentication -> URL Configuration.

Nie commituj pliku `.env`. Publishable key może być używany w przeglądarce, ale bezpieczeństwo danych musi opierać się na RLS. Nigdy nie umieszczaj w repozytorium `service_role` ani klucza `secret`.

## Zakres tej paczki

Paczka zawiera bazę danych, logowanie/rejestrację, utworzenie pierwszego gospodarstwa, podstawowy pulpit i dodawanie/usuwanie transakcji. Limity, pełna obsługa stałych opłat, zaproszenie drugiej osoby i rozbudowane statystyki są zaplanowane jako następne kroki – nie są jeszcze gotowe.
