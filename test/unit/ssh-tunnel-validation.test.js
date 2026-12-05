'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const {
  validateSshConfig,
  buildSshArgs,
  createSshTunnelService
} = require('../../main/services/ssh-tunnel');

function validConfig(overrides = {}) {
  return {
    enabled: true,
    bastionHost: 'bastion.staging.empresa.com',
    bastionPort: 2222,
    username: 'ubuntu',
    authMode: 'agent_or_key',
    privateKeyPath: '/home/ubuntu/.ssh/id_ed25519',
    strictHostKey: 'accept-new',
    forwards: [
      { id: 'fwd_db', label: 'RDS Postgres', localPort: 15432, remoteHost: 'rds.internal', remotePort: 5432 }
    ],
    ...overrides
  };
}

function createFakeChild({ autoExitOnSigterm = true } = {}) {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.exitCode = null;
  child.signalCode = null;
  child.killed = false;
  child.signals = [];
  child.kill = (sig = 'SIGTERM') => {
    child.signals.push(sig);
    if (sig === 'SIGKILL' || (sig === 'SIGTERM' && autoExitOnSigterm)) {
      child.signalCode = sig;
      child.killed = true;
      queueMicrotask(() => child.emit('exit', null, sig));
    }
    return true;
  };
  return child;
}

describe('ssh-tunnel validation & arg builder', () => {
  it('builds safe ssh args with strict 127.0.0.1 bind and mandatory flags', () => {
    const args = buildSshArgs(validConfig(), { askPassEnabled: false });

    assert.equal(args[0], '-N');
    assert.ok(args.includes('-L'));
    const lIdx = args.indexOf('-L');
    assert.equal(args[lIdx + 1], '127.0.0.1:15432:rds.internal:5432');
    assert.ok(!args.some((a) => a.includes('0.0.0.0')));

    assert.equal(args[args.indexOf('-p') + 1], '2222');
    assert.ok(args.includes('ExitOnForwardFailure=yes'));
    assert.ok(args.includes('ServerAliveInterval=15'));
    assert.ok(args.includes('ServerAliveCountMax=3'));
    assert.ok(args.includes('StrictHostKeyChecking=accept-new'));
    assert.ok(args.includes('BatchMode=yes'));
    assert.equal(args[args.indexOf('-i') + 1], '/home/ubuntu/.ssh/id_ed25519');
    assert.equal(args[args.length - 1], 'ubuntu@bastion.staging.empresa.com');
  });

  it('omits BatchMode=yes when askPassEnabled is true', () => {
    const args = buildSshArgs(validConfig({ authMode: 'key_passphrase' }), { askPassEnabled: true });
    assert.ok(!args.includes('BatchMode=yes'));
  });

  it('allows localPort === 0 for ephemeral allocation', () => {
    const cfg = validateSshConfig(validConfig({
      forwards: [{ id: 'fwd_1', localPort: 0, remoteHost: 'api.internal', remotePort: 8080 }]
    }));
    assert.equal(cfg.forwards[0].localPort, 0);
  });

  it('rejects argument injection in bastionHost, username, privateKeyPath, and remoteHost', () => {
    const payloads = [
      '-oProxyCommand=calc.exe',
      '-oPermitLocalCommand=yes',
      'host with space',
      'host\n-oProxyCommand=id',
      'host\r\nevil',
      'host\x00null'
    ];

    for (const bad of payloads) {
      assert.throws(() => buildSshArgs(validConfig({ bastionHost: bad })), /SSH_INVALID_CONFIG|inválido/i);
      assert.throws(() => buildSshArgs(validConfig({ username: bad })), /SSH_INVALID_CONFIG|inválido/i);
      assert.throws(() => buildSshArgs(validConfig({ privateKeyPath: bad })), /SSH_INVALID_CONFIG|inválido/i);
      assert.throws(
        () => buildSshArgs(validConfig({ forwards: [{ localPort: 15432, remoteHost: bad, remotePort: 5432 }] })),
        /SSH_INVALID_CONFIG|inválido/i
      );
    }
  });

  it('rejects StrictHostKeyChecking=no and invalid ports', () => {
    assert.throws(() => validateSshConfig(validConfig({ strictHostKey: 'no' })));
    assert.throws(() => validateSshConfig(validConfig({ bastionPort: 0 })));
    assert.throws(() => validateSshConfig(validConfig({ bastionPort: 70000 })));
    assert.throws(() => validateSshConfig(validConfig({
      forwards: [{ localPort: 15432, remoteHost: 'db.internal', remotePort: 0 }]
    })));
    assert.throws(() => validateSshConfig(validConfig({
      forwards: [{ localPort: -1, remoteHost: 'db.internal', remotePort: 5432 }]
    })));
  });
});

