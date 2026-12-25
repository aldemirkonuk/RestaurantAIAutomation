/** The linked accounts that open this one. */
export function SignInRows({ data }: { data: ProfileNextData }) {
  const [signInMsg, setSignInMsg] = useState<{ tone: 'error' | 'done'; text: string } | null>(null);
  const linked = data.linked;
  const lastCredential = data.credentialCount !== null && data.credentialCount <= 1;

  const unlink = async (provider: 'google' | 'microsoft', label: string) => {
    setSignInMsg(null);
    try {
      await data.unlinkProvider(provider);
      setSignInMsg({ tone: 'done', text: `${label} unlinked.` });
    } catch (e) {
      setSignInMsg({ tone: 'error', text: `${label} could not be unlinked — ${String((e as Error).message)}` });
    }
  };

  return (
    <>
      <ConnectionRow
        title="Google"
        subtitle={
          linked === null
            ? 'Unknown — the account record has not answered.'
            : linked.google
              ? 'Linked. You can sign in with Google.'
              : 'Not linked.'
        }
        state={linked === null ? 'unknown' : linked.google ? 'connected' : 'available'}
        value={linked === null ? undefined : linked.google ? 'Linked' : 'Not linked'}
        reason={
          linked?.google && lastCredential
            ? 'This is your only sign-in method, so it cannot be unlinked. Set a password first.'
            : null
        }
        controls={
          linked === null ? null : linked.google ? (
            <Btn
              onClick={() => void unlink('google', 'Google')}
              disabled={lastCredential}
              title={lastCredential ? 'Set a password first' : undefined}
            >
              Unlink
            </Btn>
          ) : (
            <GoogleLink
              onLinked={() => {
                void data.refreshLinked();
                setSignInMsg({ tone: 'done', text: 'Google linked.' });
              }}
              onError={(m) => setSignInMsg({ tone: 'error', text: `Google was not linked — ${m}` })}
            />
          )
        }
      />

      <ConnectionRow
        title="Microsoft"
        subtitle={
          linked === null
            ? 'Unknown — the account record has not answered.'
            : linked.microsoft
              ? 'Linked.'
              : 'Not linked.'
        }
        state={linked === null ? 'unknown' : linked.microsoft ? 'connected' : 'unavailable'}
        value={linked === null ? undefined : linked.microsoft ? 'Linked' : 'Not linked'}
        reason={
          linked?.microsoft
            ? lastCredential
              ? 'This is your only sign-in method, so it cannot be unlinked. Set a password first.'
              : null
            : 'Microsoft has a working route on our side but no sign-in button anywhere in the app, so it cannot be linked from here. Unlinking an existing Microsoft account does work.'
        }
        controls={
          linked?.microsoft ? (
            <Btn onClick={() => void unlink('microsoft', 'Microsoft')} disabled={lastCredential}>
              Unlink
            </Btn>
          ) : (
            <Btn disabled>Connect</Btn>
          )
        }
      />
      {signInMsg && <StatusLine tone={signInMsg.tone}>{signInMsg.text}</StatusLine>}
    </>
  );
}

/** The workspaces this person let Mudavym write to. */
export function ConnectionsRegister({ data }: { data: ProfileNextData }) {
  const [workMsg, setWorkMsg] = useState<{ tone: 'error' | 'done'; text: string } | null>(null);

  const disconnect = async (id: IntegrationId, label: string) => {
    setWorkMsg(null);
    try {
      await data.disconnectWorkspace(id);
      setWorkMsg({ tone: 'done', text: `${label} disconnected. The grant was revoked at the provider first.` });
    } catch (e) {
      setWorkMsg({ tone: 'error', text: `${label} could not be disconnected — ${String((e as Error).message)}` });
    }
  };

  return (
    <Register
      title="Connected to you"
      aside={data.connectedWorkspaceCount === null ? undefined : `${data.connectedWorkspaceCount} connected`}
      aboutLabel="What these may do"
      about={<p>Places Mudavym may write on your behalf. Narrow grants only — never your whole drive.</p>}
    >
      {data.workspaceState === 'loading' && <Note>Reading the connection register…</Note>}
      {data.workspaceState === 'error' && (
        <StatusLine tone="error">
          The integration catalogue could not be read ({data.workspaceError}), so this rail is
          empty for a reason that has nothing to do with what you have connected.{' '}
          <RetryLink onClick={data.refetchWorkspace} />
        </StatusLine>
      )}
      {data.connectionsUnreadable && (
        <StatusLine tone="error">
          The connection register did not answer — either the request failed, or it came
          back with no rows at all against a non-empty catalogue, which for that endpoint
          means the same thing. The rows below say “unknown”, not “not connected”.
        </StatusLine>
      )}
      {groupByProvider(data.workspace).map(([provider, rows]) => (
        <Fragment key={provider}>
          {rows.map((w) => (
            <ConnectionRow
              key={w.id}
              title={w.label.startsWith(provider) ? w.label : `${provider} ${w.label}`}
              subtitle={
                w.state === 'connected'
                  ? `${w.account ?? 'Account unnamed'} · connected ${fmtDay(w.connectedAt)}`
                  : w.description
              }
              state={w.state}
              reason={w.blockedReason}
              controls={
                w.state === 'connected' ? (
                  <Btn onClick={() => void disconnect(w.id, w.label)}>Disconnect</Btn>
                ) : w.state === 'available' ? (
                  <Link
                    to={`/authorize/${w.id}?returnPath=/profile`}
                    aria-label={`Connect ${w.label}`}
                    className="hl-btn"
                  >
                    Connect
                  </Link>
                ) : (
                  <Btn disabled>Connect</Btn>
                )
              }
              detailLabel={w.state === 'connected' ? 'What you granted' : 'What it would ask for'}
              detail={
                <div>
                  {w.state === 'connected' ? (
                    w.grantedScopes.length > 0 ? (
                      <ul>
                        {w.grantedScopes.map((s) => (
                          <li key={s}>{s}</li>
                        ))}
                      </ul>
                    ) : (
                      <Note>The grant recorded no scopes — {EM}.</Note>
                    )
                  ) : (
                    <ul>
                      {w.requestedScopes.map((s) => (
                        <li key={s.scope}>
                          <strong>{s.label}</strong> — {s.reason}
                        </li>
                      ))}
                    </ul>
                  )}
                  {w.notRequested.length > 0 && (
                    <Note>Never asked for: {w.notRequested.join('; ')}.</Note>
                  )}
                </div>
              }
            />
          ))}
        </Fragment>
      ))}
      {workMsg && <StatusLine tone={workMsg.tone}>{workMsg.text}</StatusLine>}
    </Register>
  );
}

/**
 * One heading per provider, one row — and one grant — per service under it.
 * The grants stay separate on purpose: grouping is the only thing this does.
 */
function groupByProvider<T extends { providerLabel: string }>(rows: T[]): [string, T[]][] {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const list = groups.get(row.providerLabel);
    if (list) list.push(row);
    else groups.set(row.providerLabel, [row]);
  }
  return [...groups];
}

export default ConnectionsRegister;
