import { DEFAULT_TEMPLATE_CONFIG, DEFAULT_TEMPLATE_CONFIG_EN } from '../../../src/types/reportTemplate.ts';
import { calculateNextRun } from '../../../src/utils/reportSchedule.ts';

export interface ProcessReportAutomationsOptions {
  isManualRun: boolean;
  now?: string;
}

interface SiteValidationResult {
  valid: boolean;
  reason?: string;
  // site_ids que realmente existen y pertenecen a la org: los borrados se
  // filtran en vez de abortar toda la automatización.
  effectiveSiteIds?: string[];
}

// Defaults for the fields that the automation leaves empty, in the language of
// its template. {sitio}, {periodo} and {empresa} are the variable names.
const REPORT_TEXTS = {
  es: {
    site: 'sitio',
    company: 'Empresa',
    client: 'Cliente',
    filename: 'informe-seguridad-{sitio}-{periodo}',
    subject: 'Informe de seguridad WordPress - {sitio} - {periodo}',
    body: 'Adjuntamos el informe de seguridad.',
    tooLarge: 'El informe es demasiado grande para adjuntarlo. Puede descargarlo desde este enlace (válido 7 días):',
  },
  en: {
    site: 'site',
    company: 'Company',
    client: 'Client',
    filename: 'security-report-{sitio}-{periodo}',
    subject: 'WordPress security report - {sitio} - {periodo}',
    body: 'Please find the security report attached.',
    tooLarge: 'The report is too large to attach. You can download it from this link (valid for 7 days):',
  },
};

// Agency names of the default templates: replaced by the company of the template.
const DEFAULT_AGENCY_NAMES = [
  DEFAULT_TEMPLATE_CONFIG.cover.agencyName, DEFAULT_TEMPLATE_CONFIG.footer.brandName,
  DEFAULT_TEMPLATE_CONFIG_EN.cover.agencyName, DEFAULT_TEMPLATE_CONFIG_EN.footer.brandName,
];

function getAutomationNextRun(automation: any, baseDate: Date): string {
  return calculateNextRun(
    automation.frequency || 'monthly',
    automation.day_of_execution ?? 1,
    automation.hour_of_execution ?? 9,
    automation.minute_of_execution ?? 0,
    automation.timezone || 'UTC',
    baseDate,
  );
}

async function advanceAutomationRun(
  supabaseClient: any,
  automation: any,
  options: ProcessReportAutomationsOptions,
  now: string,
) {
  if (!automation?.id) return;

  if (options.isManualRun) {
    await supabaseClient
      .from('report_automations')
      .update({ last_run: now })
      .eq('id', automation.id);
    return;
  }

  const nextRun = getAutomationNextRun(automation, new Date(now));
  await supabaseClient
    .from('report_automations')
    .update({ last_run: now, next_run: nextRun })
    .eq('id', automation.id);
}

async function insertDeliveryLog(supabaseClient: any, payload: Record<string, unknown>) {
  try {
    const { error } = await supabaseClient.from('report_delivery_log').insert(payload);
    if (error) {
      console.error('[report-scheduler] Failed to insert delivery log:', error.message);
    }
  } catch (logError: any) {
    console.error('[report-scheduler] Delivery log insert threw:', logError?.message || logError);
  }
}

async function skipAutomation(
  supabaseClient: any,
  automation: any,
  options: ProcessReportAutomationsOptions,
  now: string,
  reason: string,
) {
  await advanceAutomationRun(supabaseClient, automation, options, now);

  if (automation?.organization_id) {
    await insertDeliveryLog(supabaseClient, {
      organization_id: automation.organization_id,
      automation_id: automation.id ?? null,
      report_name: automation.name || 'Report automation',
      report_format: automation.report_format || 'pdf',
      recipients: (automation.recipients || []).filter((recipient: string) => recipient.trim()),
      send_status: 'failed',
      error_message: `Automation skipped: ${reason}`,
      generation_params: {
        engine: 'report-scheduler',
        reason,
        skipped_at: now,
        manual: options.isManualRun,
      },
    });
  }

  return {
    id: automation?.id,
    name: automation?.name,
    status: 'skipped',
    reason,
  };
}

