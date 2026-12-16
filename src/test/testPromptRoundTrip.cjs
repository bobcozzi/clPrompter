// Run the actual webview and pass its messages through the extension formatter.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { JSDOM } = require('jsdom');
const { buildSync } = require('esbuild');
const { extractParmMetas, parseCLParms } = require('../../out/parseCL');
const Module = require('node:module');
const load = Module._load;
Module._load = function (id, ...args) {
    if (id === 'vscode') return { workspace: { getConfiguration: () => ({ get: (_, fallback) => fallback }) } };
    return load.call(this, id, ...args);
};
const { buildPromptedCommand, extractAllowedValsAndTypes } = require('../../out/formatCL');
Module._load = load;

const html = fs.readFileSync('src/webview-assets/prompter.html', 'utf8');
const webview = buildSync({ entryPoints: ['src/prompter.ts'], bundle: true, write: false, format: 'iife' }).outputFiles[0].text;
const xml = `<QcdCLCmd DTDVersion="2.0"><Cmd CmdName="MONMSG" MaxPos="3" Prompt="Monitor Message">
    <Parm Kwd="MSGID" PosNbr="1" Type="NAME" Min="1" Max="50" Len="7" Full="YES" Rstd="NO" Prompt="Message identifier"/>
    <Parm Kwd="CMPDTA" PosNbr="2" Type="CHAR" Min="0" Max="1" Len="28" Dft="*NONE" Rstd="NO"
        InlPmtLen="28" Rel="NE" RelVal="" Prompt="Comparison data"><SpcVal><Value Val="*NONE" MapTo="*NONE"/></SpcVal></Parm>
    <Parm Kwd="EXEC" PosNbr="3" Type="CMD" Min="0" Max="1" Rstd="NO" AlwVar="YES" InlPmtLen="256" Prompt="Command to execute"/>
</Cmd></QcdCLCmd>`;
const metas = extractParmMetas(xml);

async function prompt(t, source) {
    const { window } = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true });
    t.after(() => window.close());
    const messages = [];
    window.vscodeApi = { postMessage: message => messages.push(message) };
    window.HTMLElement.prototype.scrollIntoView = () => {};
    window.customElements.whenDefined = async () => {};
    window.console.log = () => {};
    window.eval(webview);
    window.dispatchEvent(new window.MessageEvent('message', { data: {
        type: 'formData', xml, cmdName: 'MONMSG', paramMap: parseCLParms(source, metas),
        allowedValsMap: extractAllowedValsAndTypes(xml).allowedValsMap, defaultValMap: { CMPDTA: '*NONE' }
    }}));
    async function command(type) {
        for (let i = 0; i < 100; i++) {
            const message = messages.filter(m => m.type === type).at(-1);
            if (message) return buildPromptedCommand('MONMSG', message.values, xml, metas, true);
            await new Promise(resolve => setTimeout(resolve, 10));
        }
        assert.fail('No ' + type + ' received');
    }
    assert.equal(await command('previewCommand'), source);
    messages.length = 0;
    const field = name => window.document.querySelector(`[name="${name}"]`);
    const edit = (input, value) => {
        input.focus();
        input.value = value;
        input.dispatchEvent(new window.InputEvent('input', { bubbles: true, inputType: value ? 'insertText' : 'deleteByCut' }));
    };
    const press = (input, key) => input.dispatchEvent(new window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    return { field, edit, press, command, document: window.document };
}

const base = 'MONMSG MSGID(CPF0000)';
for (const blank of ['', '    ']) {
    test('clear supplied CMPDTA with ' + (blank ? 'spaces' : 'Cut'), async t => {
        const { field, edit, command, press } = await prompt(t, base + ' CMPDTA(DO)');
        const cmp = field('CMPDTA');
        edit(cmp, blank);
        assert.equal(cmp.value, blank);
        edit(field('EXEC'), 'DO');
        assert.equal(cmp.value, '*NONE');
        assert.equal(cmp.style.color, '');
        press(field('EXEC'), 'Enter');
        assert.equal(await command('previewCommand'), base + ' EXEC(DO)');
        assert.equal(await command('submit'), base + ' EXEC(DO)');
    });
}

test('F12 omits a cleared field even without blur', async t => {
    const { field, edit, command, press } = await prompt(t, base + ' CMPDTA(DO)');
    edit(field('CMPDTA'), '');
    press(field('CMPDTA'), 'F12');
    assert.equal(await command('submit'), base);
});

test('an explicitly supplied default survives Enter', async t => {
    const source = base + ' CMPDTA(*NONE)';
    const { document, command } = await prompt(t, source);
    document.getElementById('submitBtn').click();
    assert.equal(await command('submit'), source);
});

test('a typed default counts, an untouched default does not', async t => {
    const { field, edit, command, press } = await prompt(t, base);
    edit(field('CMPDTA'), '*NONE');
    press(field('CMPDTA'), 'Enter');
    assert.equal(await command('submit'), base + ' CMPDTA(*NONE)');
});

test('clearing one repeated entry preserves its siblings in order', async t => {
    const { field, edit, command, press } = await prompt(t, 'MONMSG MSGID(CPF0000 MCH0000)');
    edit(field('MSGID'), '');
    press(field('MSGID'), 'F12');
    assert.equal(await command('submit'), 'MONMSG MSGID(MCH0000)');
});
