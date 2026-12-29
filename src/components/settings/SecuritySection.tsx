import { SessionManager } from "@/components/profile/SessionManager";
import { PasswordManager } from "@/components/profile/PasswordManager";
import { TwoFactorSection } from "@/components/settings/TwoFactorSection";

export function SecuritySection() {
  return (
    <div className="space-y-6">
      <div className="rounded-lg border border-border bg-card p-5">
        <PasswordManager />
      </div>

      <div className="rounded-lg border border-border bg-card p-5">
        <TwoFactorSection />
      </div>

      <div className="rounded-lg border border-border bg-card p-5">
        <SessionManager />
      </div>
    </div>
  );
}
