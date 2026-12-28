// Downloads a private calendar link safely: only from the expected site, with time and size limits.
// The link itself never appears in an error message.

const MAX_BYTES = 5_000_000;
// Local testing only: fetch from this address instead of the real site. Never set on the live project.
const TEST_ORIGIN = Deno.env.get('TRIPIT_TEST_ORIGIN');

/** An error whose message is safe and useful to show the person. */
export class FeedError extends Error {}

/** `normalize` returns null for any address that isn't an acceptable link, including after a redirect. */
export async function fetchCalendar(feedUrl: string, site: string, normalize: (url: string) => string | null): Promise<string> {
  let url = feedUrl;
  for (let hop = 0; hop < 4; hop++) {
    const target = TEST_ORIGIN ? TEST_ORIGIN + new URL(url).pathname : url;
    let res: Response;
    try {
      res = await fetch(target, { redirect: 'manual', signal: AbortSignal.timeout(20_000), headers: { Accept: 'text/calendar' } });
    } catch {
      throw new FeedError(`Couldn't reach ${site}. Try again in a few minutes.`);
    }
    if (res.status >= 300 && res.status < 400) {
      await res.body?.cancel();
      const next = normalize(new URL(res.headers.get('location') ?? '', url).href);
      if (!next) throw new FeedError(`${site} didn't accept this link. Copy the link again.`);
      url = next;
      continue;
    }
    if ([401, 403, 404, 410].includes(res.status)) {
      await res.body?.cancel();
      throw new FeedError(`${site} didn't accept this link. If you reset it there, disconnect and paste the new one.`);
    }
    if (!res.ok || !res.body) throw new FeedError(`${site} had a problem (error ${res.status}). Try again later.`);

    const decoder = new TextDecoder();
    let text = '';
    let size = 0;
    for await (const chunk of res.body) {
      size += chunk.length;
      if (size > MAX_BYTES) throw new FeedError(`The ${site} calendar is too large to read.`);
      text += decoder.decode(chunk, { stream: true });
    }
    return text + decoder.decode();
  }
  throw new FeedError(`Couldn't reach ${site}. Try again in a few minutes.`);
}
