import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import {
  BookOpen, StackPlus, Plus, MagnifyingGlass as Search, SquaresFour, List,
  ArrowUpRight, SignIn as LogIn, DotsThree as MoreHorizontal,
  Key, Eye, Trash as Trash2, Globe,
} from '@phosphor-icons/react';
import { toast } from 'sonner';
import { useLanguage } from '@/contexts/LanguageContext';
import { demoDomains, DEMO_LATEST_PLUGIN_VERSION, type DemoDomain } from '@/components/demo/DemoData';
import { DemoFavicon } from '@/components/demo/demo-favicons';
import { DemoLinkWizard } from '@/components/demo/DemoLinkWizard';
import { applyDemoLink, demoLinkStore, DEMO_LINKED_EVENT } from '@/components/demo/demo-link-store';
import { compareVersions } from '@/utils/versionComparison';
import { cn } from '@/lib/utils';
import { docsPage } from '@/lib/links';
import { openExternal } from "@/lib/openExternal";

/** El plugin debe soportar login delegado (≥ 1.4.0) para ofrecer el acceso directo a wp-admin. */
const DELEGATED_LOGIN_MIN_VERSION = '1.4.0';

const STATUS_VARIANT: Record<DemoDomain['status'], 'success' | 'warning' | 'destructive'> = {
  active: 'success',
  pending: 'warning',
  inactive: 'destructive',
};

const STATUS_LABEL_KEY: Record<DemoDomain['status'], string> = {
  active: 'dom.active',
  pending: 'dom.pending',
  inactive: 'dom.inactive',
};

const HEARTBEAT: Record<DemoDomain['heartbeatStatus'], { dotClass: string; key: string }> = {
  active: { dotClass: 'bg-success', key: 'dom.hb_active' },
  warning: { dotClass: 'bg-warning', key: 'dom.hb_warning' },
  critical: { dotClass: 'bg-destructive', key: 'dom.hb_critical' },
  never: { dotClass: 'bg-foreground/40', key: 'dom.hb_never' },
};

