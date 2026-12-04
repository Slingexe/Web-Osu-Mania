import { checkRateLimit } from "@/lib/api/ratelimit";
import { BEATMAP_API_PROVIDERS } from "@/lib/beatmapProviders";
import type { BeatmapApiProvider } from "@/lib/beatmapProviders";
import { createFileRoute } from "@tanstack/react-router";
import { env } from "cloudflare:workers";
import { corsHeaders } from "./-utils";

// How long to skip a mirror after each kind of failure, in seconds.
// KV rejects expirations shorter than 60 seconds.
const COOLDOWN = {
  rateLimited: 300, // used when a 429 has no usable Retry-After
  unavailable: 60, // 5xx, timeouts, network errors
} as const;

const HEADERS_TIMEOUT_MS = 15_000;

// Players with the IndexedDB cache (forced on while proxying) only hit this
// once per new set, and few songs are shorter than a minute
const PROXY_RATE_LIMIT = {
  limit: 5,
  windowMs: 5 * 60_000,
  bucket: "downloadBeatmap",
};

const cooldownKey = (provider: BeatmapApiProvider) =>
  `mirror_cooldown:${provider}`;

// PROXY_DISABLED_MIRRORS is a comma-separated list of hostnames
// (e.g. "catboy.best") that the proxy never contacts.
// Direct downloads from the browser are unaffected.
function getProxyProviders(): BeatmapApiProvider[] {
  const disabled = (process.env.PROXY_DISABLED_MIRRORS ?? "")
    .split(",")
    .map((host) => host.trim().toLowerCase())
    .filter(Boolean);

  return (Object.keys(BEATMAP_API_PROVIDERS) as BeatmapApiProvider[]).filter(
    (provider) =>
      !disabled.includes(new URL(BEATMAP_API_PROVIDERS[provider]).hostname),
  );
}

async function getCooldownEnd(provider: BeatmapApiProvider) {
  const value = await env.OSU_API.get(cooldownKey(provider));
  const end = Number(value);
  return value && end > Date.now() / 1000 ? end : null;
}

async function startCooldown(
  provider: BeatmapApiProvider,
  seconds: number,
  reason: string,
) {
  const duration = Math.ceil(Math.max(seconds, 60));
  const expiration = Math.ceil(Date.now() / 1000) + duration;
  console.warn(
    `[downloadBeatmap] Skipping ${provider} for ${duration}s: ${reason}`,
  );
  await env.OSU_API.put(cooldownKey(provider), expiration.toString(), {
    expiration,
  });
  return expiration;
}

// Retry-After is either a number of seconds or an HTTP date
function parseRetryAfter(value: string | null) {
  if (!value) return null;

  const seconds = Number(value);
  if (Number.isFinite(seconds)) return seconds;

  const date = Date.parse(value);
  return Number.isNaN(date) ? null : (date - Date.now()) / 1000;
}

function errorResponse(status: number, error: string, retryAfter?: number) {
  const headers = new Headers(corsHeaders);
  if (retryAfter) headers.set("Retry-After", Math.ceil(retryAfter).toString());
  return Response.json({ error }, { status, headers });
}

