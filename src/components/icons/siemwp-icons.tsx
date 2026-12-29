/* eslint-disable react-refresh/only-export-components */
import type { SVGProps } from "react";
import siemwpIcon from "@/assets/logo-mark.png";

type SiemWpIconProps = SVGProps<SVGSVGElement> & {
  title?: string;
};

const baseStrokeProps = {
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.1,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  vectorEffect: "non-scaling-stroke" as const,
};

function IconShell({ title, children, ...props }: SiemWpIconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      role={title ? "img" : undefined}
      aria-hidden={title ? undefined : true}
      aria-label={title}
      {...props}
    >
      {title ? <title>{title}</title> : null}
      {children}
    </svg>
  );
}

// Logo de SIEM WordPress, del mismo tamaño visual que los iconos de trazo.
export function SiemWpShieldIcon(props: SiemWpIconProps) {
  return (
    <IconShell {...props}>
      <image
        href={siemwpIcon}
        x="0.25"
        y="3.25"
        width="23.5"
        height="17.5"
        preserveAspectRatio="xMidYMid meet"
      />
    </IconShell>
  );
}

export function WordPressSiteIcon(props: SiemWpIconProps) {
  return (
    <IconShell {...props}>
      <rect {...baseStrokeProps} x="4.5" y="5" width="15" height="14" rx="3" />
      <path {...baseStrokeProps} d="M7.5 8.5h9" />
      <text
        x="12"
        y="16.35"
        fill="currentColor"
        fontFamily="Arial, Helvetica, sans-serif"
        fontSize="8.4"
        fontWeight="700"
        textAnchor="middle"
      >
        W
      </text>
    </IconShell>
  );
}

export function HeartbeatIcon(props: SiemWpIconProps) {
  return (
    <IconShell {...props}>
      <path {...baseStrokeProps} d="M4.5 12h3l1.25-3.7 2.55 7.4 1.65-4.45h2.2l1.15-2.2 1.5 2.95h1.7" />
    </IconShell>
  );
}

export function AlertSignalIcon(props: SiemWpIconProps) {
  return (
    <IconShell {...props}>
      <path {...baseStrokeProps} d="M12 4.5 20 18.5H4L12 4.5Z" />
      <path {...baseStrokeProps} d="M12 9.5v4" />
      <path {...baseStrokeProps} d="M12 16.2v.05" />
    </IconShell>
  );
}

export function RiskGaugeIcon(props: SiemWpIconProps) {
  return (
    <IconShell {...props}>
      <path {...baseStrokeProps} d="M5.25 16a6.75 6.75 0 0 1 13.5 0" />
      <path {...baseStrokeProps} d="M8.25 16h7.5" />
      <path {...baseStrokeProps} d="m12 15.85 3.1-4.35" />
    </IconShell>
  );
}

export function IpBlockIcon(props: SiemWpIconProps) {
  return (
    <IconShell {...props}>
      <path {...baseStrokeProps} d="M5 7.4h3.2M6.6 7.4v9.2M5 16.6h3.2" />
      <path {...baseStrokeProps} d="M10.3 16.6V7.4h2.35a2.25 2.25 0 0 1 0 4.5H10.3" />
      <circle {...baseStrokeProps} cx="17.05" cy="13.55" r="3.45" />
      <path {...baseStrokeProps} d="m14.65 15.95 4.8-4.8" />
    </IconShell>
  );
}

export function MitigationRuleIcon(props: SiemWpIconProps) {
  return (
    <IconShell {...props}>
      <path {...baseStrokeProps} d="M5 7h14M5 12h14M5 17h14" />
      <path {...baseStrokeProps} d="M15.5 7h.05M8.5 12h.05M15.5 17h.05" />
    </IconShell>
  );
}

export function ClientReportIcon(props: SiemWpIconProps) {
  return (
    <IconShell {...props}>
      <path {...baseStrokeProps} d="M7 4.5h7l3.5 3.5v11.5H7a1.8 1.8 0 0 1-1.8-1.8V6.3A1.8 1.8 0 0 1 7 4.5Z" />
      <path {...baseStrokeProps} d="M14 4.7V8h3.3" />
      <path {...baseStrokeProps} d="M8.5 12h7M8.5 15h5.5" />
    </IconShell>
  );
}

