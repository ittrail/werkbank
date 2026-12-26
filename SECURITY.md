# Security policy

## Reporting a vulnerability

Please report a vulnerability privately, through GitHub: open the
[Security tab](https://github.com/ittrail/werkbank/security) of this repository and choose
**Report a vulnerability**. Only the maintainers see the report. Please do not open a public
issue for anything you believe can be exploited.

If you have no GitHub account, write to [office@ittrail.at](mailto:office@ittrail.at) instead.

A useful report says:

- the version you tested, or the commit when you built from source, and the operating system;
- which part is affected: the window, a connection to another device, the recorder or a package;
- for a connection: which side had which rights ("View only" or "Work", all or chosen projects);
- what you did, what happened and what you expected.

Leave invitation links, access codes, keys and other people's data out of the report. You can
write in English or German.

## Which versions get fixes

The newest release. A fix ships as a new release, older ones get none. If you wish, the release
notes name you.

## What belongs here

The program with a window, the core in `src/kern`, the connections in `src/remote`, the recorder and the
packages. The proxy, the service and the apps have their own repositories; if you are not sure
where something belongs, report it here. Please report flaws in Claude Code to Anthropic and flaws
in Electron, Node.js or another dependency to its maintainers.

[docs/VERBINDUNGEN.md](docs/VERBINDUNGEN.md) (German) describes the protocol, the pairing, what
sharing limits, and the limits we know of.

## Intended, not a finding

- **The built-in access code of the public proxy.** `PUBLIC_CODE` in `src/remote/types.ts` is in every copy of
  Werkbank on purpose. It belongs to the public proxy run by IT-Trail GmbH and is not a secret.
  It opens no computer and decrypts nothing. It only allows the proxy to lock out old versions
  later by changing the code. The program never sends it to another proxy.
- **Claude may work without asking.** If the launch options contain `--dangerously-skip-permissions`,
  Claude runs commands without permission. Up to version 1.2.1 this was the default, and an update keeps
  your options. The README says so.
- **"Work" means full power.** A connection that may work can do everything through agents and
  terminals that the account on the other computer can, outside the shared projects too. Only
  "View only" is limited to the chosen projects. A way out of "View only" is a finding.
- **What the proxy sees.** It knows which device IDs are online from which IP address, who is
  connected to whom, when, and how much is transferred. It can refuse, delay or cut connections.
  Reading or changing content, posing as a device or undoing a pairing would be a finding.
- **The recorder's input log** contains everything typed while it runs, passwords included. It is off
  by default, and the setting says what it does.