async function validateAutomationSites(
  supabaseClient: any,
  siteIds: string[],
  organizationId: string,
): Promise<SiteValidationResult> {
  if (siteIds.length === 0) {
    return { valid: true, effectiveSiteIds: [] };
  }

  const { data: sites, error: sitesError } = await supabaseClient
    .from('sites')
    .select('id, user_id')
    .in('id', siteIds);

  if (sitesError) {
    return { valid: false, reason: 'invalid_sites' };
  }

  // Un site borrado ya no existe en `sites`: se filtra y se sigue con los que
  // quedan, sin abortar la automatización.
  const existing = (sites || []) as { id: string; user_id: string | null }[];
  if (existing.length === 0) {
    return { valid: false, reason: 'no_remaining_sites' };
  }

  const siteUserIds = Array.from(new Set(existing.map((site) => site.user_id).filter(Boolean)));
  if (siteUserIds.length === 0) {
    return { valid: false, reason: 'invalid_site_owners' };
  }

  const { data: profiles, error: profilesError } = await supabaseClient
    .from('profiles')
    .select('user_id, organization_id')
    .in('user_id', siteUserIds);

  if (profilesError || !profiles) {
    return { valid: false, reason: 'invalid_site_owner_profiles' };
  }
  // Un owner sin perfil (usuario borrado) NO aborta la automatización: sus
  // sites simplemente quedan fuera del filtro de la org, igual que los sites
  // borrados.

  const orgOwnerIds = new Set(
    profiles
      .filter((profile: any) => profile.organization_id === organizationId)
      .map((profile: any) => profile.user_id),
  );
  const inScope = existing.filter((site) => site.user_id && orgOwnerIds.has(site.user_id)).map((site) => site.id);
  if (inScope.length === 0) {
    return { valid: false, reason: 'site_out_of_scope' };
  }
  return { valid: true, effectiveSiteIds: inScope };
}

