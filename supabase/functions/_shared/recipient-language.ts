// Language of the e-mails: the one stored in the profile of the recipient, or
// English when the address does not belong to a panel user.

export type MailLanguage = 'es' | 'en';

// deno-lint-ignore no-explicit-any
export async function languagesByEmail(supabase: any, emails: string[]): Promise<Map<string, MailLanguage>> {
  const languages = new Map<string, MailLanguage>();
  const wanted = [...new Set(emails.flatMap((email) => [email.trim(), email.trim().toLowerCase()]))].filter(Boolean);
  if (wanted.length === 0) return languages;
  const { data, error } = await supabase.from('profiles').select('email, language').in('email', wanted);
  if (error) {
    console.warn('[recipient-language] Could not read the languages:', error.message);
    return languages;
  }
  for (const profile of data || []) {
    languages.set(String(profile.email).toLowerCase(), profile.language === 'es' ? 'es' : 'en');
  }
  return languages;
}

export function languageFor(languages: Map<string, MailLanguage>, email: string): MailLanguage {
  return languages.get(email.trim().toLowerCase()) ?? 'en';
}
