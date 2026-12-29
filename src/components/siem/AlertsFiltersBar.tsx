import React, { useState, useEffect, useMemo } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Checkbox } from '@/components/ui/checkbox';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Calendar } from '@/components/ui/calendar';
import { AlertFilters, Severity } from '@/types/canonical-alerts';
import { format } from 'date-fns';
import { es, enUS } from 'date-fns/locale';
import { Calendar as CalendarIcon, X, Funnel as Filter, MagnifyingGlass as Search, Clock, Shield, Pulse as Activity, Globe } from "@phosphor-icons/react";
import { cn } from '@/lib/utils';
import { useLanguage } from '@/contexts/LanguageContext';

interface AlertsFiltersBarProps {
  filters: AlertFilters;
  onFiltersChange: (filters: AlertFilters) => void;
  onReset: () => void;
  eventTypes?: string[];
  domains?: { id: string; name: string; domain: string }[];
  
}
export function AlertsFiltersBar({
  filters,
  onFiltersChange,
  onReset,
  eventTypes = [],
  domains = [],
  
}: AlertsFiltersBarProps) {
  const [dateFromOpen, setDateFromOpen] = useState(false);
  const [dateToOpen, setDateToOpen] = useState(false);
  const [pendingFilters, setPendingFilters] = useState<AlertFilters>(filters);
  const [eventTypeSearch, setEventTypeSearch] = useState('');
  const [domainSearch, setDomainSearch] = useState('');
  const { t, language } = useLanguage();
  const dateLocale = language === 'es' ? es : enUS;

  // Sync pending filters when external filters change
  useEffect(() => {
    setPendingFilters(filters);
  }, [filters]);

  // Filter event types based on search
  const filteredEventTypes = useMemo(() => {
    if (!eventTypeSearch.trim()) {
      return eventTypes;
    }
    const searchLower = eventTypeSearch.toLowerCase();
    return eventTypes.filter(type => 
      type.toLowerCase().includes(searchLower)
    );
  }, [eventTypes, eventTypeSearch]);

  // Filter domains based on search
  const filteredDomains = useMemo(() => {
    if (!domainSearch.trim()) {
      return domains;
    }
    const searchLower = domainSearch.toLowerCase();
    return domains.filter(site => 
      site.name.toLowerCase().includes(searchLower) ||
      site.domain.toLowerCase().includes(searchLower)
    );
  }, [domains, domainSearch]);


  const severityOptions: {
    value: Severity;
    label: string;
    color: string;
  }[] = [{
    value: 'critical',
    label: t('afb.critical'),
    color: 'bg-slate-800/10 text-slate-800 border-slate-800/20 dark:bg-white/10 dark:text-white'
  }, {
    value: 'high',
    label: t('afb.high'),
    color: 'bg-red-600/10 text-red-600 border-red-600/20'
  }, {
    value: 'medium',
    label: t('afb.medium'),
    color: 'bg-orange-500/10 text-orange-600 border-orange-500/20'
  }, {
    value: 'low',
    label: t('afb.low'),
    color: 'bg-yellow-500/10 text-yellow-600 border-yellow-500/20'
  }, {
    value: 'info',
    label: t('afb.info'),
    color: 'bg-blue-500/10 text-blue-600 border-blue-500/20'
  }];
  const statusOptions = [{
    value: 'open',
    label: t('afb.open')
  }, {
    value: 'acknowledged',
    label: t('afb.acknowledged')
  }, {
    value: 'resolved',
    label: t('afb.resolved')
  }];
  const hasActiveFilters = () => {
    return filters.severity && filters.severity.length > 0 || filters.status && filters.status.length > 0 || filters.event_type && filters.event_type.length > 0 || filters.domain && filters.domain.length > 0 || filters.search || filters.date_from || filters.date_to;
  };
  const removeFilter = (filterType: keyof AlertFilters, value?: string) => {
    const newFilters = {
      ...filters
    };
    if (value && Array.isArray(newFilters[filterType])) {
      if (filterType === 'severity') {
        newFilters[filterType] = (newFilters[filterType] as Severity[]).filter(v => v !== value);
      } else if (filterType === 'status') {
        newFilters[filterType] = (newFilters[filterType] as string[]).filter(v => v !== value) as any;
      } else if (filterType === 'event_type') {
        newFilters[filterType] = (newFilters[filterType] as string[]).filter(v => v !== value);
      } else if (filterType === 'domain') {
        newFilters[filterType] = (newFilters[filterType] as string[]).filter(v => v !== value);
      }
      if (newFilters[filterType]?.length === 0) {
        delete newFilters[filterType];
      }
    } else {
      delete newFilters[filterType];
    }
    onFiltersChange(newFilters);
  };
  const handleSeverityChange = (severity: Severity, checked: boolean) => {
    const current = pendingFilters.severity || [];
    const updated = checked ? [...current, severity] : current.filter(s => s !== severity);
    setPendingFilters({
      ...pendingFilters,
      severity: updated.length > 0 ? updated : undefined
    });
  };
  const handleStatusChange = (status: string, checked: boolean) => {
    const current = pendingFilters.status || [];
    const updated = checked ? [...current, status as any] : current.filter(s => s !== status);
    setPendingFilters({
      ...pendingFilters,
      status: updated.length > 0 ? updated : undefined
    });
  };
  const handleEventTypeChange = (eventType: string) => {
    const current = pendingFilters.event_type || [];
    const isSelected = current.includes(eventType);
    const updated = isSelected ? current.filter(t => t !== eventType) : [...current, eventType];
    setPendingFilters({
      ...pendingFilters,
      event_type: updated.length > 0 ? updated : undefined
    });
  };

  const handleDomainChange = (domain: string) => {
    const current = pendingFilters.domain || [];
    const isSelected = current.includes(domain);
    const updated = isSelected ? current.filter(d => d !== domain) : [...current, domain];
    setPendingFilters({
      ...pendingFilters,
      domain: updated.length > 0 ? updated : undefined
    });
  };


  const applyFilters = () => {
    onFiltersChange(pendingFilters);
  };

  // La búsqueda se auto-aplica con debounce; el resto de filtros sigue requiriendo "Aplicar filtros"
  useEffect(() => {
    const pendingSearch = pendingFilters.search || undefined;
    const appliedSearch = filters.search || undefined;
    if (pendingSearch === appliedSearch) return;
    const timer = setTimeout(() => onFiltersChange(pendingFilters), 400);
    return () => clearTimeout(timer);
  }, [pendingFilters, filters, onFiltersChange]);

  const hasUnappliedChanges = JSON.stringify(pendingFilters) !== JSON.stringify(filters);

  const handleReset = () => {
    setPendingFilters({});
    onReset();
  };
  const quickDatePresets = [{
    label: t('afb.today'),
    value: () => new Date().toISOString().split('T')[0]
  }, {
    label: t('afb.yesterday'),
    value: () => {
      const yesterday = new Date();
      yesterday.setDate(yesterday.getDate() - 1);
      return yesterday.toISOString().split('T')[0];
    }
  }, {
    label: t('afb.last_week'),
    value: () => {
      const lastWeek = new Date();
      lastWeek.setDate(lastWeek.getDate() - 7);
      return lastWeek.toISOString().split('T')[0];
    }
  }, {
    label: t('afb.last_month'),
    value: () => {
      const lastMonth = new Date();
      lastMonth.setMonth(lastMonth.getMonth() - 1);
      return lastMonth.toISOString().split('T')[0];
    }
  }];
  return <div className="space-y-3 sm:space-y-4">
        {/* Active Filters Display */}
        {hasActiveFilters() && <div className="flex flex-wrap gap-1.5 sm:gap-2">
            {filters.severity?.map(severity => <Badge key={severity} variant="secondary" className="flex items-center gap-1 text-xs">
                {severityOptions.find(s => s.value === severity)?.label}
                <X className="h-3 w-3 cursor-pointer" onClick={() => removeFilter('severity', severity)} />
              </Badge>)}
            {filters.status?.map(status => <Badge key={status} variant="secondary" className="flex items-center gap-1 text-xs">
                {statusOptions.find(s => s.value === status)?.label}
                <X className="h-3 w-3 cursor-pointer" onClick={() => removeFilter('status', status)} />
              </Badge>)}
            {filters.event_type?.map(type => <Badge key={type} variant="secondary" className="flex items-center gap-1 text-xs">
                {type}
                <X className="h-3 w-3 cursor-pointer" onClick={() => removeFilter('event_type', type)} />
              </Badge>)}
            {filters.search && <Badge variant="secondary" className="flex items-center gap-1 text-xs">
                {t('afb.search')}: "{filters.search}"
                <X className="h-3 w-3 cursor-pointer" onClick={() => removeFilter('search')} />
              </Badge>}
            {filters.date_from && <Badge variant="secondary" className="flex items-center gap-1 text-xs">
                {t('afb.from')}: {format(new Date(filters.date_from), 'dd/MM/yyyy', {
            locale: dateLocale
          })}
                <X className="h-3 w-3 cursor-pointer" onClick={() => removeFilter('date_from')} />
              </Badge>}
            {filters.date_to && <Badge variant="secondary" className="flex items-center gap-1 text-xs">
                {t('afb.to')}: {format(new Date(filters.date_to), 'dd/MM/yyyy', {
            locale: dateLocale
          })}
                <X className="h-3 w-3 cursor-pointer" onClick={() => removeFilter('date_to')} />
              </Badge>}
          </div>}

        {/* Compact Filter Bar */}
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 w-full">
          {/* Search Input - 40% */}
          <div className="w-full sm:w-[40%]">
            <Input placeholder={t('afb.search_alerts')} value={pendingFilters.search || ''} onChange={e => setPendingFilters({
            ...pendingFilters,
            search: e.target.value || undefined
          })} className="h-10 text-sm" />
          </div>

          {/* Filter Buttons - 20% each */}
          <Popover open={dateFromOpen} onOpenChange={setDateFromOpen}>
            <PopoverTrigger asChild className="w-full sm:w-[20%]">
              <Button variant="outline" className={cn("h-10 w-full flex items-center gap-2 justify-center text-sm", pendingFilters.date_from && "bg-primary/10 text-primary border-primary/20")}>
                <CalendarIcon className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
                {pendingFilters.date_from ? <>{t('afb.from')}: {format(new Date(pendingFilters.date_from), 'dd/MM', {
                  locale: dateLocale
                })}</> : t('afb.dates')}
              </Button>
            </PopoverTrigger>
            <PopoverContent className="w-auto p-0" align="start">
              <div className="p-3 space-y-3">
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <Label className="text-xs text-muted-foreground">{t('afb.date_from')}</Label>
                    <Popover>
                      <PopoverTrigger asChild>
                        <Button variant="outline" size="sm" className="w-full justify-start text-xs bg-background hover:bg-muted hover:text-foreground border-border">
                          {pendingFilters.date_from ? format(new Date(pendingFilters.date_from), 'dd/MM/yyyy', {
                          locale: dateLocale
                          }) : t('afb.select')}
                        </Button>
                      </PopoverTrigger>
                      <PopoverContent className="w-auto p-0">
                        <Calendar mode="single" selected={pendingFilters.date_from ? new Date(pendingFilters.date_from) : undefined} onSelect={date => {
                        setPendingFilters({
                          ...pendingFilters,
                          date_from: date ? date.toISOString().split('T')[0] : undefined
                        });
                      }} className="pointer-events-auto" />
                      </PopoverContent>
                    </Popover>
                  </div>
                  <div>
                    <Label className="text-xs text-muted-foreground">{t('afb.date_to')}</Label>
                    <Popover>
                      <PopoverTrigger asChild>
                        <Button variant="outline" size="sm" className="w-full justify-start text-xs bg-background hover:bg-muted hover:text-foreground border-border">
                          {pendingFilters.date_to ? format(new Date(pendingFilters.date_to), 'dd/MM/yyyy', {
                          locale: dateLocale
                        }) : t('afb.select')}
                        </Button>
                      </PopoverTrigger>
                      <PopoverContent className="w-auto p-0">
                        <Calendar mode="single" selected={pendingFilters.date_to ? new Date(pendingFilters.date_to) : undefined} onSelect={date => {
                        setPendingFilters({
                          ...pendingFilters,
                          date_to: date ? date.toISOString().split('T')[0] : undefined
                        });
                      }} className="pointer-events-auto" />
                      </PopoverContent>
                    </Popover>
                  </div>
                </div>
                
                <div className="border-t pt-2">
                  <Label className="text-xs text-muted-foreground mb-2 block">{t('afb.quick_access')}</Label>
                  <div className="flex flex-wrap gap-1.5">
                    {quickDatePresets.map(preset => <Button 
                      key={preset.label} 
                      variant="outline" 
                      size="sm" 
                      className="text-xs h-7 bg-background hover:bg-muted hover:text-foreground border-border" 
                      onClick={() => {
                        setPendingFilters({
                          ...pendingFilters,
                          date_from: preset.value()
                        });
                        setDateFromOpen(false);
                      }}>
                        {preset.label}
                      </Button>)}
                  </div>
                </div>
              </div>
            </PopoverContent>
          </Popover>

          {/* Severity Filter */}
          <Popover>
            <PopoverTrigger asChild className="w-full sm:w-[20%]">
              <Button variant="outline" className={cn("h-10 w-full flex items-center gap-2 justify-center text-sm", pendingFilters.severity?.length && "bg-destructive/10 text-destructive border-destructive/20")}>
                <Shield className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
                {t('afb.severity')}
                {pendingFilters.severity?.length && <Badge variant="secondary" className="ml-1 text-xs px-1 py-0 h-4">
                    {pendingFilters.severity.length}
                  </Badge>}
              </Button>
            </PopoverTrigger>
            <PopoverContent className="w-64 p-3">
              <div className="space-y-3">
                <Label className="text-sm font-medium">{t('afb.filter_by_severity')}</Label>
                <div className="grid grid-cols-1 gap-2">
                  {severityOptions.map(severity => <div key={severity.value} className="flex items-center space-x-2">
                      <Checkbox id={`severity-${severity.value}`} checked={pendingFilters.severity?.includes(severity.value) || false} onCheckedChange={checked => handleSeverityChange(severity.value, checked as boolean)} />
                      <Label htmlFor={`severity-${severity.value}`} className="flex items-center gap-2 cursor-pointer flex-1">
                        <Badge className={cn("text-xs", severity.color)}>
                          {severity.label}
                        </Badge>
                      </Label>
                    </div>)}
                </div>
              </div>
            </PopoverContent>
          </Popover>

          {/* Domain Filter */}
          {domains.length > 0 && <Popover>
              <PopoverTrigger asChild className="w-full sm:w-[20%]">
                <Button variant="outline" className={cn("h-10 w-full flex items-center gap-2 justify-center text-sm", pendingFilters.domain?.length && "bg-accent text-accent-foreground border-accent")}>
                  <Activity className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
                  {t('afb.domains')}
                  {pendingFilters.domain?.length && <Badge variant="secondary" className="ml-1 text-xs px-1 py-0 h-4">
                      {pendingFilters.domain.length}
                    </Badge>}
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-64 p-3 bg-background z-50">
                <div className="space-y-3">
                  <Label className="text-sm font-medium">{t('afb.filter_by_domain')}</Label>
                  
                  {/* Search input */}
                  <div className="relative">
                    <Search className="absolute left-2 top-2.5 h-4 w-4 text-muted-foreground" />
                    <Input
                      placeholder={t('afb.search_domains')}
                      className="pl-8 h-9 text-xs"
                      value={domainSearch}
                      onChange={(e) => setDomainSearch(e.target.value)}
                    />
                  </div>

                  <div className="space-y-2 max-h-48 overflow-y-auto">
                    {filteredDomains.map(site => <div key={site.id} className="flex items-center space-x-2">
                        <Checkbox id={`domain-${site.id}`} checked={pendingFilters.domain?.includes(site.domain) || false} onCheckedChange={() => handleDomainChange(site.domain)} />
                        <Label htmlFor={`domain-${site.id}`} className="cursor-pointer text-xs flex-1">
                          <div className="font-medium">{site.name}</div>
                          <div className="text-muted-foreground font-mono">{site.domain}</div>
                        </Label>
                      </div>)}
                  </div>
                </div>
              </PopoverContent>
            </Popover>}

          {/* Event Type Filter */}
          {eventTypes.length > 0 && <Popover>
              <PopoverTrigger asChild className="w-full sm:w-[20%]">
                <Button variant="outline" className={cn("h-10 w-full flex items-center gap-2 justify-center text-sm", pendingFilters.event_type?.length && "bg-primary/10 text-primary border-primary/20")}>
                  <Clock className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
                  {t('afb.alerts')}
                  {pendingFilters.event_type?.length && <Badge variant="secondary" className="ml-1 text-xs px-1 py-0 h-4">
                      {pendingFilters.event_type.length}
                    </Badge>}
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-64 p-3 bg-background z-50">
                <div className="space-y-3">
                  <Label className="text-sm font-medium">{t('afb.alert_types')}</Label>
                  
                  {/* Search input */}
                  <div className="relative">
                    <Search className="absolute left-2 top-2.5 h-4 w-4 text-muted-foreground" />
                    <Input
                      placeholder={t('afb.search_alerts')}
                      className="pl-8 h-9 text-xs"
                      value={eventTypeSearch}
                      onChange={(e) => setEventTypeSearch(e.target.value)}
                    />
                  </div>

                  <div className="space-y-2 max-h-48 overflow-y-auto">
                    {filteredEventTypes.map(eventType => <div key={eventType} className="flex items-center space-x-2">
                        <Checkbox id={`event-${eventType}`} checked={pendingFilters.event_type?.includes(eventType) || false} onCheckedChange={() => handleEventTypeChange(eventType)} />
                        <Label htmlFor={`event-${eventType}`} className="cursor-pointer text-xs font-mono flex-1">
                          {eventType}
                        </Label>
                      </div>)}
                  </div>
                </div>
              </PopoverContent>
            </Popover>}


          {/* Apply Filters Button */}
          {hasUnappliedChanges && (
            <Button
              variant="default"
              size="sm"
              onClick={applyFilters}
              className="h-9 w-full sm:w-auto flex items-center gap-2 justify-center text-xs sm:text-sm"
            >
              <Filter className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
              {t('afb.apply_filters')}
            </Button>
          )}

          {/* Clear Filters Button */}
          {hasActiveFilters() && (
            <Button
              variant="outline"
              size="sm"
              onClick={handleReset}
              className="h-9 w-full sm:w-auto sm:ml-auto flex items-center gap-2 justify-center text-xs sm:text-sm"
            >
              <X className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
              {t('afb.clear_filters')}
            </Button>
          )}
        </div>
      </div>;
}