export default function DemoDomains() {
  const { t, language } = useLanguage();
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [viewMode, setViewMode] = useState<'cards' | 'list'>('cards');
  const [linkOpen, setLinkOpen] = useState(false);
  // Lista canónica con el enlazado simulado superpuesto (demo-link-store).
  const [domains, setDomains] = useState(() => applyDemoLink(demoDomains));

  // Cuando el mini-wizard termina, la web enlazada pasa a activa en la lista.
  useEffect(() => {
    const onLinked = () => setDomains(applyDemoLink(demoDomains));
    window.addEventListener(DEMO_LINKED_EVENT, onLinked);
    return () => window.removeEventListener(DEMO_LINKED_EVENT, onLinked);
  }, []);

  const handleDemo = (action: string) =>
    toast.info(t('demo.toast.demo_mode'), { description: t('demo.toast.disabled', { action }) });

  const stats = {
    active: domains.filter(d => d.status === 'active').length,
    pending: domains.filter(d => d.status === 'pending').length,
    inactive: domains.filter(d => d.status === 'inactive').length,
  };

  const filtered = domains.filter(d => {
    const q = search.toLowerCase();
    const matchesSearch = d.domain.toLowerCase().includes(q) || d.name.toLowerCase().includes(q);
    const matchesStatus = statusFilter === 'all' || d.status === statusFilter;
    return matchesSearch && matchesStatus;
  });

  const goToDetail = (d: DemoDomain) => navigate(`/demo/domain/${d.domain.replace(/\./g, '-')}`);

  const formatDate = (iso: string) =>
    new Date(iso).toLocaleDateString(language === 'es' ? 'es-ES' : 'en-US', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });

  const heartbeatAgo = (minutes: number | null) => {
    if (minutes == null) return t('dom.no_heartbeat');
    if (minutes < 60) return t('demo.domains.minutes_ago', { count: minutes });
    const hours = Math.floor(minutes / 60);
    return t('demo.domains.hours_ago', { count: hours });
  };

  const renderCards = () => {
    if (filtered.length === 0) return renderEmpty();
    return (
      <div className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
        {filtered.map(d => {
          const supportsDelegated = !!d.pluginVersion && compareVersions(d.pluginVersion, DELEGATED_LOGIN_MIN_VERSION) >= 0;
          const hb = HEARTBEAT[d.heartbeatStatus];
          return (
            <Card key={d.id} className="group flex flex-col overflow-hidden transition-shadow hover:shadow-medium">
              {/* Preview — click abre el detalle del dominio */}
              <button
                type="button"
                onClick={() => goToDetail(d)}
                aria-label={t('dom.view_siem')}
                className="relative block aspect-[16/10] w-full overflow-hidden border-b border-border bg-muted text-left"
              >
                {d.preview ? (
                  <img
                    src={d.preview}
                    alt={t('dom.preview_alt', { domain: d.domain })}
                    loading="lazy"
                    className="h-full w-full object-cover object-top"
                  />
                ) : (
                  <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-muted text-muted-foreground">
                    <DemoFavicon domain={d.domain} size={40} className="rounded-lg" />
                    <span className="text-[11px]">{t('dom.preview_unavailable')}</span>
                  </div>
                )}
                <span className="pointer-events-none absolute right-2 top-2 rounded-md bg-background/80 p-1 opacity-0 shadow-sm backdrop-blur transition-opacity group-hover:opacity-100">
                  <ArrowUpRight className="h-4 w-4 text-foreground" />
                </span>
              </button>

              {/* Datos + acción */}
              <div className="flex flex-1 flex-col gap-3 p-4">
                <div className="flex items-start gap-3">
                  <DemoFavicon domain={d.domain} size={36} className="rounded-lg" />
                  <button type="button" onClick={() => goToDetail(d)} className="min-w-0 flex-1 text-left">
                    <span className="block truncate text-sm font-medium text-foreground" title={d.domain}>{d.domain}</span>
                    <span className="block truncate text-xs text-muted-foreground" title={d.name}>{d.name}</span>
                  </button>
                  <Badge variant={STATUS_VARIANT[d.status]} className="shrink-0">{t(STATUS_LABEL_KEY[d.status])}</Badge>
                </div>

                <div className="flex items-center gap-2">
                  <span className={cn('status-dot', hb.dotClass)} />
                  <span className="text-xs font-medium text-muted-foreground">{t(hb.key)}</span>
                </div>

                <div className="mt-auto pt-1">
                  {supportsDelegated ? (
                    <Button variant="outline" onClick={() => handleDemo(t('domain.delegated_login.button'))} className="w-full justify-center gap-2">
                      <LogIn className="h-4 w-4" />
                      {t('domain.delegated_login.button')}
                    </Button>
                  ) : (
                    <Button variant="outline" onClick={() => goToDetail(d)} className="w-full justify-center gap-2">
                      <ArrowUpRight className="h-4 w-4" />
                      {t('dom.update_plugin_for_login')}
                    </Button>
                  )}
                </div>
              </div>
            </Card>
          );
        })}
      </div>
    );
  };

  const renderList = () => {
    if (filtered.length === 0) return renderEmpty();
    return (
      <div className="overflow-x-auto rounded-lg border border-border/80 bg-card shadow-soft">
        <Table>
          <TableHeader className="bg-muted/45">
            <TableRow className="hover:bg-muted/45">
              <TableHead>{t('dom.domain')}</TableHead>
              <TableHead>{t('dom.name')}</TableHead>
              <TableHead>{t('dom.status')}</TableHead>
              <TableHead>{t('dom.plugin')}</TableHead>
              <TableHead>{t('dom.client')}</TableHead>
              <TableHead>{t('dom.creation_date')}</TableHead>
              <TableHead>{t('dom.last_heartbeat')}</TableHead>
              <TableHead>{t('dom.heartbeat')}</TableHead>
              <TableHead className="w-12">{t('dom.actions')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {filtered.map(d => {
              const hb = HEARTBEAT[d.heartbeatStatus];
              const hasUpdate = !!d.pluginVersion && compareVersions(d.pluginVersion, DEMO_LATEST_PLUGIN_VERSION) < 0;
              return (
                <TableRow key={d.id} className="hover:bg-muted/30">
                  <TableCell>
                    <div className="flex items-center gap-2">
                      <DemoFavicon domain={d.domain} size={18} />
                      <span className="font-semibold text-foreground">{d.domain}</span>
                    </div>
                  </TableCell>
                  <TableCell>{d.name}</TableCell>
                  <TableCell><Badge variant={STATUS_VARIANT[d.status]}>{t(STATUS_LABEL_KEY[d.status])}</Badge></TableCell>
                  <TableCell>
                    {d.pluginVersion ? (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge variant="outline" className="font-mono text-xs">v{d.pluginVersion}</Badge>
                        {hasUpdate && (
                          <Badge variant="warning" className="text-xs">{t('demo.siem.system.plugin.update_available')}</Badge>
                        )}
                      </div>
                    ) : (
                      <span className="text-xs text-muted-foreground">-</span>
                    )}
                  </TableCell>
                  <TableCell>{d.client ? <Badge variant="outline">{d.client}</Badge> : <span className="text-muted-foreground">-</span>}</TableCell>
                  <TableCell className="text-sm text-muted-foreground">{formatDate(d.createdAt)}</TableCell>
                  <TableCell className="text-sm text-muted-foreground">{heartbeatAgo(d.lastHeartbeatMinutesAgo)}</TableCell>
                  <TableCell>
                    <div className="flex items-center gap-2">
                      <span className={cn('status-dot', hb.dotClass)} />
                      <span className="text-xs font-medium text-muted-foreground">{t(hb.key)}</span>
                    </div>
                  </TableCell>
                  <TableCell>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button variant="ghost" className="h-8 w-8 p-0"><MoreHorizontal className="h-4 w-4" /></Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className="z-50 w-48 border border-border bg-popover shadow-lg">
                        <DropdownMenuItem onClick={() => handleDemo(t('dom.view_keys'))}>
                          <Key className="mr-2 h-4 w-4" />{t('dom.view_keys')}
                        </DropdownMenuItem>
                        <DropdownMenuItem onClick={() => goToDetail(d)}>
                          <Eye className="mr-2 h-4 w-4" />{t('dom.view_siem')}
                        </DropdownMenuItem>
                        <DropdownMenuItem onClick={() => handleDemo(t('dom.delete'))} className="text-destructive focus:text-destructive">
                          <Trash2 className="mr-2 h-4 w-4" />{t('dom.delete')}
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
    );
  };

  const renderEmpty = () => (
    <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-border py-16 text-center">
      <div className="flex h-11 w-11 items-center justify-center rounded-full bg-muted">
        <Globe className="h-5 w-5 text-muted-foreground" />
      </div>
      <p className="mt-4 text-sm font-medium text-foreground">{t('dom.no_domains')}</p>
      <p className="mt-1 text-sm text-muted-foreground">{t('dom.no_domains_hint')}</p>
    </div>
  );

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div>
          <h1 className="sr-only">{t('domains.title')}</h1>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-1.5 w-1.5 rounded-full bg-success" />
              {stats.active} {t('common.active').toLowerCase()}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-1.5 w-1.5 rounded-full bg-warning" />
              {stats.pending} {t('common.pending').toLowerCase()}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-1.5 w-1.5 rounded-full bg-destructive" />
              {stats.inactive} {t('common.inactive').toLowerCase()}
            </span>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="ghost" size="sm" onClick={() => openExternal(docsPage('get-started/connect-a-site', language))}>
            <BookOpen className="mr-2 h-4 w-4" />
            {t('domain.docs_add')}
          </Button>
          <Button variant="outline" size="sm" onClick={() => handleDemo(t('demo.domains.bulk_add'))}>
            <StackPlus className="mr-2 h-4 w-4" />
            {t('demo.domains.bulk_add')}
          </Button>
          {/* Con la web demo ya enlazada vuelve al toast de "modo demo";
              antes, abre el mini-wizard simulado. El halo
              pulsante señala el CTA mientras quede una web sin enlazar. */}
          <span className="relative inline-flex">
            {!demoLinkStore.linked && !linkOpen && (
              <span className="pointer-events-none absolute -inset-1 rounded-lg bg-primary/30 animate-ping [animation-duration:2.6s]" />
            )}
            <Button
              size="sm"
              onClick={() => (demoLinkStore.linked ? handleDemo(t('domains.add_domain')) : setLinkOpen(true))}
              className="relative bg-primary text-white hover:bg-primary-hover"
            >
              <Plus className="mr-2 h-4 w-4" />
              {t('domains.add_domain')}
            </Button>
          </span>
        </div>
      </div>

      {/* Mini-wizard de enlazado simulado: sustituye al listado, igual que el
          wizard real sustituye el contenido de /app/domains */}
      {linkOpen ? (
        /* Sin toast al terminar: el éxito ya se ve en el propio wizard y en la
           lista (promo.example en verde). */
        <DemoLinkWizard onClose={() => setLinkOpen(false)} onComplete={() => setLinkOpen(false)} />
      ) : (
      <div className="space-y-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-1 gap-3">
            <div className="relative w-full max-w-sm">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input placeholder={t('demo.domains.search')} value={search} onChange={e => setSearch(e.target.value)} className="pl-9" />
            </div>
            <Select value={statusFilter} onValueChange={setStatusFilter}>
              <SelectTrigger className="w-[150px]">
                <SelectValue placeholder={t('demo.domains.filter.all')} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{t('demo.domains.filter.all')}</SelectItem>
                <SelectItem value="active">{t('demo.domains.filter.active')}</SelectItem>
                <SelectItem value="pending">{t('demo.domains.filter.pending')}</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="flex items-center justify-between gap-3 lg:justify-end">
            <span className="text-sm tabular-nums text-muted-foreground">
              {filtered.length} {(filtered.length === 1 ? t('dom.domain') : t('nav.domains')).toLowerCase()}
            </span>
            <div className="inline-flex items-center rounded-md border border-border bg-muted p-0.5">
              <Button
                variant={viewMode === 'cards' ? 'secondary' : 'ghost'}
                size="sm"
                onClick={() => setViewMode('cards')}
                aria-pressed={viewMode === 'cards'}
                aria-label={t('dom.view_cards')}
                className="h-8 px-2"
              >
                <SquaresFour className="h-4 w-4" />
              </Button>
              <Button
                variant={viewMode === 'list' ? 'secondary' : 'ghost'}
                size="sm"
                onClick={() => setViewMode('list')}
                aria-pressed={viewMode === 'list'}
                aria-label={t('dom.view_list')}
                className="h-8 px-2"
              >
                <List className="h-4 w-4" />
              </Button>
            </div>
          </div>
        </div>

        <div>
          {viewMode === 'cards' ? renderCards() : renderList()}
        </div>
      </div>
      )}
    </div>
  );
}
