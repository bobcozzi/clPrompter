export interface InstallAttemptState {
    status: 'Installed' | 'NeedsUpdate' | 'Error';
    remoteSignature: string;
}

interface AttemptStore {
    get<T>(key: string): T | undefined;
    update(key: string, value: unknown): PromiseLike<void>;
}

interface SavedAttempt {
    extensionVersion: string;
    state: InstallAttemptState;
}

export class HostComponentInstallPolicy {
    private readonly pendingUpdates = new Set<string>();
    private readonly checks = new Map<string, Promise<InstallAttemptState>>();
    private readonly installs = new Map<string, Promise<InstallAttemptState>>();

    constructor(private readonly store: AttemptStore, private readonly extensionVersion: string) { }

    private savedState(key: string): InstallAttemptState | undefined {
        const saved = this.store.get<SavedAttempt>(key);
        return saved?.extensionVersion === this.extensionVersion ? saved.state : undefined;
    }

    private async save(key: string, state: InstallAttemptState): Promise<void> {
        await this.store.update(key, { extensionVersion: this.extensionVersion, state });
    }

    check(key: string, signature: string, check: () => Promise<InstallAttemptState>): Promise<InstallAttemptState> {
        const running = this.installs.get(key) ?? this.checks.get(key);
        if (running) { return running; }
        if (this.pendingUpdates.has(key)) {
            return Promise.resolve({ status: 'NeedsUpdate', remoteSignature: signature });
        }
        const saved = this.savedState(key);
        if (saved) { return Promise.resolve(saved); }
        const operation = Promise.resolve().then(async () => {
            await this.save(key, { status: 'Error', remoteSignature: signature });
            const state = await check();
            if (state.status === 'NeedsUpdate') {
                this.pendingUpdates.add(key);
            } else {
                await this.save(key, state);
            }
            return state;
        }).finally(() => this.checks.delete(key));
        this.checks.set(key, operation);
        return operation;
    }

    install(key: string, signature: string, install: () => Promise<InstallAttemptState>): Promise<InstallAttemptState> {
        const running = this.installs.get(key);
        if (running) { return running; }
        const saved = this.savedState(key);
        if (!this.pendingUpdates.has(key) && saved) { return Promise.resolve(saved); }
        const operation = Promise.resolve().then(async () => {
            this.pendingUpdates.delete(key);
            await this.save(key, { status: 'Error', remoteSignature: signature });
            const state = await install();
            await this.save(key, state);
            return state;
        }).finally(() => this.installs.delete(key));
        this.installs.set(key, operation);
        return operation;
    }

    async reset(keys: string[]): Promise<void> {
        if (keys.some(key => this.checks.has(key) || this.installs.has(key))) {
            throw new Error('Host component installation is still running. Wait for it to finish before retrying.');
        }
        for (const key of keys) {
            this.pendingUpdates.delete(key);
            await this.store.update(key, undefined);
        }
    }
}