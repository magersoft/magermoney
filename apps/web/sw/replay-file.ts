// Shared with the production build check. Older windows also import send-spend.
export const replayFile = (path: string) =>
  /^\/assets\/(?:send-spend|edit-conflict)-[\w-]+\.js$/.test(path);