export function SecurityAuditIcon(props: SiemWpIconProps) {
  return (
    <IconShell {...props}>
      <path {...baseStrokeProps} d="M12.5 19.5H7a1.8 1.8 0 0 1-1.8-1.8V6.3A1.8 1.8 0 0 1 7 4.5h7l3.5 3.5v2.6" />
      <path {...baseStrokeProps} d="M14 4.7V8h3.3" />
      <path {...baseStrokeProps} d="M8.5 11h4.5M8.5 14h2.5" />
      <circle {...baseStrokeProps} cx="15.9" cy="15.4" r="2.6" />
      <path {...baseStrokeProps} d="m17.8 17.3 1.9 1.9" />
    </IconShell>
  );
}

export function OverviewIcon(props: SiemWpIconProps) {
  return (
    <IconShell {...props}>
      <rect {...baseStrokeProps} x="4.5" y="5" width="15" height="14" rx="3" />
      <path {...baseStrokeProps} d="M8 9h8M8 12h5.5M8 15h8" />
    </IconShell>
  );
}

export function SiemWpAgentIcon(props: SiemWpIconProps) {
  return (
    <IconShell {...props}>
      <rect {...baseStrokeProps} x="5.5" y="7.5" width="13" height="10" rx="3" />
      <path {...baseStrokeProps} d="M9.5 12h.05M14.45 12h.05M10.2 14.6h3.6" />
      <path {...baseStrokeProps} d="M12 7.5V5" />
    </IconShell>
  );
}

export function VulnerabilityIcon(props: SiemWpIconProps) {
  return (
    <IconShell {...props}>
      <ellipse {...baseStrokeProps} cx="12" cy="13.35" rx="3" ry="4.35" />
      <circle {...baseStrokeProps} cx="12" cy="8.35" r="1.85" />
      <path {...baseStrokeProps} d="M12 10.25v7.45" />
      <path {...baseStrokeProps} d="M10.75 7.05 9.25 5.65M13.25 7.05l1.5-1.4" />
      <path {...baseStrokeProps} d="M9.35 12H6.85M14.65 12h2.5M9.55 14.7 7.4 16M14.45 14.7 16.6 16" />
    </IconShell>
  );
}

export function FileIntegrityIcon(props: SiemWpIconProps) {
  return (
    <IconShell {...props}>
      <path {...baseStrokeProps} d="M7 4.5h7l3.5 3.5v11.5H7a1.8 1.8 0 0 1-1.8-1.8V6.3A1.8 1.8 0 0 1 7 4.5Z" />
      <path {...baseStrokeProps} d="M14 4.7V8h3.3" />
      <path {...baseStrokeProps} d="m8.6 14.4 1.8 1.8 4.2-4.5" />
    </IconShell>
  );
}

export function ScannerIcon(props: SiemWpIconProps) {
  return (
    <IconShell {...props}>
      <path {...baseStrokeProps} d="M6 8V6h2M16 6h2v2M18 16v2h-2M8 18H6v-2" />
      <path {...baseStrokeProps} d="M5.5 12h13" />
      <path {...baseStrokeProps} d="M8.5 9.5h7" />
    </IconShell>
  );
}

export function LoginAttackIcon(props: SiemWpIconProps) {
  return (
    <IconShell {...props}>
      <path {...baseStrokeProps} d="M8.2 10.2V8.6a3.8 3.8 0 0 1 7.6 0v1.6" />
      <rect {...baseStrokeProps} x="5.5" y="10.2" width="13" height="8.8" rx="2.4" />
      <path {...baseStrokeProps} d="M12 13.25v2.1" />
      <path {...baseStrokeProps} d="M18.4 5.2h2.1M17.45 3.4l1.1-1.65M17.45 7l1.1 1.65" />
    </IconShell>
  );
}

