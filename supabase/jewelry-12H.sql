-- Domowy Budżet 1.2.0 / etap 12H
-- Synchronizacja biżuterii i atomowe usuwanie kategorii.
-- Uruchomić jednokrotnie, po wykonaniu jewelry-12B.sql.
BEGIN;

CREATE TABLE public.jewelry_sync (
    household_id uuid PRIMARY KEY
        REFERENCES public.households(id) ON DELETE CASCADE,
    revision bigint NOT NULL DEFAULT 0,
    updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.jewelry_sync ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.jewelry_sync FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.jewelry_sync TO authenticated;

CREATE POLICY jewelry_sync_members
    ON public.jewelry_sync FOR SELECT TO authenticated
    USING (public.is_household_member(household_id));

INSERT INTO public.jewelry_sync (household_id)
SELECT id FROM public.households;

-- Realtime przesyła tylko sygnał zmiany dotyczący danego gospodarstwa.
-- Klient ponownie odczytuje właściwe dane przez RLS.
CREATE FUNCTION public.bump_jewelry_sync()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
    changed_household uuid;
BEGIN
    IF TG_OP = 'DELETE' THEN
        changed_household := OLD.household_id;
    ELSE
        changed_household := NEW.household_id;
    END IF;

    INSERT INTO public.jewelry_sync AS s (household_id, revision)
    SELECT h.id, 1
    FROM public.households h
    WHERE h.id = changed_household
    ON CONFLICT (household_id) DO UPDATE
    SET revision = s.revision + 1,
        updated_at = pg_catalog.now();

    -- Jeżeli administrator przeniesie kategorię do innego gospodarstwa,
    -- również poprzednie gospodarstwo otrzyma sygnał zmiany.
    IF TG_OP = 'UPDATE' THEN
        IF OLD.household_id IS DISTINCT FROM NEW.household_id THEN
            INSERT INTO public.jewelry_sync AS s (household_id, revision)
            SELECT h.id, 1
            FROM public.households h
            WHERE h.id = OLD.household_id
            ON CONFLICT (household_id) DO UPDATE
            SET revision = s.revision + 1,
                updated_at = pg_catalog.now();
        END IF;
    END IF;

    RETURN NULL;
END;
$function$;

CREATE TRIGGER jewelry_transactions_sync_change
AFTER INSERT OR UPDATE OR DELETE ON public.jewelry_transactions
FOR EACH ROW EXECUTE FUNCTION public.bump_jewelry_sync();

CREATE TRIGGER jewelry_categories_sync_change
AFTER INSERT OR UPDATE OR DELETE ON public.jewelry_categories
FOR EACH ROW EXECUTE FUNCTION public.bump_jewelry_sync();

REVOKE ALL ON FUNCTION public.bump_jewelry_sync()
FROM PUBLIC, anon, authenticated;

ALTER PUBLICATION supabase_realtime ADD TABLE public.jewelry_sync;

-- Funkcja działa z uprawnieniami zalogowanego użytkownika (RLS nadal działa).
-- Przeniesienie wpisów i usunięcie kategorii są wykonywane atomowo.
CREATE FUNCTION public.delete_jewelry_category(
    p_household uuid,
    p_category uuid,
    p_target uuid DEFAULT NULL
)
RETURNS integer
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $function$
DECLARE
    source_kind text;
    moved integer;
BEGIN
    IF auth.uid() IS NULL OR NOT public.is_household_member(p_household) THEN
        RAISE EXCEPTION 'Brak dostępu do gospodarstwa.' USING ERRCODE = '42501';
    END IF;

    SELECT c.kind INTO source_kind
    FROM public.jewelry_categories c
    WHERE c.household_id = p_household AND c.id = p_category
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Kategoria nie jest już dostępna.' USING ERRCODE = 'P0002';
    END IF;

    IF p_target IS NOT NULL THEN
        IF p_target = p_category THEN
            RAISE EXCEPTION 'Wybierz inną kategorię.' USING ERRCODE = '22023';
        END IF;

        PERFORM 1
        FROM public.jewelry_categories c
        WHERE c.household_id = p_household
          AND c.kind = source_kind
          AND c.id = p_target
        FOR KEY SHARE;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Docelowa kategoria jest nieprawidłowa.' USING ERRCODE = '22023';
        END IF;
    END IF;

    UPDATE public.jewelry_transactions
    SET category_id = p_target
    WHERE household_id = p_household AND category_id = p_category;

    GET DIAGNOSTICS moved = ROW_COUNT;

    DELETE FROM public.jewelry_categories
    WHERE household_id = p_household AND id = p_category;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Nie udało się usunąć kategorii.' USING ERRCODE = 'P0002';
    END IF;

    RETURN moved;
END;
$function$;

REVOKE ALL ON FUNCTION public.delete_jewelry_category(uuid, uuid, uuid)
FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.delete_jewelry_category(uuid, uuid, uuid)
TO authenticated;

COMMIT;

NOTIFY pgrst, 'reload schema';

-- Wynik kontrolny: RLS = true, 1 polityka, realtime = true,
-- liczba rekordów = liczba gospodarstw, funkcja = true, triggery = 2.
SELECT
    c.relname AS tabela,
    c.relrowsecurity AS rls_aktywne,
    (SELECT count(*) FROM pg_policies
      WHERE schemaname = 'public' AND tablename = 'jewelry_sync') AS liczba_polityk,
    EXISTS (SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public' AND tablename = 'jewelry_sync') AS realtime_aktywne,
    (SELECT count(*) FROM public.jewelry_sync) AS liczba_rekordow,
    (SELECT count(*) FROM public.households) AS liczba_gospodarstw,
    (to_regprocedure('public.delete_jewelry_category(uuid,uuid,uuid)') IS NOT NULL) AS funkcja_usuwania,
    (SELECT count(*) FROM pg_trigger t
      WHERE t.tgname IN ('jewelry_transactions_sync_change','jewelry_categories_sync_change')
      AND NOT t.tgisinternal AND t.tgenabled <> 'D') AS liczba_triggerow
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relname = 'jewelry_sync';
