export function assetUrl(input: string, origin?: string) {
  const path = input.trim();
  if (/^https:\/\/[^/\s?#]+(?:\/|$)/i.test(path)) return path;
  if (/^\/menu\/[a-z0-9_-]+\.svg$/i.test(path)) return path;
  if (origin && /^\/assets\/[a-z0-9_./-]+$/i.test(path) && !path.includes('..')) {
    return origin.replace(/\/$/, '') + path;
  }
  return undefined;
}
