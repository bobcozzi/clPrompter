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
const { buildCLCommand, buildPromptedCommand, extractAllowedValsAndTypes } = require('../../out/formatCL');
const { buildDefaultValMap } = require('../../out/extractor');
const { formatCLCmd } = require('../../out/tokenizeCL');
Module._load = load;

const html = fs.readFileSync('src/webview-assets/prompter.html', 'utf8');
const webview = buildSync({ entryPoints: ['src/prompter.ts'], bundle: true, write: false, format: 'iife' }).outputFiles[0].text;
const monXml = `<QcdCLCmd DTDVersion="2.0"><Cmd CmdName="MONMSG" MaxPos="3" Prompt="Monitor Message">
    <Parm Kwd="MSGID" PosNbr="1" Type="NAME" Min="1" Max="50" Len="7" Full="YES" Rstd="NO" Prompt="Message identifier"/>
    <Parm Kwd="CMPDTA" PosNbr="2" Type="CHAR" Min="0" Max="1" Len="28" Dft="*NONE" Rstd="NO"
        InlPmtLen="28" Rel="NE" RelVal="" Prompt="Comparison data"><SpcVal><Value Val="*NONE" MapTo="*NONE"/></SpcVal></Parm>
    <Parm Kwd="EXEC" PosNbr="3" Type="CMD" Min="0" Max="1" Rstd="NO" AlwVar="YES" InlPmtLen="256" Prompt="Command to execute"/>
</Cmd></QcdCLCmd>`;


async function prompt(t, source, xml = monXml) {
    const cmdName = source.split(' ')[0];
    const metas = extractParmMetas(xml);
    const { window } = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true });
    t.after(() => window.close());
    const messages = [];
    window.vscodeApi = { postMessage: message => messages.push(message) };
    window.HTMLElement.prototype.scrollIntoView = () => {};
    window.customElements.whenDefined = async () => {};
    window.console.log = () => {};
    window.eval(webview);
    window.dispatchEvent(new window.MessageEvent('message', { data: {
        type: 'formData', xml, cmdName, paramMap: parseCLParms(source, metas),
        allowedValsMap: extractAllowedValsAndTypes(xml).allowedValsMap, defaultValMap: buildDefaultValMap(xml)
    }}));
    async function command(type) {
        for (let i = 0; i < 100; i++) {
            const message = messages.filter(m => m.type === type).at(-1);
            if (message) return buildPromptedCommand(cmdName, message.values, xml, metas, true);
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

const crtXml = `<QcdCLCmd><Cmd CmdName="CRTPGM" MaxPos="1">
  <Parm Kwd="PGM" Type="QUAL" Min="1" Max="1" PosNbr="1">
    <Qual Type="NAME" Len="10" Min="1"/><Qual Type="NAME" Len="10" Dft="*CURLIB"/>
  </Parm>
  <Parm Kwd="MODULE" Type="QUAL" Min="0" Max="300" PosNbr="2" Dft="*PGM">
    <SngVal><Value Val="*PGM"/></SngVal>
    <Qual Type="GENERIC" Len="10"/><Qual Type="NAME" Len="10" Dft="*LIBL"/>
  </Parm>
  <Parm Kwd="ENTMOD" Type="QUAL" Min="0" Max="1" PosNbr="3" Dft="*FIRST">
    <SngVal><Value Val="*FIRST"/></SngVal>
    <Qual Type="NAME" Len="10" Min="1"/><Qual Type="NAME" Len="10" Dft="*LIBL"/>
  </Parm>
  <Parm Kwd="BNDDIR" Type="QUAL" Min="0" Max="300" PosNbr="4" Dft="*NONE">
    <SngVal><Value Val="*NONE"/></SngVal>
    <Qual Type="NAME" Len="10"/><Qual Type="NAME" Len="10" Dft="*LIBL"/>
  </Parm>
  <Parm Kwd="ACTGRP" Type="NAME" Len="10" PosNbr="5"/>
  <Parm Kwd="REPLACE" Type="CHAR" Len="4" PosNbr="6" Dft="*YES"/>
</Cmd></QcdCLCmd>`;
const crtSource = "CRTPGM PGM(&OBJLIB/&PGMNAME) MODULE(&OBJLIB/&CLMOD &OBJLIB/&PGMMOD &EXTRA) ENTMOD(&OBJLIB/&CLMOD) ACTGRP(CTWEB) REPLACE(*YES)";
const withDefaults = "CRTPGM PGM(MYPGM) MODULE(*LIBL/&EXTRA &OTHER) BNDDIR(*NONE)";

for (const source of [crtSource, withDefaults]) {
    test('preserve qualified and unqualified entries in ' + source, async t => {
        const { field, press, command } = await prompt(t, source, crtXml);
        press(field('PGM_QUAL0'), 'Enter');
        const result = await command('submit');
        assert.equal(result, source);
        const formatted = formatCLCmd(undefined, 'CRTPGM', result.slice(7));
        assert.equal(formatted.trim().replace(/ \+\r?\n\s*/g, ' ').replace(/ +/g, ' '), source);
    });
}

test('only ELEM groups require nesting parentheses', () => {
    const pair = [{ Type: 'NAME' }, { Type: 'NAME' }];
    const metas = [
        { Kwd: 'PAIRS', Type: 'ELEM', Max: 10, Elems: pair },
        { Kwd: 'NEST', Type: 'ELEM', Max: 1, Elems: [{ Type: 'ELEM', Elems: pair }] },
        { Kwd: 'OBJECT', Type: 'ELEM', Max: 1, Elems: [{ Type: 'QUAL', Quals: pair }] }
    ];
    const command = buildCLCommand('TEST', {
        PAIRS: [['A', 'B'], ['C', 'D']], NEST: [['A', 'B']], OBJECT: [['OBJ', 'LIB']]
    }, {}, {}, {PAIRS: 'ELEM', NEST: 'ELEM', OBJECT: 'ELEM'}, metas);
    assert.equal(command, 'TEST PAIRS((A B) (C D)) NEST((A B)) OBJECT(LIB/OBJ)');
});

test('STRJRNPF matches the IBM i prompt with an unqualified journal', async t => {
    const xml = `<QcdCLCmd><Cmd CmdName="STRJRNPF" MaxPos="2">
    <Parm Kwd="FILE" Type="QUAL" Min="1" Max="300" Prompt="Physical file to be journaled">
      <Qual Type="GENERIC" Min="1" Max="1" Len="10"><SpcVal><Value Val="*ALL"/></SpcVal></Qual>
      <Qual Type="NAME" Min="0" Max="1" Len="10" Dft="*LIBL" Prompt="Library"><SpcVal><Value Val="*LIBL"/><Value Val="*CURLIB"/></SpcVal></Qual>
    </Parm>
    <Parm Kwd="JRN" Type="QUAL" Min="1" Max="1" Prompt="Journal">
      <Qual Type="NAME" Min="1" Max="1" Len="10"/>
      <Qual Type="NAME" Min="0" Max="1" Len="10" Dft="*LIBL" Prompt="Library"><SpcVal><Value Val="*LIBL"/></SpcVal></Qual>
    </Parm>
  </Cmd></QcdCLCmd>`;
    const source = 'STRJRNPF FILE(QGPL/IBMIRD COZTEST/COZZITEST) JRN(NOJOURN)';
    const { field, press, command } = await prompt(t, source, xml);
    press(field('FILE_QUAL0'), 'Enter');
    assert.equal(await command('submit'), source);
});
