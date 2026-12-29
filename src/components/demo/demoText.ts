// The sample data of the demo is written in English. This gives the Spanish text
// of the short labels that the demo shows as they are.
const ES: Record<string, string> = {
  'Weekly report - All domains': 'Informe semanal - Todos los dominios',
  'Monthly report - Creative Agency': 'Informe mensual - Agencia creativa',
  'Critical alerts - Daily': 'Alertas críticas - Diario',
  'Weekly report': 'Informe semanal',
  'Monthly report - Oct': 'Informe mensual - Oct',
  'Critical alerts': 'Alertas críticas',
  'Executive report': 'Informe ejecutivo',
  'Full technical report': 'Informe técnico completo',
  'Alert summary': 'Resumen de alertas',
  'Compliance report': 'Informe de cumplimiento',
  Weekly: 'Semanal',
  Monthly: 'Mensual',
  Daily: 'Diario',
  'Monday 09:00': 'Lunes 09:00',
  '1 Nov 08:00': '1 nov 08:00',
  'Tomorrow 07:00': 'Mañana 07:00',
  Executive: 'Ejecutivo',
  Technical: 'Técnico',
  Alerts: 'Alertas',
  Custom: 'Personalizada',
  '4 Nov': '4 nov',
  '14 Oct': '14 oct',
  '21 Oct': '21 oct',
  '27 Oct': '27 oct',
  '28 Oct': '28 oct',
  Permanent: 'Permanente',
  Expired: 'Caducado',
  'Main office': 'Oficina principal',
  'Corporate VPN': 'VPN corporativa',
  'Staging server': 'Servidor de pruebas',
  'CTO home': 'Casa del CTO',
  All: 'Todos',
};

export const demoText = (text: string, language: string): string =>
  language === 'es' ? ES[text] ?? text : text;
