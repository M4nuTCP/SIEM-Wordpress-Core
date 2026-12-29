import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "npm:@supabase/supabase-js@2.106.1";
import { getUserEnforcingMfa } from '../_shared/mfa-assurance.ts';

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

// Borra un informe del historial Y su fichero de Storage. El usuario no tiene
// permiso DELETE en el bucket `reports` (solo lectura de lo suyo), así que el
// borrado directo desde el cliente dejaría el fichero huérfano.
serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const authHeader = req.headers.get("Authorization") || "";
    const token = authHeader.replace(/^Bearer\s+/i, "");

    // Cliente con el JWT del usuario: la RLS de report_history decide qué puede
    // ver/borrar (propias o de su organización).
    const authClient = createClient(
      Deno.env.get("SUPABASE_URL") ?? "",
      Deno.env.get("SUPABASE_ANON_KEY") ?? "",
      { global: { headers: { Authorization: authHeader } }, auth: { persistSession: false } },
    );

    const { data: { user } } = await getUserEnforcingMfa(authClient, req, token);
    if (!user) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const { reportId } = await req.json();
    if (!reportId || typeof reportId !== "string") {
      return new Response(JSON.stringify({ error: "reportId is required" }), {
        status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Borrar PRIMERO la fila con el cliente del usuario (la RLS de DELETE es la
    // autorización real; el SELECT de lectura es más laxo dentro de la org).
    // .select() devuelve las filas borradas: 0 filas = sin permiso o inexistente.
    const { data: deletedRows, error: deleteError } = await authClient
      .from("report_history")
      .delete()
      .eq("id", reportId)
      .select("id, user_id, download_url");

    if (deleteError) {
      console.error("[DELETE-REPORT] Delete failed:", deleteError);
      return new Response(JSON.stringify({ error: "Could not delete the report" }), {
        status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    const report = deletedRows?.[0];
    if (!report) {
      return new Response(JSON.stringify({ error: "Report not found or access denied" }), {
        status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Borrar el fichero de Storage solo si download_url es un path del bucket
    // (no una URL externa http) Y pertenece al dueño de la fila: los paths de
    // informes SIEM son siempre `${user_id}/...`. Sin este check, una fila
    // propia con download_url manipulado podría borrar ficheros ajenos.
    const downloadUrl: string | null = report.download_url;
    const ownsPath = typeof downloadUrl === "string" &&
      report.user_id && downloadUrl.startsWith(`${report.user_id}/`) &&
      !downloadUrl.includes("..");
    if (downloadUrl && !/^https?:\/\//i.test(downloadUrl)) {
      if (!ownsPath) {
        console.warn("[DELETE-REPORT] download_url fuera del prefijo del dueño; no se toca Storage:", downloadUrl);
      } else {
        const serviceClient = createClient(
          Deno.env.get("SUPABASE_URL") ?? "",
          Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
          { auth: { persistSession: false } },
        );
        const { error: removeError } = await serviceClient.storage.from("reports").remove([downloadUrl]);
        if (removeError) {
          // La fila ya está borrada; el fichero huérfano se loguea y se limpia a mano.
          console.error("[DELETE-REPORT] Storage remove failed:", removeError.message);
        }
      }
    }

    return new Response(JSON.stringify({ success: true }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (error: any) {
    console.error("[DELETE-REPORT] Error:", error);
    return new Response(JSON.stringify({ error: "Could not delete the report" }), {
      status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