export function PluginChangeIcon(props: SiemWpIconProps) {
  return (
    <IconShell {...props}>
      <path {...baseStrokeProps} d="M9 5v3.5M15 5v3.5M7.5 8.5h9v3.25a4.5 4.5 0 0 1-9 0V8.5Z" />
      <path {...baseStrokeProps} d="M12 16.25v2.5" />
      <path {...baseStrokeProps} d="m16 16 2.4 2.4M18.4 16 16 18.4" />
    </IconShell>
  );
}

export function ThemeChangeIcon(props: SiemWpIconProps) {
  return (
    <IconShell {...props}>
      <circle {...baseStrokeProps} cx="12" cy="12" r="3.4" />
      <path {...baseStrokeProps} d="M12 4.2v2M12 17.8v2M4.2 12h2M17.8 12h2M6.45 6.45l1.45 1.45M16.1 16.1l1.45 1.45M17.55 6.45 16.1 7.9M7.9 16.1l-1.45 1.45" />
    </IconShell>
  );
}

export function CoreChangeIcon(props: SiemWpIconProps) {
  return (
    <IconShell {...props}>
      <circle {...baseStrokeProps} cx="12" cy="12" r="3" />
      <path {...baseStrokeProps} d="M12 5.25v2M12 16.75v2M5.25 12h2M16.75 12h2M7.25 7.25l1.4 1.4M15.35 15.35l1.4 1.4" />
    </IconShell>
  );
}

export function WebhookIcon(props: SiemWpIconProps) {
  return (
    <IconShell {...props}>
      <circle {...baseStrokeProps} cx="7.5" cy="8" r="2.2" />
      <circle {...baseStrokeProps} cx="16.5" cy="8" r="2.2" />
      <circle {...baseStrokeProps} cx="12" cy="16" r="2.2" />
      <path {...baseStrokeProps} d="M9.6 8h4.8M8.6 9.9l2.3 4.2M15.4 9.9l-2.3 4.2" />
    </IconShell>
  );
}

export function HardeningIcon(props: SiemWpIconProps) {
  return (
    <IconShell {...props}>
      <rect {...baseStrokeProps} x="5.1" y="7.1" width="6.2" height="3.6" />
      <rect {...baseStrokeProps} x="11.3" y="7.1" width="6.2" height="3.6" />
      <rect {...baseStrokeProps} x="7.2" y="10.7" width="6.2" height="3.6" />
      <rect {...baseStrokeProps} x="13.4" y="10.7" width="6.2" height="3.6" />
    </IconShell>
  );
}

export function EvidenceIcon(props: SiemWpIconProps) {
  return (
    <IconShell {...props}>
      <rect {...baseStrokeProps} x="5.8" y="4.5" width="12.4" height="15" rx="1.8" />
      <path {...baseStrokeProps} d="M8.5 8.5h7M8.5 12h5" />
      <path {...baseStrokeProps} d="m13.8 16 1.3 1.3 2.4-2.7" />
    </IconShell>
  );
}

export const siemwpProductIcons = {
  alert: AlertSignalIcon,
  overview: OverviewIcon,
  coreChange: CoreChangeIcon,
  evidence: EvidenceIcon,
  fileIntegrity: FileIntegrityIcon,
  hardening: HardeningIcon,
  heartbeat: HeartbeatIcon,
  ipBlock: IpBlockIcon,
  loginAttack: LoginAttackIcon,
  mitigationRule: MitigationRuleIcon,
  pluginChange: PluginChangeIcon,
  report: ClientReportIcon,
  risk: RiskGaugeIcon,
  scanner: ScannerIcon,
  shield: SiemWpShieldIcon,
  themeChange: ThemeChangeIcon,
  vulnerability: VulnerabilityIcon,
  webhook: WebhookIcon,
  wordpressSite: WordPressSiteIcon,
  agent: SiemWpAgentIcon,
} as const;

export type SiemWpProductIconName = keyof typeof siemwpProductIcons;

export function SiemWpProductIcon({ name, ...props }: SiemWpIconProps & { name: SiemWpProductIconName }) {
  const Icon = siemwpProductIcons[name];
  return <Icon {...props} />;
}
