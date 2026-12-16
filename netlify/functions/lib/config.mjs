// What the server needs to run, checked once when the function starts.
import { isProduction } from './security.mjs';

export function envStatus() {
  const mock = !!process.env.SC_MOCK && !isProduction();
  return {
    mock,
    scClientId: !!process.env.SC_CLIENT_ID,
    scClientSecret: !!process.env.SC_CLIENT_SECRET,
    inviteCode: !!process.env.INVITE_CODE,
    sessionSecret: !!process.env.SESSION_SECRET,
  };
}

export function missingEnv() {
  const e = envStatus();
  if (e.mock) return [];
  return [!e.scClientId && 'SC_CLIENT_ID', !e.scClientSecret && 'SC_CLIENT_SECRET', !e.sessionSecret && 'SESSION_SECRET'].filter(Boolean);
}
