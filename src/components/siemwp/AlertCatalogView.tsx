import { useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Shield, MagnifyingGlass as Search, BookOpen, CaretDown as ChevronDown, CaretRight as ChevronRight, Copy, ArrowSquareOut as ExternalLink, Warning as AlertTriangle, Terminal, FileText, Globe, WarningOctagon as AlertOctagon, WarningCircle as AlertCircle, Info } from "@phosphor-icons/react";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { SOC_ALERT_CATALOG, SEVERITY_COLORS, SEVERITY_LABELS, type Severity } from "@/data/socAlertCatalog";
import { useToast } from "@/hooks/use-toast";
import { useLanguage } from '@/contexts/LanguageContext';
import { openExternal } from "@/lib/openExternal";
import { docsPage } from "@/lib/links";
export const AlertCatalogView = () => {
  const {
    toast
  } = useToast();
  const { t, language } = useLanguage();
  const [searchTerm, setSearchTerm] = useState("");
  const [severityFilter, setSeverityFilter] = useState<string>("all");
  const [expandedAlerts, setExpandedAlerts] = useState<Set<string>>(new Set());
  const getSeverityIcon = (severity: Severity) => {
    const iconMap = {
      critical: AlertTriangle,
      high: AlertOctagon,
      medium: AlertCircle,
      low: Info,
      info: Info
    };
    return iconMap[severity];
  };
  const toggleAlert = (alertId: string) => {
    const newExpanded = new Set(expandedAlerts);
    if (newExpanded.has(alertId)) {
      newExpanded.delete(alertId);
    } else {
      newExpanded.add(alertId);
    }
    setExpandedAlerts(newExpanded);
  };
  const filteredAlerts = Object.entries(SOC_ALERT_CATALOG).filter(([alertId, alert]) => {
    const searchLower = searchTerm.toLowerCase();
    const matchesSearch = alert.name.toLowerCase().includes(searchLower) || alert.category.toLowerCase().includes(searchLower) || alert.mitre.some(m => m.name.toLowerCase().includes(searchLower)) || alertId.toLowerCase().includes(searchLower);
    const alertSeverities = Object.keys(alert.severityLevels) as Severity[];
    const matchesSeverity = !severityFilter || severityFilter === "all" || alertSeverities.includes(severityFilter as Severity);
    return matchesSearch && matchesSeverity;
  });
  const getSeverityCount = (severity: string) => {
    return Object.values(SOC_ALERT_CATALOG).filter(alert => Object.keys(alert.severityLevels).includes(severity)).length;
  };
  const copyToClipboard = (text: string, description: string) => {
    navigator.clipboard.writeText(text);
    toast({
      title: t('acv.copied_clipboard'),
      description
    });
  };
  return <div className="space-y-6">
      {/* Header */}
      

      {/* Summary Cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        {(['critical', 'high', 'medium', 'low'] as const).map(severity => <Card key={severity} className="cursor-pointer hover:bg-muted/50 transition-colors" onClick={() => setSeverityFilter(severityFilter === severity ? "all" : severity)}>
            <CardContent className="p-4">
              <div className="flex items-center justify-between">
                  <div>
                    <div className="flex items-center gap-2">
                      {(() => {
                  const IconComponent = getSeverityIcon(severity);
                  return <IconComponent className="h-4 w-4" />;
                })()}
                      <span className="font-medium">{SEVERITY_LABELS[severity]}</span>
                    </div>
                    <p className="text-2xl font-bold text-muted-foreground">
                      {getSeverityCount(severity)}
                    </p>
                  </div>
                <Badge className={SEVERITY_COLORS[severity]} variant="outline">
                  {getSeverityCount(severity)}
                </Badge>
              </div>
            </CardContent>
          </Card>)}
      </div>

      {/* Filters and Actions */}
      <Card>
        <CardContent className="p-4">
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-4 flex-1">
              <div className="relative flex-1 max-w-sm">
                <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
                <Input placeholder={t("acv.search_alerts")} value={searchTerm} onChange={e => setSearchTerm(e.target.value)} className="pl-9" />
              </div>
              
              <Select value={severityFilter} onValueChange={setSeverityFilter}>
                <SelectTrigger className="w-[140px]">
                  <SelectValue placeholder={t("acv.severity")} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">{t("acv.all")}</SelectItem>
                  <SelectItem value="critical">{t("acv.critical")}</SelectItem>
                  <SelectItem value="high">{t("acv.high")}</SelectItem>
                  <SelectItem value="medium">{t("acv.medium")}</SelectItem>
                  <SelectItem value="low">{t("acv.low")}</SelectItem>
                  <SelectItem value="info">{t("acv.info")}</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="flex items-center gap-2">
              <Button variant="outline" size="sm" onClick={() => setExpandedAlerts(new Set())}>
                {t('acv.collapse_all')}
              </Button>
              <Button variant="outline" size="sm" onClick={() => setExpandedAlerts(new Set(Object.keys(SOC_ALERT_CATALOG)))}>
                {t('acv.expand_all')}
              </Button>
              <Button variant="default" size="sm" asChild>
                <a href={docsPage('alerts/index', language)} target="_blank" rel="noopener noreferrer">
                  <BookOpen className="h-4 w-4 mr-1.5" />
                  {t('acv.official_docs')}
                </a>
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Alert List */}
      <div className="space-y-3">
        {filteredAlerts.length === 0 ? <Card>
            <CardContent className="p-8 text-center">
              <Search className="h-12 w-12 text-muted-foreground mx-auto mb-4" />
              <h3 className="text-lg font-medium mb-2">{t("acv.no_alerts_found")}</h3>
              <p className="text-muted-foreground">
                {t('acv.adjust_filters')}
              </p>
            </CardContent>
          </Card> : filteredAlerts.map(([alertId, alert]) => {
        const isExpanded = expandedAlerts.has(alertId);
        const primarySeverity = Object.keys(alert.severityLevels)[0] as Severity;
        return <Card key={alertId} className="overflow-hidden">
                <Collapsible open={isExpanded} onOpenChange={() => toggleAlert(alertId)}>
                  <CollapsibleTrigger asChild>
                    <div className="p-4 cursor-pointer hover:bg-muted/50 transition-colors">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-4 flex-1">
                          <div className="flex items-center gap-2">
                            {isExpanded ? <ChevronDown className="h-4 w-4 text-muted-foreground" /> : <ChevronRight className="h-4 w-4 text-muted-foreground" />}
                            <span className="text-lg">{(() => {
                          const IconComponent = getSeverityIcon(primarySeverity);
                          return <IconComponent className="h-4 w-4" />;
                        })()}</span>
                          </div>
                          
                          <div className="flex-1">
                            <div className="flex items-center gap-3 mb-2">
                              <h3 className="font-semibold text-lg">{alert.name}</h3>
                              <Badge className={`${SEVERITY_COLORS[primarySeverity]} text-xs`} variant="outline">
                                {SEVERITY_LABELS[primarySeverity]}
                              </Badge>
                            </div>
                            
                            <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
                              <span className="font-medium">{alert.category}</span>
                              <span>•</span>
                              <span className="font-mono text-xs">{alert.file}</span>
                              <span>•</span>
                              <div className="flex items-center gap-1">
                                {alert.mitre.map((technique, i) => <Badge key={i} variant="secondary" className="text-xs">
                                    {technique.id}
                                  </Badge>)}
                              </div>
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                  </CollapsibleTrigger>

                  <CollapsibleContent>
                    <div className="px-4 pb-4 space-y-4">
                      <div className="border-t pt-4">
                        
                        {/* MITRE ATT&CK Info */}
                        <div className="bg-red-50 dark:bg-red-950/20 rounded-lg p-4 mb-4">
                          <div className="flex items-center gap-2 mb-3">
                            <AlertTriangle className="h-4 w-4 text-red-600 dark:text-red-400" />
                            <Label className="font-semibold text-red-800 dark:text-red-300">MITRE ATT&CK Framework</Label>
                          </div>
                          <div className="space-y-2">
                            {alert.mitre.map((technique, i) => <div key={i} className="flex items-center justify-between">
                                <div>
                                  <span className="font-mono text-sm font-semibold">{technique.id}</span>
                                  <span className="ml-2 text-sm">{technique.name}</span>
                                </div>
                                <Button variant="ghost" size="sm" onClick={() => openExternal(technique.url)} className="h-6 w-6 p-0">
                                  <ExternalLink className="h-3 w-3" />
                                </Button>
                              </div>)}
                          </div>
                        </div>

                        {/* Severidad/Criticidad */}
                        <div className="bg-muted/30 rounded-lg p-4 mb-4">
                          <div className="flex items-center gap-2 mb-3">
                            <Shield className="h-4 w-4 text-primary" />
                            <Label className="font-semibold">{t("acv.severity_criticality")}</Label>
                          </div>
                          <div className="space-y-2">
                            {Object.entries(alert.severityLevels).map(([severity, description]) => <div key={severity} className="flex items-start gap-2">
                                <Badge className={`${SEVERITY_COLORS[severity as Severity]} text-xs`} variant="outline">
                                  {SEVERITY_LABELS[severity as Severity]}
                                </Badge>
                                <span className="text-sm flex-1">{description}</span>
                              </div>)}
                          </div>
                        </div>

                        {/* Por qué es maliciosa */}
                        <div className="bg-orange-50 dark:bg-orange-950/20 rounded-lg p-4 mb-4">
                          <div className="flex items-center gap-2 mb-3">
                            <AlertTriangle className="h-4 w-4 text-orange-600 dark:text-orange-400" />
                            <Label className="font-semibold text-orange-800 dark:text-orange-300">{t("acv.why_malicious")}</Label>
                          </div>
                          <ul className="space-y-1">
                            {alert.maliciousReasons.map((reason, i) => <li key={i} className="text-sm flex items-start gap-2">
                                <span className="text-orange-600 dark:text-orange-400 mt-0.5">•</span>
                                <span>{reason}</span>
                              </li>)}
                          </ul>
                        </div>

                        {/* Condiciones de activación */}
                        <div className="bg-blue-50 dark:bg-blue-950/20 rounded-lg p-4 mb-4">
                          <div className="flex items-center gap-2 mb-3">
                            <Terminal className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                            <Label className="font-semibold text-blue-800 dark:text-blue-300">{t("acv.when_alert_fires")}</Label>
                          </div>
                          <ul className="space-y-1">
                            {alert.triggerConditions.map((condition, i) => <li key={i} className="text-sm flex items-start gap-2">
                                <span className="text-blue-600 dark:text-blue-400 mt-0.5">•</span>
                                <span>{condition}</span>
                              </li>)}
                          </ul>
                        </div>

                        {/* Indicadores técnicos/IOCs */}
                        <div className="bg-primary/5 dark:bg-primary/10 rounded-lg p-4 mb-4">
                          <div className="flex items-start justify-between gap-2 mb-3">
                            <div className="flex items-center gap-2">
                              <Terminal className="h-4 w-4 text-primary dark:text-primary/80" />
                              <Label className="font-semibold text-primary dark:text-primary/80">{t("acv.technical_iocs")}</Label>
                            </div>
                            <Button variant="ghost" size="sm" onClick={() => copyToClipboard(alert.technicalIndicators.map(ioc => `${ioc.type}: ${ioc.pattern}`).join('\n'), t("acv.iocs_copied"))} className="h-6 w-6 p-0">
                              <Copy className="h-3 w-3" />
                            </Button>
                          </div>
                          <div className="space-y-2">
                            {alert.technicalIndicators.map((ioc, i) => <div key={i} className="border rounded p-3 bg-background/50">
                                <div className="flex items-center gap-2 mb-1">
                                  <Badge variant="secondary" className="text-xs">
                                    {ioc.type}
                                  </Badge>
                                  <span className="text-xs text-muted-foreground">{ioc.description}</span>
                                </div>
                                <code className="text-xs bg-muted px-2 py-1 rounded block mt-1 font-mono">
                                  {ioc.pattern}
                                </code>
                              </div>)}
                          </div>
                        </div>

                        {/* Falsos positivos */}
                        <div className="bg-green-50 dark:bg-green-950/20 rounded-lg p-4 mb-4">
                          <div className="flex items-center gap-2 mb-3">
                            <BookOpen className="h-4 w-4 text-green-600 dark:text-green-400" />
                            <Label className="font-semibold text-green-800 dark:text-green-300">{t("acv.false_positives")}</Label>
                          </div>
                          <ul className="space-y-1">
                            {alert.falsePositives.map((fp, i) => <li key={i} className="text-sm flex items-start gap-2">
                                <span className="text-green-600 dark:text-green-400 mt-0.5">•</span>
                                <span>{fp}</span>
                              </li>)}
                          </ul>
                        </div>

                        {/* Pasos de investigación */}
                        <div className="bg-cyan-50 dark:bg-cyan-950/20 rounded-lg p-4 mb-4">
                          <div className="flex items-start justify-between gap-2 mb-3">
                            <div className="flex items-center gap-2">
                              <Search className="h-4 w-4 text-cyan-600 dark:text-cyan-400" />
                              <Label className="font-semibold text-cyan-800 dark:text-cyan-300">{t("acv.investigation_steps")}</Label>
                            </div>
                            <Button variant="ghost" size="sm" onClick={() => copyToClipboard(alert.investigationSteps.join('\n'), t("acv.investigation_copied"))} className="h-6 w-6 p-0">
                              <Copy className="h-3 w-3" />
                            </Button>
                          </div>
                          <ol className="space-y-2">
                            {alert.investigationSteps.map((step, i) => <li key={i} className="text-sm flex items-start gap-2">
                                <span className="text-cyan-600 dark:text-cyan-400 font-semibold min-w-[1.5rem]">{i + 1}.</span>
                                <span>{step}</span>
                              </li>)}
                          </ol>
                        </div>

                        {/* Mitigaciones */}
                        <div className="bg-red-50 dark:bg-red-950/20 rounded-lg p-4 mb-4">
                          <div className="flex items-center gap-2 mb-3">
                            <Shield className="h-4 w-4 text-red-600 dark:text-red-400" />
                            <Label className="font-semibold text-red-800 dark:text-red-300">{t("acv.recommended_mitigations")}</Label>
                          </div>
                          
                          <div className="grid md:grid-cols-2 gap-4">
                            <div>
                              <h4 className="font-semibold text-sm text-red-700 dark:text-red-300 mb-2">{t("acv.immediate")}</h4>
                              <ul className="space-y-1">
                                {alert.mitigations.immediate.map((action, i) => <li key={i} className="text-sm flex items-start gap-2">
                                    <span className="text-red-600 dark:text-red-400 mt-0.5">🚨</span>
                                    <span>{action}</span>
                                  </li>)}
                              </ul>
                            </div>
                            
                            <div>
                              <h4 className="font-semibold text-sm text-red-700 dark:text-red-300 mb-2">{t('acv.preventive')}</h4>
                              <ul className="space-y-1">
                                {alert.mitigations.preventive.map((action, i) => <li key={i} className="text-sm flex items-start gap-2">
                                    <span className="text-red-600 dark:text-red-400 mt-0.5">🛡️</span>
                                    <span>{action}</span>
                                  </li>)}
                              </ul>
                            </div>
                          </div>
                        </div>

                        {/* Tiempo de retención */}
                        <div className="bg-slate-50 dark:bg-slate-950/20 rounded-lg p-4 mb-4">
                          <div className="flex items-center gap-2 mb-2">
                            <FileText className="h-4 w-4 text-slate-600 dark:text-slate-400" />
                            <Label className="font-semibold text-slate-800 dark:text-slate-300">{t('acv.retention_title')}</Label>
                          </div>
                          <p className="text-sm text-slate-700 dark:text-slate-300">{alert.retentionRecommended}</p>
                        </div>

                        {/* Referencias */}
                        <div className="bg-indigo-50 dark:bg-indigo-950/20 rounded-lg p-4">
                          <div className="flex items-center gap-2 mb-3">
                            <Globe className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
                            <Label className="font-semibold text-indigo-800 dark:text-indigo-300">{t('acv.references')}</Label>
                          </div>
                          <div className="space-y-2">
                            {alert.references.map((ref, i) => <div key={i} className="flex items-center justify-between">
                                <span className="text-sm">{ref.name}</span>
                                <Button variant="ghost" size="sm" onClick={() => openExternal(ref.url)} className="h-6 w-6 p-0">
                                  <ExternalLink className="h-3 w-3" />
                                </Button>
                              </div>)}
                          </div>
                        </div>

                        {/* Alert ID for API reference */}
                        <div className="text-xs text-muted-foreground border-t pt-2 mt-4">
                          <code className="bg-muted px-2 py-1 rounded text-xs">alert_id: {alertId}</code>
                        </div>
                      </div>
                    </div>
                  </CollapsibleContent>
                </Collapsible>
              </Card>;
      })}
      </div>

      {/* Results Summary */}
      <Card>
        <CardContent className="p-4">
          <div className="flex items-center justify-between text-sm text-muted-foreground">
            <span>
              {t('acv.showing_of_total').replace('{shown}', String(filteredAlerts.length)).replace('{total}', String(Object.keys(SOC_ALERT_CATALOG).length))}
            </span>
            <span>
              {t('acv.sum_critical_label')} {getSeverityCount('critical')} |
              {' '}{t('acv.sum_high_label')} {getSeverityCount('high')} |
              {' '}{t('acv.sum_medium_label')} {getSeverityCount('medium')} |
              {' '}{t('acv.sum_low_label')} {getSeverityCount('low')}
            </span>
          </div>
        </CardContent>
      </Card>
    </div>;
};
