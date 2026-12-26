import {test, describe} from 'node:test';
import assert from 'node:assert/strict';

import {parseConfig} from '../lib/config.js';
import {createInstaller, envVarName, instanceName} from '../lib/install.js';

const installer = createInstaller({
    service: 'foo2mqtt',
    envPrefix: 'FOO2MQTT',
    description: 'foo2mqtt %i - Foo to MQTT bridge',
    documentation: 'https://github.com/x/foo2mqtt',
    environment: {FOO_KEY_DIR: '%S/foo2mqtt/%i'},
    serviceExtra: ['SupplementaryGroups=dialout'],
});

describe('envFile', () => {
    test('writes only set options as FOO2MQTT_* variables, never the name nor meta options', () => {
        const argv = {
            name: 'foo',
            address: '192.168.1.20',
            pollInterval: undefined,
            jsonPayloads: true,
            haDiscovery: false,
            haPrefix: 'homeassistant',
            mqttUrl: 'mqtt://broker',
            mqttUsername: undefined,
            mqttPassword: null,
            verbosity: 'info',
            install: true,
        };
        Object.defineProperty(argv, '$options', {
            value: {
                address: {},
                'poll-interval': {},
                'json-payloads': {},
                'ha-discovery': {},
                'ha-prefix': {},
                'mqtt-url': {},
                'mqtt-username': {},
                'mqtt-password': {},
                verbosity: {},
                name: {},
                install: {},
                uninstall: {},
                'config-schema': {},
            },
        });
        const out = installer.envFile(argv);
        assert.match(out, /^FOO2MQTT_ADDRESS=192\.168\.1\.20$/m);
        assert.match(out, /^FOO2MQTT_MQTT_URL=mqtt:\/\/broker$/m);
        assert.match(out, /^FOO2MQTT_JSON_PAYLOADS=true$/m);
        assert.match(out, /^FOO2MQTT_HA_DISCOVERY=false$/m);
        assert.doesNotMatch(out, /^FOO2MQTT_(NAME|MQTT_USERNAME|MQTT_PASSWORD|POLL_INTERVAL|INSTALL)=/m);
        assert.match(out, /foo2mqtt@foo\.service/);
        assert.match(out, /broker\.env/);
    });

    describe('the broker', () => {
        const envFile = (args, env = {}, envOptions) => {
            const argv = parseConfig({
                pkg: {name: 'foo2mqtt', version: '1.0.0'},
                defaults: {name: 'foo'},
                argv: ['--install', ...args],
                env,
            });
            const i = envOptions
                ? createInstaller({service: 'foo2mqtt', envPrefix: 'FOO2MQTT', envOptions})
                : installer;
            return i.envFile(argv);
        };

        test('nothing given: no line, so that broker.env applies', () => {
            assert.doesNotMatch(envFile([]), /^FOO2MQTT_MQTT_/m);
            assert.doesNotMatch(envFile([], {}, ['mqttUrl', 'verbosity']), /^FOO2MQTT_MQTT_/m);
            assert.match(envFile([]), /^FOO2MQTT_VERBOSITY=info$/m); // other defaults are written as before
        });

        test('given on the command line, also as the alias and also when it equals the default', () => {
            assert.match(envFile(['--mqtt-url', 'mqtt://b']), /^FOO2MQTT_MQTT_URL=mqtt:\/\/b$/m);
            assert.match(envFile(['-u', 'mqtt://localhost']), /^FOO2MQTT_MQTT_URL=mqtt:\/\/localhost$/m);
            assert.match(envFile(['--url=mqtt://b'], {}, ['mqttUrl']), /^FOO2MQTT_MQTT_URL=mqtt:\/\/b$/m);
            assert.match(envFile(['--mqtt-username', 'me']), /^FOO2MQTT_MQTT_USERNAME=me$/m);
        });

        test('given in the environment of the installer', () => {
            assert.match(envFile([], {FOO2MQTT_MQTT_URL: 'mqtt://e'}), /^FOO2MQTT_MQTT_URL=mqtt:\/\/e$/m);
            assert.match(envFile([], {MQTT_URL: 'mqtt://localhost'}), /^FOO2MQTT_MQTT_URL=mqtt:\/\/localhost$/m);
        });
    });

    test('explicit envOptions list', () => {
        const i = createInstaller({service: 's', envPrefix: 'S', envOptions: ['address']});
        const out = i.envFile({name: 'n', address: 'a', other: 'b'});
        assert.match(out, /^S_ADDRESS=a$/m);
        assert.doesNotMatch(out, /OTHER/);
    });
});

