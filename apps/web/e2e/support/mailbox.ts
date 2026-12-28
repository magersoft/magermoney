import { expect } from '@playwright/test';

/** The link in the letter as it came, from the mailbox of the local stack. The letter is taken out of it. */
export async function letterTo(auth: string, email: string) {
  const box = auth.replace(/:\d+$/, ':54324');
  const about = `query=${encodeURIComponent(`to:${email}`)}`;
  let id: string | undefined;
  await expect
    .poll(async () => {
      const found = await (await fetch(`${box}/api/v1/search?${about}`)).json();
      return (id = found.messages[0]?.ID);
    })
    .toBeTruthy();
  const { HTML } = await (await fetch(`${box}/api/v1/message/${id}`)).json();
  await fetch(`${box}/api/v1/search?${about}`, { method: 'DELETE' });
  return (HTML as string).match(/href="([^"]+verify[^"]+)"/)![1]!.replaceAll('&amp;', '&');
}
