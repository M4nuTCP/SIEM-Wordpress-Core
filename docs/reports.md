# Reports and notifications

How to generate reports, send them on a schedule, and receive an e-mail when an alert arrives.

- [Reports](#reports)
- [Scheduled reports](#scheduled-reports)
- [Notification rules](#notification-rules)
- [Time zone](#time-zone)

## Reports

**Reports** has four tabs:

| Tab | Purpose |
|---|---|
| **Automation** | Reports that are sent on a schedule |
| **Templates** | Appearance and contents of the reports |
| **Generate** | A report now, and the list of saved reports |
| **Deliveries** | What was sent, to which site and with what result |

### Templates

Every report uses a template. It defines:

- Company name, logo (PNG, JPG or SVG, up to 2 MB), cover colour and titles.
- Language: Spanish or English.
- Sections: which ones appear and in what order. A preview with sample data shows the result.
- Footer text.
- **White-label.** On by default: the report carries only your brand. If you turn it off, the cover and the footer say "Powered by SIEM WordPress".

### Generate a report

Choose a template, the sites, the period (last 7 days, last 30 days, last three months or two dates) and the format, PDF or HTML. The name is optional.

- **Generate** downloads the report.
- **Generate & save** also adds it to **Saved reports**. Downloading it from there builds it again.

### How blocks and resolved alerts are counted

- **Alerts with a recorded block** counts only the alerts that carry explicit evidence of a block. A 404 answer, or an address that is on the block list, is not evidence.
- **Resolved alerts** counts the alerts that someone, or an automatic rule, marked as resolved. It says nothing about whether the request was blocked.
- The number of blocks is not a number of attackers.
- The text of each alert says whether it is a possible attack or only an ambiguous pattern, and what evidence there is.

Conclusions in a template can use variables such as `{numero_alertas}`, `{ips_bloqueadas}`, `{ataques_bloqueados}` and `{alertas_resueltas}`.

## Scheduled reports

Reports and notifications are sent through your own SMTP accounts. Add at least one in **Settings → Email**; the panel tests the connection before saving it.

### Create an automation

In **Reports → Automation**, click **New automation** and set:

1. **Name**, **template**, **sites** and **format** (PDF or HTML).
2. **File name.** It accepts `{sitio}` (site), `{periodo}` (period) and `{empresa}` (company).
3. **Schedule.** Weekly on a day of the week, or monthly or quarterly on a day from 1 to 28, and the hour.
4. **Data period.** The last 7, 15 or 30 days, or the previous week, month or quarter.
5. **E-mail.** SMTP account, recipients, subject and body, with the same three variables.

**Preview** shows the e-mail, and **Test send** sends a real report to the address you choose.

### Create many at once

**Bulk create** asks for the common settings first and for the sites afterwards, with a recipient for each one. It creates one automation per site. A site without a recipient gets its automation, but nothing is sent until you add one.

### Manage them

Each automation can be paused, edited, deleted or sent now, and shows its last and next delivery. The backend looks for due reports every 15 minutes; see [Scheduled jobs](self-hosting.md#scheduled-jobs).

**Deliveries** shows the result per site and a history that can be filtered and downloaded. The tab shows a red badge while the last delivery of an active automation has failed.

## Notification rules

A rule sends an e-mail as soon as an alert matches it. Open **Security settings → Notifications** and click **New rule**.

| Field | Notes |
|---|---|
| Sites | Empty means all of them |
| Severities | Empty means all of them |
| SMTP account and recipients | One rule, one account |
| Subject and body | Accept the variables below |

`{dominio}` (site), `{severidad}` (severity), `{tipo}` (type), `{descripcion}` (description), `{ip}`, `{usuario}` (user), `{pais}` (country), `{ruta}` (path), `{remediacion}` (advice), `{intentos}` (attempts), `{wordpress}` (version) and `{fecha}` (date).

You can preview the e-mail, send a test, and switch each rule on or off.

## Time zone

Scheduled reports run on the hour in the `Europe/Madrid` time zone, and `{fecha}` in the notification e-mails uses the same one. The panel has no selector for it.

To send reports in your own time zone, change the `timezone` column of the automations in the database to another [IANA name](https://www.iana.org/time-zones):

```sql
UPDATE public.report_automations SET timezone = 'America/New_York';
```

Only time zones with a whole-hour offset are supported. The panel writes `Europe/Madrid` in every new automation, so run the statement again after creating more. It takes effect the next time each delivery is calculated.
