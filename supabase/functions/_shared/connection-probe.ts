import { request as httpsRequest } from "node:https";
import { request as httpRequest } from "node:http";
import { lookup } from "node:dns/promises";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { Buffer } from "node:buffer";
import { parseIPv4, parseIPv6 } from "../../../src/utils/ipAddress.ts";
import { connectionObservation } from "../../../src/utils/connectionHealth.ts";

export function isPublicProbeAddress(address: string): boolean {
  const v4 = parseIPv4(address);
  if (v4) {
    const [a, b, c] = v4;
    return !(a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && (b === 168 || b === 0 || b === 2)) ||
      (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
      (a === 203 && b === 0 && c === 113));
  }
  const v6 = parseIPv6(address);
  // Only global unicast, excluding documentation, Teredo, 6to4 and special-use /23.
  return !!v6 && (v6[0] & 0xe000) === 0x2000 && v6[0] !== 0x2002 &&
    !(v6[0] === 0x2001 && (v6[1] < 0x200 || v6[1] === 0xdb8));
}
class UnsafeProbeTarget extends Error {}
export function probeBase(domain: string): URL {
  if (/^[a-z][a-z0-9+.-]*:/i.test(domain) && !/^https?:\/\//i.test(domain)) {
    throw new UnsafeProbeTarget();
  }
  const url = new URL(
    domain.startsWith("http://") || domain.startsWith("https://")
      ? domain
      : `https://${domain}`,
  );
  const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (
    !["http:", "https:"].includes(url.protocol) || url.username ||
    url.password || url.search || url.hash ||
    (url.port && !["80", "443"].includes(url.port)) || !host ||
    host === "localhost" || host.endsWith(".local") ||
    host.endsWith(".localhost")
  ) throw new UnsafeProbeTarget();
  if ((parseIPv4(host) || parseIPv6(host)) && !isPublicProbeAddress(host)) {
    throw new UnsafeProbeTarget();
  }
  url.pathname = url.pathname.replace(/\/+$/, "");
  return url;
}
export type ProbeResponse = { status: number; body: string };
export type ProbeTransport = (
  url: URL,
  body?: string,
  headers?: Record<string, string>,
) => Promise<ProbeResponse>;

/** Resolve once, reject all non-public answers, and pin the actual socket to that answer.
 * Keep the original hostname for Host/SNI and certificate validation. No redirects,
 * cookies, ambient proxy, TLS downgrade or unbounded response bodies. */
export const publicProbeRequest: ProbeTransport = async (
  url,
  body,
  headers = {},
) => {
  probeBase(url.origin); // also validates literal IPs before opening a socket
  const host = url.hostname.replace(/^\[|\]$/g, "");
  let dnsTimer: ReturnType<typeof setTimeout> | undefined;
  const addresses = await Promise.race([
    lookup(host, { all: true }),
    new Promise<never>((_, reject) => {
      dnsTimer = setTimeout(() => reject(new Error("dns_timeout")), 2000);
    }),
  ]).finally(() => clearTimeout(dnsTimer));
  if (
    !addresses.length || addresses.some((a) => !isPublicProbeAddress(a.address))
  ) throw new UnsafeProbeTarget();
  const target = addresses[0];
  return await new Promise((resolve, reject) => {
    const send = url.protocol === "https:" ? httpsRequest : httpRequest;
    let settled = false;
    const done = (err: Error | null, value?: ProbeResponse) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (err) reject(err);
      else resolve(value!);
    };
    const req = send(url, {
      method: body === undefined ? "GET" : "POST",
      agent: false,
      rejectUnauthorized: true,
      headers: {
        "User-Agent": "SIEMWP-Connection-Check/1.0",
        "Cache-Control": "no-cache",
        "Accept": "application/json,text/html",
        "Connection": "close",
        ...headers,
      },
      lookup: (_hostname, opts, cb) => {
        if (opts.all) cb(null, [target]);
        else cb(null, target.address, target.family);
      },
    }, (res) => {
      const chunks: Uint8Array[] = [];
      let size = 0;
      if (body === undefined) {
        done(null, { status: res.statusCode || 0, body: "" });
        res.destroy();
        return;
      }
      res.on("data", (chunk: Uint8Array) => {
        size += chunk.length;
        if (size > 8192) {
          done(new Error("response_too_large"));
          res.destroy();
        } else chunks.push(chunk);
      });
      res.on(
        "end",
        () =>
          done(null, {
            status: res.statusCode || 0,
            body: Buffer.concat(chunks).toString("utf8"),
          }),
      );
      res.on("error", (e) => done(e));
    });
    const timer = setTimeout(() => {
      done(new Error("request_timeout"));
      req.destroy();
    }, 5000);
    req.on("error", (e) => done(e));
    req.end(body);
  });
};

export async function probeConnection(
  site: { id: string; domain: string; api_key: string },
  transport: ProbeTransport = publicProbeRequest,
) {
  let base: URL;
  try {
    base = probeBase(site.domain);
  } catch {
    return connectionObservation(false, null, false);
  }
  if (site.api_key) {
    const nonce = randomBytes(16).toString("hex");
    const body = JSON.stringify({
      nonce,
      timestamp: Math.floor(Date.now() / 1000),
    });
    const signature = createHmac("sha256", site.api_key).update(body).digest(
      "base64",
    );
    const urls = [
      new URL(
        base.toString().replace(/\/$/, "") +
          "/wp-json/siem-wordpress/v1/connection-health",
      ),
      new URL(
        base.toString().replace(/\/$/, "") +
          "/?rest_route=%2Fsiem-wordpress%2Fv1%2Fconnection-health",
      ),
    ];
    for (const url of urls) {
      try {
        const response = await transport(url, body, {
          "Content-Type": "application/json",
          "x-site-id": site.id,
          "x-signature": signature,
        });
        if (response.status !== 200) continue;
        const value = JSON.parse(response.body);
        const expected = createHmac("sha256", site.api_key).update(
          `health-v1|${site.id}|${nonce}|active`,
        ).digest("hex");
        if (
          value.version === 1 && value.site_id === site.id &&
          value.nonce === nonce && value.state === "active" &&
          typeof value.proof === "string" &&
          /^[a-f0-9]{64}$/.test(value.proof) &&
          timingSafeEqual(Buffer.from(value.proof), Buffer.from(expected))
        ) return connectionObservation(true, null, false);
      } catch (error) {
        if (error instanceof UnsafeProbeTarget) {
          return connectionObservation(false, null, false);
        }
      }
    }
  }
  try {
    const response = await transport(base);
    return connectionObservation(false, response.status, true);
  } catch (error) {
    return connectionObservation(
      false,
      null,
      !(error instanceof UnsafeProbeTarget),
    );
  }
}
