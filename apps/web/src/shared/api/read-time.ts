/**
 * How long a read waits for the server. Telling the person and giving up are
 * two things: a server that is slow is still heard, from the one request, and
 * the person knows meanwhile that nothing has come. Only reads: what became of
 * a write that is given up nobody knows.
 *
 * What is counted is silence, not the whole read. The first word of an answer
 * ends it, and each piece of a body does so again: a large answer on a poor
 * connection takes as long as it takes.
 */

/** A read this long without a sign of the server is told of (`ReadWatch`), and goes on. */
export const TELL_AFTER = 12_000;
/** And this long without one, it is given up. */
export const GIVE_UP_AFTER = 60_000;
/** A timer this late is one of a device that slept. */
const SLEPT = 5000;

/** The server took a read and stayed silent. As good as lost, and asked again later. */
export class NoAnswerError extends TypeError {
  constructor() {
    super('The server did not answer in time');
    this.name = 'NoAnswerError';
  }
}

/** Who wants to know of one read: `late` once it has waited too long, `heard` if the server speaks after that. */
export interface ReadWatch {
  /** Somebody still waits for it. One made before a sign-out must not be asked anew after it. */
  wanted(): boolean;
  late(): void;
  heard(): void;
}

type Send = (signal: AbortSignal) => Promise<Response>;

/**
 * Time in which nobody looked, or the device slept, is not held against the
 * server: the phone may have dropped the connection meanwhile, and then the
 * answer is not coming. So a read that is out of time when the person is back is
 * asked anew, without a word.
 */
export async function readInTime(send: Send, watch?: ReadWatch): Promise<Response> {
  const read = { told: false };
  for (;;) {
    const answer = await attempt(send, read, watch);
    if (answer) return answer;
  }
}

/** One request. `null`: it is to be made anew. */
function attempt(send: Send, read: { told: boolean }, watch?: ReadWatch): Promise<Response | null> {
  return new Promise((resolve, reject) => {
    const request = new AbortController();
    let ended = false;
    let heardAt = Date.now();
    let due = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const end = (settle: () => void) => {
      if (ended) return;
      ended = true;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', back);
      settle();
    };
    const drop = (settle: () => void) =>
      end(() => {
        settle();
        request.abort();
      });
    const left = () => {
      /* The clock can be put back, and then the wait counts from now. */
      heardAt = Math.min(heardAt, Date.now());
      return heardAt + GIVE_UP_AFTER - Date.now();
    };
    const wait = () => {
      clearTimeout(timer);
      const ms = Math.max(0, read.told ? left() : Math.min(TELL_AFTER, left()));
      due = Date.now() + ms;
      timer = setTimeout(ring, ms);
    };
    const back = () => {
      if (document.hidden) return;
      if (left() > 0) wait();
      else if (watch?.wanted() ?? true) drop(() => resolve(null));
      else drop(() => reject(new NoAnswerError()));
    };
    const ring = () => {
      if (document.hidden) return;
      if (Date.now() - due > SLEPT) return back();
      if (left() <= 0) return drop(() => reject(new NoAnswerError()));
      if (!read.told) {
        read.told = true;
        watch?.late();
      }
      wait();
    };
    const sign = () => {
      if (ended) return;
      heardAt = Date.now();
      if (read.told) {
        read.told = false;
        watch?.heard();
      }
      wait();
    };
    /* An answer is there once all of it is: the body can stop half way too. */
    const whole = async () => {
      const res = await send(request.signal);
      sign();
      const body = res.clone().body?.getReader();
      while (body && !(await body.read()).done) sign();
      return res;
    };

    document.addEventListener('visibilitychange', back);
    wait();
    whole().then(
      (res) => end(() => resolve(res)),
      (error: unknown) => end(() => reject(error as Error)),
    );
  });
}
