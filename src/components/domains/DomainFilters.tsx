import React from 'react'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { MagnifyingGlass as Search } from "@phosphor-icons/react";
import { useLanguage } from '@/contexts/LanguageContext'

interface DomainFiltersProps {
  filters: {
    search: string
    status: string
    pluginVersion: string
  }
  onFiltersChange: (filters: any) => void
  availableVersions?: string[]
}

export function DomainFilters({ filters, onFiltersChange, availableVersions = [] }: DomainFiltersProps) {
  const { t } = useLanguage()
  const handleFilterChange = (key: string, value: string) => {
    onFiltersChange({
      ...filters,
      [key]: value
    })
  }

  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
      <div className="relative w-full sm:max-w-xs">
        <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          id="domain-search"
          placeholder={t('dom.search_placeholder')}
          aria-label={t('dom.search_placeholder')}
          value={filters.search}
          onChange={(e) => handleFilterChange('search', e.target.value)}
          className="h-9 bg-card pl-9"
        />
      </div>

      <Select value={filters.status} onValueChange={(value) => handleFilterChange('status', value)}>
        <SelectTrigger aria-label={t('dom.all_statuses')} className="h-9 w-full bg-card sm:w-[160px]">
          <SelectValue placeholder={t('dom.all_statuses')} />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="all">{t('dom.all_statuses')}</SelectItem>
          <SelectItem value="active">{t('dom.active')}</SelectItem>
          <SelectItem value="pending">{t('dom.pending')}</SelectItem>
          <SelectItem value="inactive">{t('dom.inactive')}</SelectItem>
          <SelectItem value="error">{t('dom.error')}</SelectItem>
        </SelectContent>
      </Select>

      <Select value={filters.pluginVersion} onValueChange={(value) => handleFilterChange('pluginVersion', value)}>
        <SelectTrigger aria-label={t('dom.all_versions')} className="h-9 w-full bg-card sm:w-[160px]">
          <SelectValue placeholder={t('dom.all_versions')} />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="all">{t('dom.all_versions')}</SelectItem>
          {availableVersions.map((version) => (
            <SelectItem key={version} value={version}>v{version}</SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}
