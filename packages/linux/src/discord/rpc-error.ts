import { IntegrationError } from '../errors.ts';

/** Preserve the diagnostic code; never echo arbitrary remote payloads or credentials. */
export const rpcError = (command: string, data: unknown): IntegrationError => {
  const record = data !== null && typeof data === 'object' ? (data as Record<string, unknown>) : {};
  const code =
    typeof record.code === 'number' && Number.isSafeInteger(record.code) ? record.code : undefined;
  const detail = typeof record.message === 'string' ? record.message : '';
  const reason =
    code === 4007
      ? 'invalid application ID.'
      : code === 4008
        ? 'OAuth origin refused.'
        : code === 4009
          ? 'token invalid or revoked: authorize the app again in Settings › Plugins.'
          : code === 4006
            ? 'missing RPC permission for this app or account.'
            : code === 5000 && /redirect uri cannot be used/i.test(detail)
              ? 'RPC OAuth rejects an explicit redirect_uri.'
              : code === 5000 && /redirect_uri/i.test(detail)
                ? 'missing redirect URI: add it under OAuth2 › Redirects in the Developer Portal.'
                : code === 5000 && /invalid_scope/i.test(detail)
                  ? 'OAuth scopes refused: Discord must grant this app RPC access.'
                  : code === 5000 && /access_denied/i.test(detail)
                    ? 'authorization denied in Discord.'
                    : code === 5000
                      ? 'OAuth failed: check the app in the Developer Portal.'
                      : 'command refused.';
  return new IntegrationError({
    message: `Discord RPC ${command}${code === undefined ? '' : ` (${code})`}: ${reason}`,
  });
};
