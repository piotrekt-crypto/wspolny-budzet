-- Domowy Budżet 1.2.0 / etap 12B
-- Nowe tabele, bez zmian danych istniejącego budżetu domowego.
-- Uruchomić jednokrotnie w Supabase SQL Editor.
BEGIN;

CREATE TABLE public.jewelry_categories (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    household_id uuid NOT NULL REFERENCES public.households(id) ON DELETE CASCADE,
    kind text NOT NULL CHECK (kind IN ('income', 'expense')),
    name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 80),
    color text NOT NULL DEFAULT '#64748b' CHECK (color ~ '^#[0-9A-Fa-f]{6}$'),
    icon text NOT NULL DEFAULT 'tag',
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (household_id, id, kind)
);

ALTER TABLE public.jewelry_categories ENABLE ROW LEVEL SECURITY;

CREATE UNIQUE INDEX jewelry_categories_unique_name
    ON public.jewelry_categories (household_id, kind, lower(btrim(name)));

CREATE TABLE public.jewelry_transactions (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    household_id uuid NOT NULL REFERENCES public.households(id) ON DELETE CASCADE,
    created_by uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id),
    kind text NOT NULL CHECK (kind IN ('income', 'expense')),
    amount_grosz bigint NOT NULL CHECK (amount_grosz BETWEEN 1 AND 9007199254740991),
    transaction_date date NOT NULL,
    category_id uuid,
    description text,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    -- Kategoria musi być z tego samego gospodarstwa oraz tego samego rodzaju.
    -- NULL oznacza transakcję bez kategorii. Przed usunięciem używanej
    -- kategorii trzeba zmienić kategorię transakcji albo ją wyczyścić.
    CONSTRAINT jewelry_transactions_category_fkey
        FOREIGN KEY (household_id, category_id, kind)
        REFERENCES public.jewelry_categories (household_id, id, kind)
        ON DELETE NO ACTION
        ON UPDATE NO ACTION
);

ALTER TABLE public.jewelry_transactions ENABLE ROW LEVEL SECURITY;

CREATE INDEX jewelry_transactions_household_date_idx
    ON public.jewelry_transactions (household_id, transaction_date DESC);
CREATE INDEX jewelry_transactions_category_idx
    ON public.jewelry_transactions (household_id, category_id, kind);

-- Ochrona autora i gospodarstwa przy edycji: ta sama funkcja co w budżecie domowym.
CREATE TRIGGER protect_jewelry_transaction_owner
    BEFORE UPDATE ON public.jewelry_transactions
    FOR EACH ROW EXECUTE FUNCTION public.protect_transaction_owner();

CREATE FUNCTION public.jewelry_touch_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $function$
BEGIN
    NEW.updated_at := pg_catalog.now();
    RETURN NEW;
END;
$function$;

CREATE TRIGGER jewelry_transactions_touch_updated_at
    BEFORE UPDATE ON public.jewelry_transactions
    FOR EACH ROW EXECUTE FUNCTION public.jewelry_touch_updated_at();

REVOKE ALL ON FUNCTION public.jewelry_touch_updated_at() FROM PUBLIC, anon, authenticated;

-- Dostęp tylko dla zalogowanych członków odpowiedniego gospodarstwa.
REVOKE ALL ON TABLE public.jewelry_categories, public.jewelry_transactions
    FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE
    ON TABLE public.jewelry_categories, public.jewelry_transactions
    TO authenticated;

CREATE POLICY jewelry_categories_members
    ON public.jewelry_categories FOR ALL TO authenticated
    USING (public.is_household_member(household_id))
    WITH CHECK (public.is_household_member(household_id));

CREATE POLICY jewelry_transactions_select
    ON public.jewelry_transactions FOR SELECT TO authenticated
    USING (public.is_household_member(household_id));

CREATE POLICY jewelry_transactions_insert
    ON public.jewelry_transactions FOR INSERT TO authenticated
    WITH CHECK (
        public.is_household_member(household_id)
        AND created_by = (SELECT auth.uid())
    );

CREATE POLICY jewelry_transactions_update
    ON public.jewelry_transactions FOR UPDATE TO authenticated
    USING (public.is_household_member(household_id))
    WITH CHECK (public.is_household_member(household_id));

CREATE POLICY jewelry_transactions_delete
    ON public.jewelry_transactions FOR DELETE TO authenticated
    USING (public.is_household_member(household_id));

-- Domyślne kategorie dla każdego gospodarstwa istniejącego w chwili migracji.
-- Nie modyfikujemy kategorii z budżetu domowego i nie tworzymy transakcji.
INSERT INTO public.jewelry_categories (household_id, kind, name, color, icon)
SELECT h.id, c.kind, c.name, c.color, c.icon
FROM public.households h
CROSS JOIN (VALUES
    ('income', 'Naszyjniki',              '#a855f7', 'gem'),
    ('income', 'Bransoletki',             '#ec4899', 'gem'),
    ('income', 'Kolczyki',                '#8b5cf6', 'gem'),
    ('income', 'Zamówienia indywidualne', '#0d9488', 'shopping-bag'),
    ('income', 'Pozostałe',               '#64748b', 'tag'),
    ('expense','Materiały',               '#f59e0b', 'package'),
    ('expense','Półfabrykaty',            '#f97316', 'package'),
    ('expense','Narzędzia',               '#64748b', 'wrench'),
    ('expense','Opakowania',              '#14b8a6', 'package'),
    ('expense','Wysyłka',                 '#3b82f6', 'truck'),
    ('expense','Reklama',                 '#ec4899', 'megaphone'),
    ('expense','Pozostałe',               '#94a3b8', 'tag')
) AS c(kind, name, color, icon);

COMMIT;

-- Wynik kontrolny: RLS = true, liczba polityk = 1 i 4,
-- 12 kategorii na gospodarstwo, 0 transakcji.
SELECT
    cls.relname AS tabela,
    cls.relrowsecurity AS rls_aktywne,
    (SELECT count(*) FROM pg_policies p
        WHERE p.schemaname = 'public' AND p.tablename = cls.relname) AS liczba_polityk,
    CASE cls.relname
        WHEN 'jewelry_categories' THEN (SELECT count(*) FROM public.jewelry_categories)
        WHEN 'jewelry_transactions' THEN (SELECT count(*) FROM public.jewelry_transactions)
    END AS liczba_rekordow,
    CASE cls.relname
        WHEN 'jewelry_categories' THEN (SELECT count(*) * 12 FROM public.households)
        WHEN 'jewelry_transactions' THEN 0
    END AS oczekiwana_liczba
FROM pg_class cls
JOIN pg_namespace n ON n.oid = cls.relnamespace
WHERE n.nspname = 'public'
  AND cls.relname IN ('jewelry_categories', 'jewelry_transactions')
ORDER BY cls.relname;