export const Route = createFileRoute("/api/downloadBeatmap")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const rateLimit = checkRateLimit(request, PROXY_RATE_LIMIT);
        if (!rateLimit.allowed) {
          return errorResponse(
            429,
            `Proxy Downloads is limited to ${PROXY_RATE_LIMIT.limit} beatmaps every ${PROXY_RATE_LIMIT.windowMs / 60_000} minutes. Try again in ${rateLimit.retryAfter} seconds.`,
            rateLimit.retryAfter,
          );
        }

        const requestUrl = new URL(request.url);
        const setId = requestUrl.searchParams.get("setId");

        if (!setId || !/^\d{1,10}$/.test(setId)) {
          return errorResponse(400, 'Missing or invalid "setId".');
        }

        // Some providers (catboy.best) reject requests without a User-Agent.
        // Name the site so providers can tell deployments apart.
        // SITE_URL overrides the origin for deployments behind a reverse proxy
        // that doesn't forward the Host header.
        const siteUrl = process.env.SITE_URL || requestUrl.origin;
        const userAgent = `WebOsuMania (+${siteUrl}; https://github.com/HecticKiwi/Web-Osu-Mania)`;

        let notFound = false;
        let soonestCooldownEnd: number | null = null;
        const noteCooldown = (end: number) => {
          soonestCooldownEnd = Math.min(soonestCooldownEnd ?? Infinity, end);
        };

        for (const provider of getProxyProviders()) {
          const cooldownEnd = await getCooldownEnd(provider);
          if (cooldownEnd) {
            noteCooldown(cooldownEnd);
            continue;
          }

          const url = BEATMAP_API_PROVIDERS[provider].replace("$setId", setId);

          // Time out waiting for headers only; a large set can take a while to stream
          const controller = new AbortController();
          const timeout = setTimeout(
            () => controller.abort(),
            HEADERS_TIMEOUT_MS,
          );

          let response: Response;
          try {
            response = await fetch(url, {
              headers: { "User-Agent": userAgent },
              signal: controller.signal,
            });
          } catch (error: any) {
            noteCooldown(
              await startCooldown(
                provider,
                COOLDOWN.unavailable,
                error?.name === "AbortError" ? "timed out" : String(error),
              ),
            );
            continue;
          } finally {
            clearTimeout(timeout);
          }

          if (response.ok && response.body) {
            const headers = new Headers(corsHeaders);
            for (const key of [
              "Content-Type",
              "Content-Length",
              "Content-Disposition",
            ]) {
              const value = response.headers.get(key);
              if (value) headers.set(key, value);
            }
            headers.set("X-Beatmap-Provider", provider);

            return new Response(response.body, { status: 200, headers });
          }

          // Free the connection; we don't need the error body
          await response.body?.cancel();

          const status = response.status;
          console.error(`[downloadBeatmap] ${url} -> ${status}`);

          if (status === 404 || status === 410) {
            // This mirror doesn't have the set; another one might
            notFound = true;
            continue;
          }

          if (status === 401 || status === 403) {
            // Could be a ban, but some mirrors (SayoBot) also send 403 for
            // sets they don't have. A cooldown here would let anyone bench a
            // mirror by requesting bogus IDs, so treat it as "not found" and
            // leave known bans to PROXY_DISABLED_MIRRORS.
            console.warn(
              `[downloadBeatmap] ${provider} returned ${status}. If this keeps happening for sets that exist, the server may be banned; add its hostname to PROXY_DISABLED_MIRRORS.`,
            );
            notFound = true;
            continue;
          }

          let seconds: number = COOLDOWN.unavailable;
          let reason = `${status}`;

          if (status === 429) {
            const retryAfter = parseRetryAfter(
              response.headers.get("Retry-After"),
            );
            seconds =
              retryAfter && retryAfter > 0 ? retryAfter : COOLDOWN.rateLimited;
            reason = "rate limited (429)";
          }

          noteCooldown(await startCooldown(provider, seconds, reason));
        }

        // A mirror on cooldown might still have the set, so only report
        // "not found" when every mirror was actually asked
        if (notFound && !soonestCooldownEnd) {
          return errorResponse(
            404,
            "None of the available beatmap mirrors have this beatmap set.",
          );
        }

        if (soonestCooldownEnd) {
          const retryAfter = soonestCooldownEnd - Date.now() / 1000;
          return errorResponse(
            503,
            `All beatmap mirrors are rate limiting or unavailable to this server. Try again in ${Math.ceil(retryAfter)} seconds, or turn off Proxy Downloads.`,
            retryAfter,
          );
        }

        return errorResponse(
          503,
          "All beatmap mirrors are unavailable to this server right now. Try again later, or turn off Proxy Downloads.",
        );
      },
    },
  },
});
