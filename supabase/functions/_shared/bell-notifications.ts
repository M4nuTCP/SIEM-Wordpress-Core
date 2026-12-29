// Notificaciones in-app (campana del panel) generadas en servidor.
//
// Se invoca al crear alertas critical/high y escribe en user_notifications para
// todos los miembros de la organización del sitio. El frontend solo las lee.
//
// Dedupe: una fila por (user_id, 'alert', site_id_event_type). El índice único
// parcial idx_user_notifications_no_dupes no es inferible vía ON CONFLICT de
// PostgREST, así que se hace UPDATE-luego-INSERT tolerando el 23505 de carreras.

const SEVERITY_LABELS: Record<string, string> = {
  critical: 'Critical',
  high: 'High',
};

export async function createBellNotifications(supabase: any, alert: any): Promise<void> {
  try {
    if (!alert?.site_id || !alert?.event_type) return;
    if (!['critical', 'high'].includes(alert.severity)) return;

    const { data: site } = await supabase
      .from('sites')
      .select('user_id, is_demo')
      .eq('id', alert.site_id)
      .maybeSingle();
    if (!site?.user_id || site.is_demo) return;

    const { data: profile } = await supabase
      .from('profiles')
      .select('organization_id')
      .eq('user_id', site.user_id)
      .maybeSingle();

    let userIds: string[] = [site.user_id];
    if (profile?.organization_id) {
      const { data: members } = await supabase
        .from('profiles')
        .select('user_id')
        .eq('organization_id', profile.organization_id);
      if (members?.length) {
        userIds = members.map((m: any) => m.user_id);
      }
    }
    if (userIds.length === 0) return;

    const severityLabel = SEVERITY_LABELS[alert.severity] || alert.severity;
    const referenceId = `${alert.site_id}_${alert.event_type}`;
    const nowIso = new Date().toISOString();
    const title = alert.summary || 'Security alert';
    const description = alert.domain
      ? `${severityLabel} severity · ${alert.domain}`
      : `${severityLabel} severity`;

    // Reabre (is_read=false) las existentes de este sitio+tipo y refresca texto/fecha.
    const { data: updated } = await supabase
      .from('user_notifications')
      .update({ title, description, is_read: false, created_at: nowIso })
      .in('user_id', userIds)
      .eq('notification_type', 'alert')
      .eq('reference_id', referenceId)
      .select('user_id');

    const alreadyNotified = new Set((updated || []).map((row: any) => row.user_id));
    const rows = userIds
      .filter((userId) => !alreadyNotified.has(userId))
      .map((userId) => ({
        user_id: userId,
        notification_type: 'alert',
        title,
        description,
        reference_id: referenceId,
        is_read: false,
        created_at: nowIso,
      }));

    if (rows.length > 0) {
      const { error: insertError } = await supabase.from('user_notifications').insert(rows);
      if (insertError && insertError.code !== '23505' && !String(insertError.message || '').includes('duplicate key')) {
        console.warn('[bell-notifications] Insert failed:', insertError.message);
      }
    }
  } catch (err: any) {
    console.warn('[bell-notifications] Failed:', err?.message || err);
  }
}