describe('unitFile', () => {
    test('is a template unit with shared broker env, per-instance env file, name and extra environment', () => {
        const unit = installer.unitFile('/usr/bin/node /usr/local/lib/node_modules/foo2mqtt/index.js');
        assert.match(unit, /^Description=foo2mqtt %i - Foo to MQTT bridge$/m);
        assert.match(unit, /^Documentation=https:\/\/github.com\/x\/foo2mqtt$/m);
        assert.match(unit, /^ExecStart=\/usr\/bin\/node \/usr\/local\/lib\/node_modules\/foo2mqtt\/index\.js$/m);
        assert.match(unit, /^EnvironmentFile=-\/etc\/mqtt-interfaces\/broker\.env$/m);
        assert.match(unit, /^EnvironmentFile=\/etc\/foo2mqtt\/%i\.env$/m);
        assert.match(unit, /^Environment=FOO2MQTT_NAME=%i$/m);
        assert.match(unit, /^Environment=FOO_KEY_DIR=%S\/foo2mqtt\/%i$/m);
        assert.match(unit, /^SupplementaryGroups=dialout$/m);
        assert.match(unit, /^StateDirectory=foo2mqtt\/%i$/m);
        assert.match(unit, /^User=foo2mqtt$/m);
        assert.match(unit, /^SyslogIdentifier=foo2mqtt@%i$/m);
        assert.match(unit, /^SyslogLevelPrefix=true$/m);
        assert.match(unit, /^Restart=always$/m);
        assert.match(unit, /^WantedBy=multi-user\.target$/m);
        // the shared broker file must come first so the instance file can override it
        assert.ok(unit.indexOf('broker.env') < unit.indexOf('/etc/foo2mqtt/%i.env'));
    });

    test('an adapter is sandboxed by default', () => {
        const unit = installer.unitFile('/usr/bin/node index.js');
        assert.match(unit, /^NoNewPrivileges=true$/m);
        assert.match(unit, /^ProtectSystem=full$/m);
        assert.match(unit, /^ProtectHome=true$/m);
        assert.match(unit, /^PrivateTmp=true$/m);
    });

    test('user: runs the unit as someone else, group with it', () => {
        const asRoot = createInstaller({service: 'foo2mqtt', envPrefix: 'FOO2MQTT', user: 'root'});
        const unit = asRoot.unitFile('/usr/bin/node index.js');
        assert.match(unit, /^User=root$/m);
        assert.match(unit, /^Group=root$/m);
        assert.match(unit, /^StateDirectory=foo2mqtt\/%i$/m, 'the state directory still belongs to the service');
    });

    test('hardening: false drops the sandbox — a spawned child would inherit it', () => {
        /*
         * mqttpc exists to run other programs. ProtectHome would hide /home from a backup script
         * and NoNewPrivileges stops sudo working at all, so an adapter that spawns things cannot
         * be sandboxed and still do its job.
         */
        const unit = createInstaller({
            service: 'mqttpc',
            envPrefix: 'MQTTPC',
            hardening: false,
        }).unitFile('/usr/bin/node index.js');
        assert.doesNotMatch(unit, /NoNewPrivileges/);
        assert.doesNotMatch(unit, /ProtectSystem/);
        assert.doesNotMatch(unit, /ProtectHome/);
        assert.doesNotMatch(unit, /PrivateTmp/);
        assert.match(unit, /^User=mqttpc$/m, 'still not root unless asked');
        assert.match(unit, /^\[Install\]$/m, 'the unit is still well formed');
    });
});

describe('helpers', () => {
    test('envVarName maps camelCase options', () => {
        assert.equal(envVarName('tv', 'LGTV2MQTT'), 'LGTV2MQTT_TV');
        assert.equal(envVarName('mqttUrl', 'LGTV2MQTT'), 'LGTV2MQTT_MQTT_URL');
        assert.equal(envVarName('haDiscovery', 'LGTV2MQTT'), 'LGTV2MQTT_HA_DISCOVERY');
    });

    test('instanceName rejects names systemd or the topic scheme cannot take', () => {
        assert.equal(instanceName('lgtv'), 'lgtv');
        assert.equal(instanceName('tv-living_room.1'), 'tv-living_room.1');
        assert.throws(() => instanceName('living room'));
        assert.throws(() => instanceName('a/b'));
        assert.throws(() => instanceName(''));
    });

    test('handle returns false without --install/--uninstall', () => {
        assert.equal(installer.handle({name: 'x'}), false);
    });
});
