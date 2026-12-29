import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Pagination, PaginationContent, PaginationEllipsis, PaginationItem, PaginationLink, PaginationNext, PaginationPrevious } from '@/components/ui/pagination';
import { useLanguage } from '@/contexts/LanguageContext';

// Controles de paginación de la tabla de alertas (selector de tamaño +
// rango mostrado + navegador de páginas con elipsis).

export interface AlertsPageSizeBarProps {
  itemsPerPage: number;
  totalItems: number;
  /** Índice 1-based del primer elemento mostrado (0 si no hay elementos). */
  rangeStart: number;
  rangeEnd: number;
  onItemsPerPageChange: (value: string) => void;
}

export function AlertsPageSizeBar({
  itemsPerPage,
  totalItems,
  rangeStart,
  rangeEnd,
  onItemsPerPageChange,
}: AlertsPageSizeBarProps) {
  const { t } = useLanguage();
  return (
    <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
      <div className="flex items-center space-x-2">
        <span className="text-sm text-muted-foreground">{t('siem_p.show')}</span>
        <Select value={itemsPerPage.toString()} onValueChange={onItemsPerPageChange}>
          <SelectTrigger className="w-24">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="10">10</SelectItem>
            <SelectItem value="25">25</SelectItem>
            <SelectItem value="50">50</SelectItem>
            <SelectItem value="100">100</SelectItem>
          </SelectContent>
        </Select>
        <span className="text-sm text-muted-foreground">{t('siem_p.per_page')}</span>
      </div>

      <div className="text-sm text-muted-foreground">
        {t('siem_p.showing_range', { start: rangeStart, end: rangeEnd, total: totalItems })}
      </div>
    </div>
  );
}

export interface AlertsPaginationNavProps {
  currentPage: number;
  totalPages: number;
  onPageChange: (page: number) => void;
}

export function AlertsPaginationNav({ currentPage, totalPages, onPageChange }: AlertsPaginationNavProps) {
  if (totalPages <= 1) return null;

  const handlePageChange = (page: number) => {
    if (page >= 1 && page <= totalPages) {
      onPageChange(page);
    }
  };

  const renderPaginationNumbers = () => {
    const pages = [];
    const maxVisiblePages = 5;
    if (totalPages <= maxVisiblePages) {
      for (let i = 1; i <= totalPages; i++) {
        pages.push(<PaginationItem key={i}>
            <PaginationLink href="#" onClick={e => {
            e.preventDefault();
            handlePageChange(i);
          }} isActive={currentPage === i}>
              {i}
            </PaginationLink>
          </PaginationItem>);
      }
    } else {
      pages.push(<PaginationItem key={1}>
          <PaginationLink href="#" onClick={e => {
          e.preventDefault();
          handlePageChange(1);
        }} isActive={currentPage === 1}>
            1
          </PaginationLink>
        </PaginationItem>);
      if (currentPage > 3) {
        pages.push(<PaginationItem key="ellipsis1">
            <PaginationEllipsis />
          </PaginationItem>);
      }
      const start = Math.max(2, currentPage - 1);
      const end = Math.min(totalPages - 1, currentPage + 1);
      for (let i = start; i <= end; i++) {
        pages.push(<PaginationItem key={i}>
            <PaginationLink href="#" onClick={e => {
            e.preventDefault();
            handlePageChange(i);
          }} isActive={currentPage === i}>
              {i}
            </PaginationLink>
          </PaginationItem>);
      }
      if (currentPage < totalPages - 2) {
        pages.push(<PaginationItem key="ellipsis2">
            <PaginationEllipsis />
          </PaginationItem>);
      }
      if (totalPages > 1) {
        pages.push(<PaginationItem key={totalPages}>
            <PaginationLink href="#" onClick={e => {
            e.preventDefault();
            handlePageChange(totalPages);
          }} isActive={currentPage === totalPages}>
              {totalPages}
            </PaginationLink>
          </PaginationItem>);
      }
    }
    return pages;
  };

  return (
    <div className="flex justify-center">
      <Pagination>
        <PaginationContent>
          <PaginationItem>
            <PaginationPrevious href="#" onClick={e => {
              e.preventDefault();
              handlePageChange(currentPage - 1);
            }} className={currentPage === 1 ? "pointer-events-none opacity-50" : ""} />
          </PaginationItem>

          {renderPaginationNumbers()}

          <PaginationItem>
            <PaginationNext href="#" onClick={e => {
              e.preventDefault();
              handlePageChange(currentPage + 1);
            }} className={currentPage === totalPages ? "pointer-events-none opacity-50" : ""} />
          </PaginationItem>
        </PaginationContent>
      </Pagination>
    </div>
  );
}
