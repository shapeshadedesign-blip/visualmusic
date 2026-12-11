const MBID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Cover Art Archive front cover (250 px) for a MusicBrainz release group id, or null for anything that is not a UUID. */
export function coverUrl(mbid: string): string | null {
  return MBID.test(mbid) ? `https://coverartarchive.org/release-group/${mbid}/front-250` : null;
}
