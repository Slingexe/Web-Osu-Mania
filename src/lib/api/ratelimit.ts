type RateLimitOptions = {
  limit: number; // Number of allowed requests
  windowMs: number; // Window in ms (e.g. 60000 for 1 min)
  // So (60, 60000) means 60 requests per minute
  bucket?: string; // Routes with different limits need separate buckets
};

const DEFAULT_OPTIONS: RateLimitOptions = {
  limit: 25,
  windowMs: 60000, // 1 minute
};

const ipCache = new Map<string, number[]>();

function getClientIp(req: Request): string {
  const trustCf = process.env.TRUST_CF_CONNECTING_IP === "false";

  const ip =
    (trustCf ? req.headers.get("cf-connecting-ip") : "") ||
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    req.headers.get("x-real-ip");

  if (!ip) {
    throw new Error("Unable to determine client IP for rate limiting.");
  }

  return ip;
}

/**
 * Returns whether the request is allowed, and if not, how many seconds
 * until the oldest counted request leaves the window.
 */
export function checkRateLimit(
  req: Request,
  { limit, windowMs, bucket = "default" }: RateLimitOptions = DEFAULT_OPTIONS,
): { allowed: boolean; retryAfter: number } {
  if (process.env.NODE_ENV === "development") {
    return { allowed: true, retryAfter: 0 };
  }

  const now = Date.now();
  const ip = getClientIp(req);
  const key = `${bucket}:${ip}`;

  const timestamps = (ipCache.get(key) || []).filter(
    (ts) => now - ts < windowMs,
  );

  if (timestamps.length >= limit) {
    // Rejected requests aren't recorded, otherwise retrying would keep
    // pushing the window forward and the client would never get unblocked
    ipCache.set(key, timestamps);

    console.warn(
      `[RateLimit] Limit exceeded: bucket=${bucket}, IP=${ip}, Time=${new Date(now).toISOString()}, Count=${timestamps.length}/${limit}`,
    );

    return {
      allowed: false,
      retryAfter: Math.ceil((timestamps[0] + windowMs - now) / 1000),
    };
  }

  timestamps.push(now);
  ipCache.set(key, timestamps);

  return { allowed: true, retryAfter: 0 };
}

export function rateLimit(req: Request, options?: RateLimitOptions): boolean {
  return checkRateLimit(req, options).allowed;
}
