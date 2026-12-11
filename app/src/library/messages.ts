import type { CallbackOutcome } from './auth/callback';
import type { ConfigProblem } from './config';
import type { Coverage } from './types';

function plural(n: number, one: string, many: string): string {
  return `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`;
}

/** "312 of 450 artists on the map". Genre names in a pasted list count as entries on the map too. */
export function coverageText(c: Coverage): string {
  const onMap = c.matched + c.genres;
  const noun = c.genres > 0 ? 'entries' : c.total === 1 ? 'artist' : 'artists';
  return `${onMap.toLocaleString('en-GB')} of ${c.total.toLocaleString('en-GB')} ${noun} on the map`;
}

/** The reasons behind the gap, only for the counts that are not zero. */
export function coverageDetails(c: Coverage): string[] {
  const out: string[] = [];
  if (c.genres > 0) out.push(`${plural(c.genres, 'entry was', 'entries were')} read as a genre name`);
  if (c.ambiguous > 0) out.push(`${plural(c.ambiguous, 'name fits', 'names fit')} more than one artist, so ${c.ambiguous === 1 ? 'it was' : 'they were'} left out`);
  if (c.unmatched > 0) out.push(`${plural(c.unmatched, 'artist is', 'artists are')} not on the map`);
  if (c.unnamed > 0) out.push(`${plural(c.unnamed, 'entry has', 'entries have')} no name`);
  return out;
}

export function configMessage(p: ConfigProblem): string {
  switch (p.reason) {
    case 'no-client-id':
      return 'Spotify login is not set up in this build.';
    case 'wrong-origin':
      return `Spotify only accepts a redirect to ${p.open}, so open the map at that address to log in.`;
    case 'insecure-redirect':
      return 'Spotify login needs an https address, or http on 127.0.0.1.';
  }
}

export interface Message {
  tone: 'info' | 'error';
  text: string;
}

/** What to tell the visitor after they return from the login page. */
export function callbackMessage(o: CallbackOutcome): Message | null {
  switch (o.status) {
    case 'none':
    case 'signed-in':
      return null;
    case 'denied':
      return { tone: 'info', text: 'Login cancelled. Nothing was shared.' };
    case 'failed':
      switch (o.reason) {
        case 'state-mismatch':
        case 'tampered':
          return { tone: 'error', text: 'The login did not check out, so it was ignored. Please try again.' };
        case 'no-pending':
        case 'expired':
          return { tone: 'error', text: 'That login link is no longer valid. Please start again.' };
        case 'storage-blocked':
          return { tone: 'error', text: 'Your browser blocks the storage the login needs, so it could not finish.' };
        case 'provider-error':
          return { tone: 'error', text: 'Spotify reported a problem with the login. Please try again.' };
        case 'exchange-failed':
          return { tone: 'error', text: 'The login could not be completed. Please try again.' };
      }
  }
}

export function loginStartMessage(reason: 'storage-blocked' | 'crypto'): Message {
  return reason === 'storage-blocked'
    ? { tone: 'error', text: 'Your browser blocks the storage the login needs, so it cannot start. Pasting a list still works.' }
    : { tone: 'error', text: 'This browser cannot make the secure codes the login needs. Pasting a list still works.' };
}

export type LoadFailureReason = 'names-unavailable' | 'rate-limited' | 'unauthorised' | 'forbidden' | 'network' | 'bad-response' | 'empty' | 'signed-out';

export type PlaylistFailureReason = LoadFailureReason | 'albums-unavailable' | 'nothing-found' | 'cancelled';

export const CANCELLED_MESSAGE: Message = { tone: 'info', text: 'Cancelled. Nothing was created.' };
export const EMPTY_NAME_MESSAGE: Message = { tone: 'error', text: 'Give the playlist a name before creating it.' };
export const UNCERTAIN_PLAYLIST_MESSAGE: Message = { tone: 'error', text: 'The playlist may have been created. Check Spotify before trying again.' };

/** What went wrong while planning, finding tracks or creating a playlist. */
export function playlistFailureMessage(reason: PlaylistFailureReason, retryAfterMs?: number): Message {
  switch (reason) {
    case 'albums-unavailable':
      return { tone: 'error', text: 'The album list could not be loaded, so no playlist can be planned. Check your connection and try again.' };
    case 'nothing-found':
      return { tone: 'info', text: 'No albums with a Spotify link were found for this selection. Try other genres or artists.' };
    case 'cancelled':
      return CANCELLED_MESSAGE;
    case 'forbidden':
      return { tone: 'error', text: 'Spotify did not allow this. Playlist permission may not have been given, or the app is still in development mode.' };
    default:
      return loadFailureMessage(reason, retryAfterMs);
  }
}

/** The playlist exists, but adding tracks stopped part-way. */
export function partialPlaylistMessage(added: number, of: number, reason: LoadFailureReason, retryAfterMs?: number): Message {
  const why = playlistFailureMessage(reason, retryAfterMs).text;
  return { tone: 'error', text: `The playlist was created, but only ${added.toLocaleString('en-GB')} of ${of.toLocaleString('en-GB')} tracks were added. ${why} You can finish it or remove it in Spotify.` };
}

export function loadFailureMessage(reason: LoadFailureReason, retryAfterMs?: number): Message {
  switch (reason) {
    case 'rate-limited': {
      const secs = Math.max(1, Math.ceil((retryAfterMs ?? 30_000) / 1000));
      const wait = secs >= 90 ? `${Math.ceil(secs / 60)} minutes` : `${secs} seconds`;
      return { tone: 'error', text: `Spotify asked to slow down. Try again in about ${wait}.` };
    }
    case 'unauthorised':
    case 'signed-out':
      return { tone: 'error', text: 'Your Spotify session has ended. Log in again to continue.' };
    case 'forbidden':
      return { tone: 'error', text: 'Spotify would not share this account. While the app is in development mode, only people added to it can log in.' };
    case 'network':
      return { tone: 'error', text: 'Spotify could not be reached. Check your connection and try again.' };
    case 'bad-response':
      return { tone: 'error', text: 'Spotify sent something unexpected, so nothing was loaded.' };
    case 'names-unavailable':
      return { tone: 'error', text: 'The artist names are still loading. Try again in a moment.' };
    case 'empty':
      return { tone: 'info', text: 'No artist names found. Paste one artist per line.' };
  }
}
