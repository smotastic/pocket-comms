import { describe, expect, it } from 'vitest';
import {
  installPaths,
  launchdPlist,
  nodeVersionSupported,
  parseArguments,
  releasesToPrune,
  serviceOf,
  systemdUnit,
  type ServiceSettings,
} from './service.js';

describe('parseArguments', () => {
  it('reads the port and the login of install, and nothing else', () => {
    expect(parseArguments(['install', '--port', '4500', '--login', 'me@github'])).toEqual({
      _tag: 'Install',
      port: '4500',
      login: 'me@github',
    });
    expect(parseArguments(['install', '--no-agent-hooks', '--port', '4500'])).toEqual({
      _tag: 'Install',
      port: '4500',
      agentHooks: false,
    });
    expect(parseArguments(['upgrade', 'a.tar.gz', '--no-agent-hooks'])).toEqual({
      _tag: 'Upgrade',
      tarball: 'a.tar.gz',
      agentHooks: false,
    });
    expect(parseArguments(['install', '--port'])._tag).toBe('Wrong');
    expect(parseArguments(['install', '--colour', 'red'])._tag).toBe('Wrong');
  });

  it('reads the four commands and help', () => {
    expect(parseArguments(['install'])).toEqual({ _tag: 'Install' });
    expect(parseArguments(['upgrade', '/tmp/pocket-comms-0.12.0.tar.gz'])).toEqual({
      _tag: 'Upgrade',
      tarball: '/tmp/pocket-comms-0.12.0.tar.gz',
    });
    expect(parseArguments(['status'])).toEqual({ _tag: 'Status' });
    expect(parseArguments(['open'])).toEqual({ _tag: 'Open' });
    expect(parseArguments(['herdr'])).toEqual({ _tag: 'Herdr' });
    expect(parseArguments(['herdr', '--to', '/h', '--server', 'https://x'])).toEqual({
      _tag: 'Herdr',
      to: '/h',
      server: 'https://x',
    });
    expect(parseArguments(['herdr', '--colour'])._tag).toBe('Wrong');
    expect(parseArguments(['uninstall'])).toEqual({ _tag: 'Uninstall' });
    expect(parseArguments([])).toEqual({ _tag: 'Help' });
    expect(parseArguments(['help'])).toEqual({ _tag: 'Help' });
    expect(parseArguments(['--help'])).toEqual({ _tag: 'Help' });
  });

  it('refuses an unknown command and an upgrade without its tarball', () => {
    expect(parseArguments(['deploy'])).toEqual({
      _tag: 'Wrong',
      reason: 'Unknown command deploy.',
    });
    expect(parseArguments(['upgrade'])).toEqual({
      _tag: 'Wrong',
      reason: 'upgrade needs the path of a tarball.',
    });
    expect(parseArguments(['status', 'extra'])).toEqual({
      _tag: 'Wrong',
      reason: 'status takes no arguments.',
    });
  });
});

describe('installPaths', () => {
  it('keeps the releases below ~/.local/share/pocket-comms unless COMMS_INSTALL_DIR names a folder', () => {
    expect(installPaths({}, '/home/owner')).toEqual({
      root: '/home/owner/.local/share/pocket-comms',
      releases: '/home/owner/.local/share/pocket-comms/releases',
      current: '/home/owner/.local/share/pocket-comms/current',
    });
    expect(installPaths({ COMMS_INSTALL_DIR: '/srv/comms' }, '/home/owner').current).toBe(
      '/srv/comms/current',
    );
  });
});

describe('nodeVersionSupported', () => {
  it('needs Node.js 26 or newer', () => {
    expect(nodeVersionSupported('26.0.0')).toBe(true);
    expect(nodeVersionSupported('27.3.1')).toBe(true);
    expect(nodeVersionSupported('24.11.0')).toBe(false);
    expect(nodeVersionSupported('nonsense')).toBe(false);
  });
});

const settings: ServiceSettings = {
  node: '/opt/homebrew/bin/node',
  current: '/Users/owner/.local/share/pocket-comms/current',
  path: '/opt/homebrew/bin:/usr/bin:/bin',
  log: '/Users/owner/Library/Logs/pocket-comms/server.log',
};