export async function processReportAutomations(
  supabaseClient: any,
  automations: any[],
  options: ProcessReportAutomationsOptions,
) {
  const now = options.now || new Date().toISOString();
  const results = [];

  for (const automation of automations || []) {
    try {
      console.log(`Processing automation: ${automation.name}`);

      const orgId = automation.organization_id;
      if (!orgId || !automation.user_id || !automation.template_id) {
        console.error(`Skipping automation ${automation.id}: invalid ownership metadata`);
        results.push(await skipAutomation(supabaseClient, automation, options, now, 'invalid_ownership'));
        continue;
      }

      const template = automation.report_templates;
      if (!template || template.organization_id !== orgId) {
        console.error(`Skipping automation ${automation.id}: template missing or out of scope`);
        results.push(await skipAutomation(supabaseClient, automation, options, now, 'invalid_template'));
        continue;
      }

      const requestedSiteIds = automation.site_ids || [];
      const siteValidation = await validateAutomationSites(supabaseClient, requestedSiteIds, orgId);
      if (!siteValidation.valid) {
        console.error(`Skipping automation ${automation.id}: ${siteValidation.reason}`);
        results.push(await skipAutomation(supabaseClient, automation, options, now, siteValidation.reason || 'invalid_sites'));
        continue;
      }
      const siteIds = siteValidation.effectiveSiteIds ?? requestedSiteIds;
      if (siteIds.length < requestedSiteIds.length) {
        console.warn(`Automation ${automation.id}: ${requestedSiteIds.length - siteIds.length} site(s) borrados o fuera de la org, filtrados del informe`);
      }

      const nowDate = new Date(now);
      let startDate: Date;
      let endDate: Date;
      const periodType = automation.period_type || 'previous_month';
      switch (periodType) {
        case 'last_7_days': {
          endDate = new Date(nowDate);
          startDate = new Date(nowDate);
          startDate.setDate(nowDate.getDate() - 7);
          break;
        }
        case 'last_15_days': {
          endDate = new Date(nowDate);
          startDate = new Date(nowDate);
          startDate.setDate(nowDate.getDate() - 15);
          break;
        }
        case 'last_30_days': {
          endDate = new Date(nowDate);
          startDate = new Date(nowDate);
          startDate.setDate(nowDate.getDate() - 30);
          break;
        }
        case 'previous_week': {
          // Última semana natural completa L-D con límites a medianoche UTC:
          // determinista para cualquier día/hora de ejecución y alineada con
          // los agregados diarios (que van por día natural).
          const daysSinceMonday = (nowDate.getUTCDay() + 6) % 7; // L=0 ... D=6
          const mondayThisWeekMs = Date.UTC(nowDate.getUTCFullYear(), nowDate.getUTCMonth(), nowDate.getUTCDate()) - daysSinceMonday * 86400000;
          endDate = new Date(mondayThisWeekMs - 1); // domingo 23:59:59.999
          startDate = new Date(mondayThisWeekMs - 7 * 86400000); // lunes anterior 00:00
          break;
        }
        case 'previous_quarter': {
          const q = Math.floor(nowDate.getMonth() / 3);
          startDate = new Date(nowDate.getFullYear(), (q - 1) * 3, 1);
          endDate = new Date(nowDate.getFullYear(), q * 3, 0);
          break;
        }
        default: {
          startDate = new Date(nowDate.getFullYear(), nowDate.getMonth() - 1, 1);
          endDate = new Date(nowDate.getFullYear(), nowDate.getMonth(), 0);
        }
      }

      const fmtDate = (date: Date) => `${date.getDate()}/${String(date.getMonth() + 1).padStart(2, '0')}/${date.getFullYear()}`;
      const periodLabel = `${fmtDate(startDate)} - ${fmtDate(endDate)}`;

      const reportLanguage = template.language === 'en' ? 'en' : 'es';
      const texts = REPORT_TEXTS[reportLanguage];

      let allDomains = texts.site;
      if (siteIds.length > 0) {
        const { data: siteData } = await supabaseClient
          .from('sites')
          .select('domain')
          .in('id', siteIds);
        if (siteData?.length) {
          allDomains = siteData
            .map((site: any) => site.domain.replace(/^https?:\/\//i, '').replace(/\/+$/, ''))
            .join(', ');
        }
      }

      const filenameTemplate = automation.report_filename || texts.filename;
      const resolvedFilename = filenameTemplate
        .replace(/\{sitio\}/g, allDomains)
        .replace(/\{periodo\}/g, periodLabel)
        .replace(/\{empresa\}/g, template.company_name || texts.company);

      let templateConfig: any = null;
      if (template.sections && typeof template.sections === 'object' && 'cover' in template.sections && 'kpis' in template.sections) {
        templateConfig = template.sections;
        if (template.logo_url && !templateConfig.cover?.logo) {
          templateConfig.cover = { ...templateConfig.cover, logo: template.logo_url };
        }
        if (template.company_name && DEFAULT_AGENCY_NAMES.includes(templateConfig.cover?.agencyName)) {
          templateConfig.cover = { ...templateConfig.cover, agencyName: template.company_name };
        }
        if (template.company_name && DEFAULT_AGENCY_NAMES.includes(templateConfig.footer?.brandName)) {
          templateConfig.footer = { ...templateConfig.footer, brandName: template.company_name };
        }
        // La sección "updates" está en desarrollo: ReportGenerator la fuerza a
        // oculta en manuales; los automatizados deben hacer lo mismo.
        templateConfig = { ...templateConfig, updates: { ...(templateConfig.updates || {}), visible: false } };
      }

      const reportFormat = automation.report_format === 'html' ? 'html' : 'pdf';

      const reportResult = await supabaseClient.functions.invoke('render-report', {
        body: {
          user_id: automation.user_id,
          template_config: templateConfig,
          dateStart: startDate.toISOString(),
          dateEnd: endDate.toISOString(),
          siteIds: siteIds.length > 0 ? siteIds : undefined,
          clientName: template.company_name || texts.client,
          filename: resolvedFilename,
          language: reportLanguage,
          format: reportFormat,
        },
        headers: {
          Authorization: `Bearer ${Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')}`,
        },
      });

      if (reportResult.error) {
        throw new Error(`Report generation failed: ${reportResult.error.message}`);
      }

      // Avanzar next_run/last_run ANTES de enviar los emails. Si la función se
      // corta por timeout a mitad del bucle de destinatarios, el cron horario
      // no re-procesa la automatización ni reenvía a todos (idempotencia). El
      // resultado del envío se registra igual en el delivery_log más abajo.
      await advanceAutomationRun(supabaseClient, automation, options, now);

      const recipients = automation.recipients || [];
      let sendStatus = 'not_sent';
      let sentCount = 0;
      let failedCount = 0;
      let noSmtpReason: string | null = null;
      const failedRecipients: string[] = [];

      if (automation.email_enabled && recipients.length > 0) {
        let smtpConfig: any = null;

        if (automation.smtp_account_id) {
          const { data: smtpAccount } = await supabaseClient
            .from('smtp_accounts')
            .select('*')
            .eq('id', automation.smtp_account_id)
            .eq('organization_id', orgId)
            .maybeSingle();

          if (smtpAccount) {
            smtpConfig = {
              host: smtpAccount.host,
              port: smtpAccount.port,
              encryption: smtpAccount.encryption,
              username: smtpAccount.username,
              password: smtpAccount.password,
              from_email: smtpAccount.from_email,
              from_name: smtpAccount.from_name,
            };
          } else {
            console.log(`SMTP account ${automation.smtp_account_id} not found for automation ${automation.name}`);
          }
        }

        if (smtpConfig) {
          const reportContent = reportResult.data?.content;
          const fileName = resolvedFilename.replace(/[^a-zA-Z0-9\-_]/g, '-') + '.' + reportFormat;

          const emailSubject = (automation.email_subject || texts.subject)
            .replace(/\{sitio\}/g, allDomains)
            .replace(/\{periodo\}/g, periodLabel)
            .replace(/\{empresa\}/g, smtpConfig.from_name || template.company_name || texts.company);

          const emailBody = (automation.email_body || texts.body)
            .replace(/\{sitio\}/g, allDomains)
            .replace(/\{periodo\}/g, periodLabel)
            .replace(/\{empresa\}/g, smtpConfig.from_name || template.company_name || texts.company);

          let attachmentPayload: any = undefined;
          let downloadLinkText = '';
          const maxAttachmentSize = 4 * 1024 * 1024;

          if (reportContent && reportContent.length > maxAttachmentSize) {
            console.log(`PDF too large for attachment (${(reportContent.length / 1024 / 1024).toFixed(1)}MB), uploading to Storage...`);
            try {
              const binaryStr = atob(reportContent);
              const bytes = new Uint8Array(binaryStr.length);
              for (let i = 0; i < binaryStr.length; i++) {
                bytes[i] = binaryStr.charCodeAt(i);
              }

              const storagePath = `automated/${automation.id}/${Date.now()}-${fileName}`;
              const { error: uploadError } = await supabaseClient.storage
                .from('reports')
                .upload(storagePath, bytes, {
                  contentType: reportFormat === 'pdf' ? 'application/pdf' : 'text/html',
                  upsert: true,
                });

              if (uploadError) {
                console.error('Storage upload failed:', uploadError.message);
                attachmentPayload = {
                  content: reportContent,
                  filename: fileName,
                  contentType: reportFormat === 'pdf' ? 'application/pdf' : 'text/html',
                };
              } else {
                const { data: signedData } = await supabaseClient.storage
                  .from('reports')
                  .createSignedUrl(storagePath, 7 * 24 * 60 * 60);

                if (signedData?.signedUrl) {
                  downloadLinkText = `\n\n${texts.tooLarge}\n${signedData.signedUrl}`;
                  console.log('PDF uploaded to Storage, download link generated');
                } else {
                  attachmentPayload = {
                    content: reportContent,
                    filename: fileName,
                    contentType: reportFormat === 'pdf' ? 'application/pdf' : 'text/html',
                  };
                }
              }
            } catch (storageErr: any) {
              console.error('Storage upload error:', storageErr.message);
              attachmentPayload = {
                content: reportContent,
                filename: fileName,
                contentType: reportFormat === 'pdf' ? 'application/pdf' : 'text/html',
              };
            }
          } else if (reportContent) {
            attachmentPayload = {
              content: reportContent,
              filename: fileName,
              contentType: reportFormat === 'pdf' ? 'application/pdf' : 'text/html',
            };
          }

          for (const recipient of recipients) {
            if (!recipient.trim()) continue;
            try {
              const emailResult = await supabaseClient.functions.invoke('test-smtp', {
                body: {
                  host: smtpConfig.host,
                  port: smtpConfig.port,
                  encryption: smtpConfig.encryption || 'tls',
                  username: smtpConfig.username,
                  password: smtpConfig.password,
                  from_email: smtpConfig.from_email,
                  from_name: smtpConfig.from_name,
                  test_recipient: recipient.trim(),
                  organization_id: orgId,
                  test_subject: emailSubject,
                  test_body: emailBody + downloadLinkText,
                  language: reportLanguage,
                  attachment: attachmentPayload,
                },
              });

              if (emailResult.error) {
                throw new Error(emailResult.error.message);
              }

              console.log(`Email sent to ${recipient}`);
              sentCount++;
            } catch (emailErr: any) {
              console.error(`Failed to send email to ${recipient}:`, emailErr.message);
              failedCount++;
              failedRecipients.push(recipient.trim());
            }
          }

          const totalRecipients = recipients.filter((recipient: string) => recipient.trim()).length;
          if (sentCount === totalRecipients) {
            sendStatus = 'sent';
          } else if (sentCount > 0) {
            sendStatus = 'partial';
          } else {
            sendStatus = 'failed';
          }
        } else {
          console.log(`No SMTP config available for automation ${automation.name}`);
          sendStatus = 'failed';
          noSmtpReason = 'No valid SMTP account configured for this automation';
        }
      }

      // (next_run/last_run ya se avanzó antes del envío, para idempotencia.)

      const errorMsg = noSmtpReason
        ? noSmtpReason
        : failedRecipients.length > 0
          ? `Delivery failed to: ${failedRecipients.join(', ')}`
          : null;

      const generationParams = {
        engine: 'render-report',
        format: reportFormat,
        language: reportLanguage,
        dateRange: { start: startDate.toISOString(), end: endDate.toISOString() },
        sites: siteIds,
        template_config: templateConfig,
        reportName: resolvedFilename,
        user_id: automation.user_id,
      };

      await insertDeliveryLog(supabaseClient, {
        organization_id: orgId,
        automation_id: automation.id,
        report_name: resolvedFilename,
        report_format: reportFormat,
        period_start: startDate.toISOString(),
        period_end: endDate.toISOString(),
        sites_filter: siteIds.length > 0 ? siteIds : null,
        recipients: recipients.filter((recipient: string) => recipient.trim()),
        send_status: sendStatus,
        error_message: errorMsg,
        generation_params: generationParams,
      });

      results.push({
        id: automation.id,
        name: automation.name,
        status: 'success',
        send_status: sendStatus,
        sent: sentCount,
        failed: failedCount,
      });
    } catch (reportError: any) {
      console.error(`Failed to process automation ${automation.name}:`, reportError);

      await advanceAutomationRun(supabaseClient, automation, options, now);

      if (automation?.organization_id) {
        await insertDeliveryLog(supabaseClient, {
          organization_id: automation.organization_id,
          automation_id: automation.id ?? null,
          report_name: automation.name || 'Report automation',
          report_format: automation.report_format || 'pdf',
          sites_filter: automation.site_ids?.length > 0 ? automation.site_ids : null,
          recipients: (automation.recipients || []).filter((recipient: string) => recipient.trim()),
          send_status: 'failed',
          error_message: reportError.message || 'Unknown error while processing the automation',
          generation_params: {
            engine: 'report-scheduler',
            failed_at: now,
            manual: options.isManualRun,
            error: reportError.message || String(reportError),
          },
        });
      }

      results.push({
        id: automation.id,
        name: automation.name,
        status: 'failed',
        error: 'The report could not be generated or sent',
      });
    }
  }

  return results;
}
