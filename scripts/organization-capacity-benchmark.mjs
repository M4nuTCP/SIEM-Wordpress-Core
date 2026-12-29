import { performance } from "node:perf_hooks";

const organizations = Number(process.env.ORGANIZATIONS || 500);
const membersPerOrganization = Number(process.env.MEMBERS_PER_ORG || 5);
const domainsPerOrganization = Number(process.env.DOMAINS_PER_ORG || 500);

const now = Date.now();
const orgs = Array.from({ length: organizations }, (_, index) => ({
  id: `org-${index + 1}`,
  name: `Organization ${index + 1}`,
  created_at: new Date(now - index * 60_000).toISOString(),
}));

const profiles = orgs.flatMap((org, orgIndex) =>
  Array.from({ length: membersPerOrganization }, (_, memberIndex) => ({
    user_id: `user-${orgIndex + 1}-${memberIndex + 1}`,
    organization_id: org.id,
    email: `user${memberIndex + 1}@org${orgIndex + 1}.test`,
  })),
);

const subscriptions = orgs.map((org, index) => ({
  organization_id: org.id,
  owner_user_id: profiles[index * membersPerOrganization].user_id,
  subscription_status: "active",
  tier_name: index % 2 === 0 ? "Profile A" : "Profile B",
  max_domains: domainsPerOrganization + 100,
  monthly_cost: 0,
}));

const sites = orgs.flatMap((org, orgIndex) =>
  Array.from({ length: domainsPerOrganization }, (_, domainIndex) => ({
    id: `site-${orgIndex + 1}-${domainIndex + 1}`,
    user_id: profiles[orgIndex * membersPerOrganization + (domainIndex % membersPerOrganization)].user_id,
    status: domainIndex % 20 === 0 ? "inactive" : "active",
  })),
);

const started = performance.now();

const profileToOrg = new Map(profiles.map((profile) => [profile.user_id, profile.organization_id]));
const summaries = new Map(orgs.map((org) => [org.id, {
  organization_id: org.id,
  organization_name: org.name,
  member_count: 0,
  domain_count: 0,
  active_domain_count: 0,
  subscription: null,
}]));

for (const profile of profiles) {
  const summary = summaries.get(profile.organization_id);
  if (summary) summary.member_count += 1;
}

for (const site of sites) {
  const organizationId = profileToOrg.get(site.user_id);
  const summary = organizationId ? summaries.get(organizationId) : null;
  if (!summary) continue;
  summary.domain_count += 1;
  if (site.status === "active") summary.active_domain_count += 1;
}

for (const subscription of subscriptions) {
  const summary = summaries.get(subscription.organization_id);
  if (summary) summary.subscription = subscription;
}

const elapsedMs = performance.now() - started;
const summaryRows = Array.from(summaries.values());
const rawPayloadBytes = Buffer.byteLength(JSON.stringify({ orgs, profiles, subscriptions, sites }));
const summaryPayloadBytes = Buffer.byteLength(JSON.stringify(summaryRows));

console.log(JSON.stringify({
  input: {
    organizations,
    membersPerOrganization,
    domainsPerOrganization,
    totalProfiles: profiles.length,
    totalDomains: sites.length,
  },
  result: {
    summaryRows: summaryRows.length,
    elapsedMs: Number(elapsedMs.toFixed(2)),
    rawPayloadKb: Number((rawPayloadBytes / 1024).toFixed(2)),
    summaryPayloadKb: Number((summaryPayloadBytes / 1024).toFixed(2)),
    compressionFactor: Number((rawPayloadBytes / summaryPayloadBytes).toFixed(1)),
  },
}, null, 2));
