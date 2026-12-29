import { Select, SelectContent, SelectItem, SelectTrigger } from "@/components/ui/select";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { useLanguage } from "@/contexts/LanguageContext";
import { Globe } from "@phosphor-icons/react";

export function LanguageSelector() {
  const { language, setLanguage, t } = useLanguage();

  return (
    <TooltipProvider>
      <Select value={language} onValueChange={setLanguage}>
        <Tooltip>
          <TooltipTrigger asChild>
            <SelectTrigger className="w-8 h-8 p-0 border-none bg-transparent hover:bg-muted/50 [&>svg:last-child]:hidden justify-center">
              <Globe className="h-[1.125rem] w-[1.125rem]" />
            </SelectTrigger>
          </TooltipTrigger>
          <TooltipContent>
            <p>{t(`language.${language}`)}</p>
          </TooltipContent>
        </Tooltip>
        <SelectContent>
          <SelectItem value="es">{t('language.es')}</SelectItem>
          <SelectItem value="en">{t('language.en')}</SelectItem>
        </SelectContent>
      </Select>
    </TooltipProvider>
  );
}
