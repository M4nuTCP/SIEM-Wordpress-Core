import { createClient } from '@supabase/supabase-js';
import type { Database } from './types';
import { ENV_CONFIG } from '@/config/environment';

const SUPABASE_URL = ENV_CONFIG.SUPABASE_URL;
const SUPABASE_PUBLISHABLE_KEY = ENV_CONFIG.SUPABASE_ANON_KEY;

// Import the supabase client like this:
// import { supabase } from "@/integrations/supabase/client";

export const supabase = createClient<Database>(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  auth: {
    storage: localStorage,
    persistSession: true,
    autoRefreshToken: true,
    // PKCE: los enlaces de email (confirmación, recuperación) y el retorno de
    // Google traen un ?code= que solo se canjea con el verificador guardado en
    // ESTE navegador. Un #access_token=… que venga en la URL no abre sesión.
    flowType: 'pkce',
  }
});