describe('serviceOf', () => {
  it('is a launchd agent on macOS and a systemd user unit on Linux', () => {
    expect(serviceOf('darwin', '/Users/owner')).toEqual({
      kind: 'launchd',
      label: 'dev.pocket-comms.server',
      file: '/Users/owner/Library/LaunchAgents/dev.pocket-comms.server.plist',
      log: '/Users/owner/Library/Logs/pocket-comms/server.log',
    });
    expect(serviceOf('linux', '/home/owner')).toEqual({
      kind: 'systemd',
      label: 'pocket-comms.service',
      file: '/home/owner/.config/systemd/user/pocket-comms.service',
      log: '/home/owner/.local/state/pocket-comms/server.log',
    });
  });
});

describe('launchdPlist', () => {
  it("runs current's server with this Node, keeps it alive and passes the settings", () => {
    const plist = launchdPlist({
      ...settings,
      folders: { COMMS_SETTINGS_DIR: '/Users/o&wner/<comms>' },
    });

    expect(plist).toContain('<string>dev.pocket-comms.server</string>');
    expect(plist).toContain(
      [
        '<string>/opt/homebrew/bin/node</string>',
        '<string>--enable-source-maps</string>',
        `<string>${settings.current}/dist/main.js</string>`,
      ].join('\n\t\t'),
    );
    expect(plist).toContain(
      '<key>COMMS_SETTINGS_DIR</key>\n\t\t<string>/Users/o&amp;wner/&lt;comms&gt;</string>',
    );
    expect(plist).toContain('<key>COMMS_SERVICE</key>\n\t\t<string>1</string>');
    expect(plist).not.toContain('COMMS_CONFIG');
    expect(plist).toContain(
      `<key>COMMS_WEB_DIST</key>\n\t\t<string>${settings.current}/web</string>`,
    );
    expect(plist).toContain(
      `<key>COMMS_WEB_DIST</key>\n\t\t<string>${settings.current}/web</string>`,
    );
    expect(plist).toContain(`<key>PATH</key>\n\t\t<string>${settings.path}</string>`);
    expect(plist).toContain('<key>RunAtLoad</key>\n\t<true/>');
    expect(plist).toContain('<key>KeepAlive</key>\n\t<true/>');
    expect(plist).toContain('<key>ProcessType</key>\n\t<string>Interactive</string>');
    expect(plist).toContain(`<key>StandardOutPath</key>\n\t<string>${settings.log}</string>`);
    expect(plist).toContain(`<key>StandardErrorPath</key>\n\t<string>${settings.log}</string>`);
  });
});

describe('systemdUnit', () => {
  it("runs current's server with this Node, restarts it and passes the settings", () => {
    const unit = systemdUnit({
      ...settings,
      current: '/home/owner/my $comms/current',
      folders: { COMMS_STATE_DIR: '/home/owner/100%"comms"' },
      log: '/home/owner/.local/state/pocket-comms/server.log',
    });

    expect(unit).toContain(
      'ExecStart="/opt/homebrew/bin/node" "--enable-source-maps" "/home/owner/my $$comms/current/dist/main.js"',
    );
    expect(unit).toContain('Environment="COMMS_STATE_DIR=/home/owner/100%%\\"comms\\""');
    expect(unit).toContain('Environment="COMMS_SERVICE=1"');
    expect(unit).toContain('Environment="COMMS_WEB_DIST=/home/owner/my $$comms/current/web"');
    expect(unit).toContain('Restart=always');
    expect(unit).toContain(
      'StandardOutput=append:/home/owner/.local/state/pocket-comms/server.log',
    );
    expect(unit).toContain('WantedBy=default.target');
  });
});

describe('releasesToPrune', () => {
  it('keeps the running release and the two newest others', () => {
    const releases = [
      { name: '0.10.0', modified: 1 },
      { name: '0.13.0', modified: 4 },
      { name: '0.11.0', modified: 2 },
      { name: '0.14.0', modified: 5 },
      { name: '0.12.0', modified: 3 },
    ];

    expect(releasesToPrune(releases, '0.14.0')).toEqual(['0.11.0', '0.10.0']);
    // After a rollback the running release may be an older one.
    expect(releasesToPrune(releases, '0.10.0')).toEqual(['0.12.0', '0.11.0']);
    expect(releasesToPrune(releases.slice(0, 2), '0.13.0')).toEqual([]);
  });
});
