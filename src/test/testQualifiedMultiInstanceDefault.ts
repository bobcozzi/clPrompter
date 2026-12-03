/// <reference types="node" />

const Module = require('module');
const originalLoad = Module._load;
Module._load = function (request: string) {
    if (request === 'vscode') {
        return {
            window: {},
            workspace: { getConfiguration: () => ({ get: (_key: string, defaultValue: unknown) => defaultValue }) },
            EndOfLine: { CRLF: 2, LF: 1 }
        };
    }
    return originalLoad.apply(this, arguments as any);
};

const assert: typeof import('assert') = require('assert');
const { buildCLCommand } = require('../formatCL') as typeof import('../formatCL');

const parmMetas = [
    {
        Kwd: 'FILE',
        Type: 'QUAL',
        Max: 300,
        Quals: [{ Prompt: 'File', Type: 'GENERIC' }, { Prompt: 'Library', Type: 'NAME' }]
    },
    {
        Kwd: 'JRN',
        Type: 'QUAL',
        Max: 1,
        Quals: [{ Prompt: 'Journal', Type: 'NAME' }, { Prompt: 'Library', Type: 'NAME' }]
    }
];

const expectedWithTwoFiles = 'STRJRNPF FILE((QGPL/CUSTMAST) (COZTEST/SALESFILE)) JRN(ARCHIVE/MYJRN)';
const expectedWithOneFile = 'STRJRNPF FILE((QGPL/CUSTMAST)) JRN(ARCHIVE/MYJRN)';

for (const [label, fileValues, expected] of [
    ['two FILE instances', [['QGPL', 'CUSTMAST'], ['COZTEST', 'SALESFILE']], expectedWithTwoFiles],
    ['one FILE instance', [['QGPL', 'CUSTMAST']], expectedWithOneFile]
] as const) {
    const command = buildCLCommand(
        'STRJRNPF',
        { FILE: fileValues, JRN: ['ARCHIVE', 'MYJRN'] },
        {},
        {},
        {},
        parmMetas,
        new Set(['FILE', 'JRN'])
    );

    assert.strictEqual(command, expected, `${label} should format without a parent FILE default`);
}

console.log('Qualified multi-instance defaults regression tests passed.');