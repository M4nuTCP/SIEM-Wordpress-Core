// Paleta de severidades de la tabla de alertas.
export const getSeverityColor = (severity: string) => {
  switch (severity) {
    case 'critical':
      return 'bg-slate-800/10 text-slate-800 border-slate-800/20 dark:bg-white/10 dark:text-white dark:border-white/20';
    case 'high':
      return 'bg-red-600/10 text-red-600 border-red-600/20';
    case 'medium':
      return 'bg-orange-500/10 text-orange-600 border-orange-500/20';
    case 'low':
      return 'bg-yellow-500/10 text-yellow-600 border-yellow-500/20';
    default:
      return 'bg-muted text-muted-foreground border-border';
  }
};
