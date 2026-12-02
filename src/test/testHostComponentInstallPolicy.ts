import * as assert from 'assert';
import { HostComponentInstallPolicy, InstallAttemptState } from '../components/installPolicy';

async function run(): Promise<void> {
    const values = new Map<string, unknown>();
    const store = {
        get<T>(key: string): T | undefined { return values.get(key) as T | undefined; },
        async update(key: string, value: unknown): Promise<void> {
            if (value === undefined) { values.delete(key); } else { values.set(key, value); }
        }
    };
    const missing: InstallAttemptState = { status: 'NeedsUpdate', remoteSignature: 'signature' };
    const failed: InstallAttemptState = { status: 'Error', remoteSignature: 'signature' };
    const installed: InstallAttemptState = { status: 'Installed', remoteSignature: 'signature' };
    let checkCount = 0;
    let installCount = 0;
    const check = async () => { checkCount += 1; return missing; };
    const install = async () => { installCount += 1; return failed; };
    const first = new HostComponentInstallPolicy(store, '1.0');
    await Promise.all([first.check('host/user/library/component', 'signature', check), first.check('host/user/library/component', 'signature', check)]);
    assert.deepStrictEqual(await first.check('host/user/library/component', 'signature', check), missing);
    await Promise.all([first.install('host/user/library/component', 'signature', install), first.install('host/user/library/component', 'signature', install)]);
    assert.strictEqual(checkCount, 1);
    assert.strictEqual(installCount, 1);

    const restarted = new HostComponentInstallPolicy(store, '1.0');
    assert.deepStrictEqual(await restarted.check('host/user/library/component', 'signature', check), failed);
    await restarted.install('host/user/library/component', 'signature', install);
    assert.strictEqual(checkCount, 1);
    assert.strictEqual(installCount, 1);

    const upgraded = new HostComponentInstallPolicy(store, '1.1');
    await upgraded.check('host/user/library/component', 'signature', check);
    await upgraded.install('host/user/library/component', 'signature', install);
    assert.strictEqual(installCount, 2);
    await upgraded.reset(['host/user/library/component']);
    await upgraded.check('host/user/library/component', 'signature', check);
    await upgraded.install('host/user/library/component', 'signature', async () => installed);
    assert.deepStrictEqual(await new HostComponentInstallPolicy(store, '1.1').check('host/user/library/component', 'signature', check), installed);

    await upgraded.check('other-host/user/library/component', 'signature', check);
    await upgraded.install('other-host/user/library/component', 'signature', install);
    await upgraded.check('host/user/other-library/component', 'signature', check);
    await upgraded.install('host/user/other-library/component', 'signature', install);
    assert.strictEqual(installCount, 4);

    await upgraded.check('throwing', 'signature', check);
    await assert.rejects(upgraded.install('throwing', 'signature', async () => { throw new Error('Disconnected'); }));
    assert.deepStrictEqual(await new HostComponentInstallPolicy(store, '1.1').check('throwing', 'signature', check), failed);

    let finishCheck!: (state: InstallAttemptState) => void;
    const active = upgraded.check('running', 'signature', () => new Promise(resolve => { finishCheck = resolve; }));
    await assert.rejects(upgraded.reset(['running']), /still running/);
    finishCheck(installed);
    await active;

    await upgraded.check('install-running', 'signature', check);
    let finishInstall!: (state: InstallAttemptState) => void;
    let startedInstall!: () => void;
    const installStarted = new Promise<void>(resolve => { startedInstall = resolve; });
    const activeInstall = upgraded.install('install-running', 'signature', () => {
        startedInstall();
        return new Promise(resolve => { finishInstall = resolve; });
    });
    await installStarted;
    const concurrentCheck = upgraded.check('install-running', 'signature', check);
    await assert.rejects(upgraded.reset(['install-running']), /still running/);
    finishInstall(installed);
    assert.deepStrictEqual(await concurrentCheck, installed);
    await activeInstall;
    console.log('testHostComponentInstallPolicy: all assertions passed');
}

void run().catch(error => { console.error(error); process.exitCode = 1; });