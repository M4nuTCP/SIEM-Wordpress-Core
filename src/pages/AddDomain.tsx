import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Plus, ArrowLeft } from "@phosphor-icons/react"
import { DomainOnboardingFlow } from '@/components/siemwp/DomainOnboardingFlow'
import { DomainManagementTable } from '@/components/siemwp/DomainManagementTable'
import { DomainTemplatesManager } from '@/components/domains/DomainTemplatesManager'
import { useNavigate } from 'react-router-dom'
import { useLanguage } from '@/contexts/LanguageContext'

export default function AddDomain() {
  const [onboardingOpen, setOnboardingOpen] = useState(false)
  const navigate = useNavigate()
  const { t } = useLanguage()

  return (
    <div className="container mx-auto p-6 space-y-8">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-4">
          <Button
            variant="outline"
            onClick={() => navigate(-1)}
            className="flex items-center gap-2"
          >
            <ArrowLeft className="h-4 w-4" />
            {t('common.back')}
          </Button>
          <div>
            <h1 className="text-3xl font-bold tracking-tight">{t('add_dom.title')}</h1>
            <p className="text-muted-foreground">
              {t('add_dom.subtitle')}
            </p>
          </div>
        </div>
        <Button
          onClick={() => setOnboardingOpen(true)}
          className="flex items-center gap-2 bg-primary hover:bg-primary/90 text-primary-foreground shadow-lg hover:shadow-xl transition-all duration-200"
        >
          <Plus className="h-4 w-4" />
          {t('add_dom.add_btn')}
        </Button>
      </div>

      {/* Main Content */}
      <DomainManagementTable />

      {/* Templates */}
      <DomainTemplatesManager />

      {/* Onboarding Flow */}
      <DomainOnboardingFlow
        open={onboardingOpen}
        onOpenChange={setOnboardingOpen}
        onComplete={() => setOnboardingOpen(false)}
      />
    </div>
  )
}