describe('ssh-tunnel service lifecycle & SSH_ASKPASS', () => {
  it('delivers passphrase only via SSH_ASKPASS env and never in ssh args', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ovo-ssh-test-'));
    let capturedCmd = null;
    let capturedArgs = null;
    let capturedEnv = null;
    const broadcasts = [];

    const fakeChild = createFakeChild();
    const svc = createSshTunnelService({
      baseDir: tmpDir,
      vault: {
        status: () => ({ unlocked: true }),
        getSecret: (key) => (key === 'ssh:prof_1' ? { ok: true, value: 'super-secret-passphrase' } : { ok: false })
      },
      broadcast: (ch, data) => broadcasts.push({ ch, data }),
      spawnFn: (cmd, args, opts) => {
        capturedCmd = cmd;
        capturedArgs = args;
        capturedEnv = opts.env;
        return fakeChild;
      },
      probeFn: async () => {}
    });

    const res = await svc.connect({
      id: 'prof_1',
      sshTunnel: validConfig({ authMode: 'key_passphrase' })
    });

    assert.equal(res.ok, true);
    assert.equal(res.profileId, 'prof_1');
    assert.equal(res.localPorts.fwd_db, 15432);

    assert.equal(capturedCmd, 'ssh');
    assert.ok(!capturedArgs.some((a) => a.includes('super-secret-passphrase')));
    assert.ok(!capturedArgs.includes('BatchMode=yes'));
    assert.ok(capturedEnv.SSH_ASKPASS && fs.existsSync(capturedEnv.SSH_ASKPASS));
    assert.equal(capturedEnv.SSH_ASKPASS_REQUIRE, 'force');
    assert.equal(capturedEnv.OVO_SSH_PASSPHRASE, 'super-secret-passphrase');
    assert.equal(broadcasts[0].ch, 'pm:ssh:changed');
    assert.equal(broadcasts[0].data.connected, true);

    await svc.stop();
    assert.deepEqual(fakeChild.signals, ['SIGTERM']);
    assert.equal(svc.getStatus('prof_1').connected, false);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('escalates SIGTERM to SIGKILL on stop() when child does not exit', async () => {
    const fakeChild = createFakeChild({ autoExitOnSigterm: false });
    const svc = createSshTunnelService({
      spawnFn: () => fakeChild,
      probeFn: async () => {},
      killGraceMs: 25
    });

    await svc.connect({ id: 'prof_stubborn', sshTunnel: validConfig() });
    assert.equal(svc.getStatus().connected, true);

    await svc.stop();
    assert.deepEqual(fakeChild.signals, ['SIGTERM', 'SIGKILL']);
    assert.equal(svc.getStatus().connected, false);
  });
});

describe('ssh-tunnel AWS EC2 (SSM) bastion', () => {
  const awsConfig = (overrides = {}) => validConfig({
    mode: 'aws_ssm',
    bastionHost: '',
    awsInstanceId: 'i-0abc1234def567890',
    awsProfile: 'staging',
    awsRegion: 'sa-east-1',
    ...overrides
  });

  it('targets the instance ID through an SSM ProxyCommand', () => {
    const args = buildSshArgs(awsConfig());
    assert.equal(args[args.length - 1], 'ubuntu@i-0abc1234def567890');
    assert.ok(args.some((a) => a.startsWith('ProxyCommand=aws ssm start-session --target %h')));
    assert.ok(!args.some((a) => a.includes('staging') || a.includes('sa-east-1')));
  });

  it('rejects invalid instance ID and region', () => {
    assert.throws(() => validateSshConfig(awsConfig({ awsInstanceId: 'i-123; rm -rf /' })), /EC2/);
    assert.throws(() => validateSshConfig(awsConfig({ awsRegion: 'sa east 1' })), /Região/);
    assert.throws(() => validateSshConfig(awsConfig({ mode: 'outro' })), /Modo/);
  });

  it('passes AWS profile and region to ssh via env', async () => {
    let env = null;
    const svc = createSshTunnelService({
      spawnFn: (_cmd, _args, opts) => { env = opts.env; return createFakeChild(); },
      probeFn: async () => {}
    });
    await svc.connect({ id: 'prof_aws', sshTunnel: awsConfig() });
    assert.equal(env.AWS_PROFILE, 'staging');
    assert.equal(env.AWS_REGION, 'sa-east-1');
    await svc.stop();
  });

  it('awsLogin runs `aws sso login --profile` and reports failure', async () => {
    let call = null;
    const mk = (code) => createSshTunnelService({
      spawnFn: (cmd, args) => {
        call = { cmd, args };
        const child = createFakeChild();
        queueMicrotask(() => {
          if (code) child.stderr.emit('data', 'Error: profile not found');
          child.emit('exit', code);
        });
        return child;
      }
    });
    const ok = await mk(0).awsLogin({ awsProfile: 'staging' });
    assert.equal(ok.ok, true);
    assert.deepEqual(call, { cmd: 'aws', args: ['sso', 'login', '--profile', 'staging'] });
    await assert.rejects(mk(1).awsLogin({ awsProfile: 'staging' }), /profile not found/);
    await assert.rejects(mk(0).awsLogin({ awsProfile: '--debug' }), /não pode iniciar/);
  });
});
