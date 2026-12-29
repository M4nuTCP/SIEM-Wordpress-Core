import { Fragment, useState } from "react";
import { Button } from "@/components/ui/button";
import { CaretDown, CaretRight, Users } from "@phosphor-icons/react";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { format } from "date-fns";
import { enUS, es } from "date-fns/locale";
import { useLanguage } from "@/contexts/LanguageContext";

interface OrganizationMember {
  user_id: string;
  email: string | null;
  full_name: string | null;
  username: string | null;
  created_at: string;
}

interface OrganizationSummary {
  organization_id: string;
  organization_name: string;
  siem_id: string;
  created_at: string;
  member_count: number;
  domain_count: number;
  active_domain_count: number;
  members?: OrganizationMember[];
}

interface OrganizationTableProps {
  organizations: OrganizationSummary[];
  isLoading: boolean;
  error?: Error | null;
}

export default function OrganizationTable({ organizations, isLoading, error }: OrganizationTableProps) {
  const { t, language } = useLanguage();
  const dateLocale = language === 'es' ? es : enUS;
  const [expandedOrganizationId, setExpandedOrganizationId] = useState<string | null>(null);

  if (isLoading) {
    return <div className="py-8 text-center text-muted-foreground">{t('adm.orgs.loading')}</div>;
  }

  if (error) {
    return <div className="py-8 text-center text-destructive">{t('adm.orgs.load_error')}</div>;
  }

  if (!organizations?.length) {
    return <div className="py-8 text-center text-muted-foreground">{t('adm.orgs.empty')}</div>;
  }

  return (
    <div className="rounded-md border overflow-x-auto">
      <Table className="min-w-[680px]">
        <TableHeader>
          <TableRow>
            <TableHead>{t('adm.orgs.organization')}</TableHead>
            <TableHead>SIEM ID</TableHead>
            <TableHead className="text-right">{t('adm.orgs.members')}</TableHead>
            <TableHead className="text-right">{t('adm.orgs.domains')}</TableHead>
            <TableHead>{t('adm.orgs.created')}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {organizations.map((organization) => {
            const members = organization.members ?? [];
            const isExpanded = expandedOrganizationId === organization.organization_id;

            return (
              <Fragment key={organization.organization_id}>
                <TableRow>
                  <TableCell className="max-w-[260px]">
                    <div className="flex items-start gap-2">
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="h-7 w-7 shrink-0"
                        onClick={() => setExpandedOrganizationId(isExpanded ? null : organization.organization_id)}
                        aria-label={isExpanded ? t('adm.orgs.hide_users') : t('adm.orgs.show_users')}
                      >
                        {isExpanded ? <CaretDown className="h-4 w-4" /> : <CaretRight className="h-4 w-4" />}
                      </Button>
                      <div className="min-w-0">
                        <span className="font-medium break-words">{organization.organization_name}</span>
                      </div>
                    </div>
                  </TableCell>
                  <TableCell className="whitespace-nowrap">
                    <code className="rounded bg-muted px-2 py-1 font-mono text-sm">{organization.siem_id}</code>
                  </TableCell>
                  <TableCell className="text-right font-medium">{organization.member_count}</TableCell>
                  <TableCell className="text-right">
                    <div className="font-medium">{organization.domain_count}</div>
                    <div className="text-xs text-muted-foreground">{t('adm.orgs.active_domains', { count: organization.active_domain_count })}</div>
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-sm text-muted-foreground">
                    {format(new Date(organization.created_at), "P", { locale: dateLocale })}
                  </TableCell>
                </TableRow>
                {isExpanded && (
                  <TableRow>
                    <TableCell colSpan={5} className="bg-muted/30 p-0">
                      <div className="space-y-3 p-4">
                        <div className="flex items-center gap-2 text-sm font-medium">
                          <Users className="h-4 w-4" />
                          {t('adm.orgs.users_title')}
                        </div>
                        {members.length === 0 ? (
                          <div className="rounded border bg-background p-3 text-sm text-muted-foreground">
                            {t('adm.orgs.no_users')}
                          </div>
                        ) : (
                          <div className="rounded-md border bg-background overflow-x-auto">
                            <Table className="min-w-[680px]">
                              <TableHeader>
                                <TableRow>
                                  <TableHead>{t('adm.orgs.user')}</TableHead>
                                  <TableHead>Email</TableHead>
                                  <TableHead>ID</TableHead>
                                  <TableHead>{t('adm.orgs.joined')}</TableHead>
                                </TableRow>
                              </TableHeader>
                              <TableBody>
                                {members.map((member) => (
                                  <TableRow key={member.user_id}>
                                    <TableCell className="max-w-[220px] break-words">
                                      {member.full_name || member.username || t('adm.orgs.no_name')}
                                    </TableCell>
                                    <TableCell className="max-w-[260px] break-all text-sm text-muted-foreground">
                                      {member.email || "-"}
                                    </TableCell>
                                    <TableCell className="font-mono text-xs text-muted-foreground">
                                      {member.user_id}
                                    </TableCell>
                                    <TableCell className="whitespace-nowrap text-sm text-muted-foreground">
                                      {format(new Date(member.created_at), "P", { locale: dateLocale })}
                                    </TableCell>
                                  </TableRow>
                                ))}
                              </TableBody>
                            </Table>
                          </div>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                )}
              </Fragment>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}
