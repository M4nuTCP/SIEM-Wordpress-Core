-- La policy sites_select evalúa por FILA un EXISTS con join profiles×profiles para
-- resolver "misma organización". Denormalizamos la org del dueño en sites para que la
-- policy sea una comparación de columna contra InitPlan.
-- La org de un usuario cambia muy raramente; los triggers cubren ambos caminos.

ALTER TABLE public.sites ADD COLUMN IF NOT EXISTS organization_id uuid
  REFERENCES public.organizations(id) ON DELETE SET NULL;

-- Backfill desde profiles (org actual del dueño del sitio)
UPDATE public.sites s SET organization_id = p.organization_id
FROM public.profiles p
WHERE p.user_id = s.user_id
  AND p.organization_id IS DISTINCT FROM s.organization_id;

-- Autorrelleno al crear sitios (register-site usa service role y no manda la columna)
CREATE OR REPLACE FUNCTION public.sites_set_org_id() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.organization_id IS NULL THEN
    SELECT organization_id INTO NEW.organization_id
    FROM public.profiles WHERE user_id = NEW.user_id LIMIT 1;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS tg_sites_set_org_id ON public.sites;
CREATE TRIGGER tg_sites_set_org_id BEFORE INSERT ON public.sites
  FOR EACH ROW EXECUTE FUNCTION public.sites_set_org_id();

-- Sincronización cuando un usuario entra/sale de una organización (evento raro)
CREATE OR REPLACE FUNCTION public.sync_sites_org_id() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE public.sites SET organization_id = NEW.organization_id
  WHERE user_id = NEW.user_id
    AND organization_id IS DISTINCT FROM NEW.organization_id;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS tg_profiles_sync_sites_org ON public.profiles;
CREATE TRIGGER tg_profiles_sync_sites_org AFTER UPDATE OF organization_id ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_sites_org_id();;
