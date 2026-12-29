-- Futuras actualizaciones (roadmap) que ven los usuarios en Ajustes > Próximamente.
-- Las gestiona el panel admin a través de la función admin-data (service role);
-- los usuarios autenticados solo leen las publicadas. Textos en español con
-- traducción inglesa opcional (si falta, se muestra la española).
CREATE TABLE IF NOT EXISTS public.roadmap_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL,
  title_en text,
  description text,
  description_en text,
  status text NOT NULL DEFAULT 'planned'
    CHECK (status IN ('planned', 'in_progress', 'beta', 'released')),
  sort_order integer NOT NULL DEFAULT 0,
  is_published boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.roadmap_items ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.roadmap_items FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.roadmap_items TO authenticated;
GRANT ALL ON public.roadmap_items TO service_role;

CREATE POLICY "Authenticated users can view published roadmap items"
  ON public.roadmap_items FOR SELECT TO authenticated
  USING (is_published = true);
