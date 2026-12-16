/*
 * MIT License
 *
 * Copyright (c) 2026 R. Cozzi, Jr.
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */

// VS Code config import
import * as vscode from 'vscode';

import { DOMParser } from '@xmldom/xmldom';
import { CLNode, CLValue, ParmMeta } from './types';
import { applyCmdAndParmNameCase, tokenizeCL, parseCL, CL_VARIABLE_PATTERN } from './tokenizeCL';
import { collectCLCmdFromLine } from './extractor';
import { formatCLCommand_v2 } from './tokenLayoutFormatter';
import { isValidNameValue } from './promptHelpers';

// Type aliases must be declared before use
type AllowedValsMap = Record<string, string[]>; // e.g. { OBJTYPE: ["*ALL", "*FILE", ...], ... }
type ParmTypeMap = Record<string, string>;      // e.g. { OBJTYPE: "NAME", ... }

export type CaseOption = '*UPPER' | '*LOWER' | '*NONE';
export type IndentRemarks = '*NO' | '*YES';

export interface FormatOptions {
  cvtcase: CaseOption;
  indrmks: IndentRemarks;
  labelpos: number;
  bgncol: number;
  indcol: number;
  indcont: number;
}

// ✅ Update groupNestedElems to handle numeric pattern
// ✅ Fix groupNestedElems to preserve ALL non-ELEM parameters
function groupNestedElems(values: Record<string, any>, parmTypeMap: ParmTypeMap): { grouped: Record<string, any>, updatedTypeMap: ParmTypeMap } {
  const grouped: Record<string, any> = {};
  const updatedTypeMap: ParmTypeMap = { ...parmTypeMap };
  const processed = new Set<string>();

  // Copy all regular parameters
  for (const [key, value] of Object.entries(values)) {
    const isSimpleElem = key.match(/^(.+)_ELEM\d+$/);
    const isNestedElem = key.match(/^(.+)_ELEM(\d+)_(QUAL|SUB)(\d+)$/);
    if (!isSimpleElem && !isNestedElem) {
      grouped[key] = value;
      console.log(`[groupNestedElems] Preserved regular parameter: ${key}`, value);
    }
  }

  // Find all ELEM parameters
  const elemParams = new Set<string>();
  for (const key of Object.keys(values)) {
    const simpleElemMatch = key.match(/^(.+)_ELEM\d+$/);
    const nestedElemMatch = key.match(/^(.+)_ELEM(\d+)_(QUAL|SUB)(\d+)$/);
    if (simpleElemMatch) {
      elemParams.add(simpleElemMatch[1]);
    } else if (nestedElemMatch) {
      elemParams.add(nestedElemMatch[1]);
    }
  }

  // Process ELEM parameters
  for (const baseParam of elemParams) {
    const elemValues: (string | string[])[] = [];
    let elemIndex = 0;

    while (true) {
      const simpleElemKey = `${baseParam}_ELEM${elemIndex}`;
      const qualKey0 = `${baseParam}_ELEM${elemIndex}_QUAL0`;
      const subKey0 = `${baseParam}_ELEM${elemIndex}_SUB0`;

      if (values[simpleElemKey] !== undefined) {
        elemValues.push(values[simpleElemKey]);
        processed.add(simpleElemKey);
      } else if (values[qualKey0] !== undefined) {
        // Collect QUAL parts
        const qualParts: string[] = [];
        let qualIndex = 0;
        while (true) {
          const qualKey = `${baseParam}_ELEM${elemIndex}_QUAL${qualIndex}`;
          if (values[qualKey] !== undefined) {
            qualParts.push(values[qualKey]);
            processed.add(qualKey);
            qualIndex++;
          } else {
            break;
          }
        }
        if (qualParts.length > 0) {
          elemValues.push(qualParts);
        }
      } else if (values[subKey0] !== undefined) {
        // Collect SUB parts
        const subParts: string[] = [];
        let subIndex = 0;
        while (true) {
          const subKey = `${baseParam}_ELEM${elemIndex}_SUB${subIndex}`;
          if (values[subKey] !== undefined) {
            subParts.push(values[subKey]);
            processed.add(subKey);
            subIndex++;
          } else {
            break;
          }
        }
        if (subParts.length > 0) {
          elemValues.push(subParts);
        }
      } else {
        break;
      }
      elemIndex++;
    }

    if (elemValues.length > 0) {
      grouped[baseParam] = elemValues;
      updatedTypeMap[baseParam] = 'ELEM';
      console.log(`[groupNestedElems] Grouped ELEM ${baseParam}:`, elemValues);
    }
  }

  console.log('[groupNestedElems] Original values:', Object.keys(values));
  console.log('[groupNestedElems] Final grouped values:', Object.keys(grouped));

  return { grouped, updatedTypeMap };
}

// ✅ Function build command string after prompter.
// The webview already omits untouched defaults and cleared fields. Keep all
// remaining parameters explicit in both the preview and the submitted text.
export function buildPromptedCommand(cmdName: string, values: Record<string, any>,
  xml: string, parmMetas: ParmMeta[], uppercase: boolean): string {
  const { allowedValsMap, parmTypeMap } = extractAllowedValsAndTypes(xml);
  return buildCLCommand(cmdName, values, {}, allowedValsMap, parmTypeMap, parmMetas,
    new Set(Object.keys(values)), undefined, uppercase);
}

export function buildCLCommand(
  cmdName: string,
  values: Record<string, any>,
  defaults: Record<string, any>,
  allowedValsMap: AllowedValsMap,
  parmTypeMap: ParmTypeMap,
  parmMetas: ParmMeta[],
  presentParms?: Set<string>,
  qualGroupsMap?: Record<string, string[][]>,
  convertParmValueToUpperCase: boolean = true
): string {
  // If a label is present in values, prepend it to the command string
  let cmd = '';
  if (values && typeof values === 'object') {
    // Look for a label property (case-insensitive, e.g. 'LABEL', 'Lbl', etc.)
    const labelKey = Object.keys(values).find(k => k.toLowerCase() === 'label');
    if (labelKey !== undefined) {
      const labelVal = values[labelKey];
      if (typeof labelVal === 'string' && labelVal.trim() !== '') {
        // Always prepend label (with colon) if present and non-empty
        cmd = labelVal.trim().toUpperCase() + ': ';
      }
    }
  }

  // Add command name as-is - case conversion will be handled by formatter
  cmd += cmdName;
  const hasElemPatterns = Object.keys(values).some(key =>
    /^.+_ELEM\d+$/.test(key) ||                 // simple
    /^.+_ELEM\d+_(QUAL|SUB)\d+$/.test(key)      // nested QUAL/SUB
  );


  // ✅ Only process ELEM grouping if there are ELEM patterns
  let groupedValues: Record<string, any>;
  let updatedTypeMap: ParmTypeMap;

  if (hasElemPatterns) {
    console.log('[buildCLCommand] ELEM patterns detected, calling groupNestedElems...');
    const result = groupNestedElems(values, parmTypeMap);
    groupedValues = result.grouped;
    updatedTypeMap = result.updatedTypeMap;
  } else {
    console.log('[buildCLCommand] No ELEM patterns, using values directly');
    groupedValues = values; // ✅ Use original values directly
    updatedTypeMap = parmTypeMap;
  }

  // Track which parameters have already been handled
  const handledParms = new Set<string>();

  // Handle QUAL/ELEM grouping if qualGroupsMap is provided
  if (qualGroupsMap) {
    for (const [kwd, qualInstances] of Object.entries(qualGroupsMap)) {
      if (!qualInstances.length) continue;

      const metaForKwd = parmMetas.find(m => m.Kwd === kwd);
      if (metaForKwd?.Elems && metaForKwd.Elems.length > 0) {
        console.log(`[buildCLCommand] Skipping qualGroupsMap for ${kwd} because it has ELEM children.`);
        continue;
      }
      // Only include if user changed or value differs from default
      const defaultVal = defaults && defaults[kwd];
      const userChanged = presentParms?.has(kwd);

      // Check if all instances are empty or default
      const allEmptyOrDefault = qualInstances.every(instanceArr =>
        instanceArr.every((v, idx) =>
        (v === undefined || v === null || v === '' ||
          (!userChanged &&
            defaultVal &&
            (
              Array.isArray(defaultVal)
                ? v.toString().trim().toUpperCase() === (defaultVal[idx] || '').toString().trim().toUpperCase()
                : v.toString().trim().toUpperCase() === defaultVal.toString().trim().toUpperCase()
            )
          )
        )
        )
      );
      if (allEmptyOrDefault) continue;

      const allowedVals = allowedValsMap[kwd] || [];
      const parmType = updatedTypeMap[kwd] || "";
      const isMixedCase = metaForKwd?.Case?.toUpperCase() === 'MIXED';
      const qualStrings = qualInstances.map(instanceArr =>
        instanceArr
          .map((v, idx) => quoteIfNeeded(v, allowedVals, parmType, convertParmValueToUpperCase, isMixedCase))
          .join('/')
      );
      cmd += ` ${kwd}(${qualStrings.join(' ')})`;
      handledParms.add(kwd);
    }
  }

  // Output parameters in the order defined by parmMetas
  for (const meta of parmMetas) {
    const key = meta.Kwd;
    if (handledParms.has(key)) continue;

    // ✅ Use grouped values instead of raw values
    let value = groupedValues[key];

    const hasElemChildren = meta.Elems && meta.Elems.length > 0;
    const hasQualChildren = meta.Quals && meta.Quals.length > 0;
    const isMultiInstance = meta.Max ? (+meta.Max > 1) : false;

    // --- ELEM/QUAL/SIMPLE parameter skip logic ---
    // For ELEM parameters: include if value exists (webview already filtered based on touch/original)
    if (hasElemChildren) {
      // If value is undefined/null/empty, skip
      if (
        value === undefined ||
        value === null ||
        value === '' ||
        (Array.isArray(value) && value.every(v => v === undefined || v === null || v === ''))
      ) {
        continue;
      }
      // Otherwise include it - webview already determined it should be returned
    } else if (hasQualChildren) {
      // For QUAL parameters: skip if not touched and matches default
      const defaultVal = defaults && defaults[key];
      const userChanged = presentParms?.has(key);
      if (
        value === undefined ||
        value === null ||
        value === '' ||
        (!userChanged && defaultVal && deepEqual(normalizeValue(value), normalizeValue(defaultVal)))
      ) {
        continue;
      }
    } else if (isMultiInstance) {
      // Multi-instance, non-ELEM/QUAL parameter (e.g. PRINT, FMTOPT, SRCOPT)
      const defaultVal = defaults && defaults[key];
      if (
        value === undefined ||
        value === null ||
        (Array.isArray(value) && value.length === 0)
      ) {
        continue;
      }
      if (
        Array.isArray(value) &&
        value.length === 1 &&
        defaultVal !== undefined &&
        !presentParms?.has(key) &&
        value[0].toString().trim().toUpperCase() === (Array.isArray(defaultVal) ? defaultVal[0] : defaultVal || '').toString().trim().toUpperCase()
      ) {
        continue;
      }
    } else {
      // Simple, single-instance parameter
      const defaultVal = defaults && defaults[key];
      const valNorm = (Array.isArray(value) ? value[0] : value) || '';
      const defNorm = (Array.isArray(defaultVal) ? defaultVal[0] : defaultVal) || '';
      if (
        valNorm === undefined ||
        valNorm === null ||
        valNorm === '' ||
        (!presentParms?.has(key) &&
          defNorm !== undefined &&
          valNorm.toString().trim().toUpperCase() === defNorm.toString().trim().toUpperCase())
      ) {
        continue;
      }
    }

    const allowedVals = allowedValsMap[key] || [];
    const parmType = updatedTypeMap[key] || "";
    const isMixedCase = meta.Case?.toUpperCase() === 'MIXED';

    // *CMD/*CMDSTR parameters hold an entire nested CL command as a single string
    // (e.g. IF's THEN = "CLRPFM FILE(EDIT)"). The prompter's parm map may carry that
    // string nested as string[][] ([["CLRPFM FILE(EDIT)"]]) or string[] — flatten it to
    // a plain string here so the value-emit branches below never see an array (which
    // would otherwise crash quoteIfNeeded with "val.trim is not a function" and silently
    // drop the nested command's parameters).
    const parmTypeUpper = parmType.toUpperCase().replace(/^[*]/, '');
    if (parmTypeUpper.startsWith('CMD') && Array.isArray(value)) {
      const flattenDeep = (v: any): string =>
        Array.isArray(v) ? v.map(flattenDeep).filter(s => s !== '').join(' ') : String(v ?? '');
      value = flattenDeep(value).trim();
    }

    // --- BEGIN ELEM-EMIT ---
    if (hasElemChildren && Array.isArray(value)) {
      if (parmType === 'ELEM') {
        const elemParts: string[] = [];
        for (const [i, elemValue] of value.entries()) {
          if (Array.isArray(elemValue)) {
            // Only use slash notation for first ELEM in single-instance parameters
            if (i === 0 && elemValue.length === 2 && !isMultiInstance) {
              const quoted = elemValue.map(v => quoteIfNeeded(v, allowedVals, parmType, convertParmValueToUpperCase, isMixedCase)).reverse();
              elemParts.push(`${quoted[0]}/${quoted[1]}`);
            } else {
              const quoted = elemValue.map(v => quoteIfNeeded(v, allowedVals, parmType, convertParmValueToUpperCase, isMixedCase));
              // For multi-instance, parts are already wrapped here
              elemParts.push(`(${quoted.join(' ')})`);
            }
          } else {
            // Single value - wrap it if multi-instance
            const quotedValue = quoteIfNeeded(elemValue, allowedVals, parmType, convertParmValueToUpperCase, isMixedCase);
            elemParts.push(isMultiInstance ? `(${quotedValue})` : quotedValue);
          }
        }
        // Don't add extra wrapping - elemParts already have parens for multi-instance arrays
        cmd += ` ${key}(${elemParts.join(' ')})`;
      } else {
        const elemParts = value.map((vArr: any) =>
          Array.isArray(vArr)
            ? vArr.map((v: string) => quoteIfNeeded(v, allowedVals, parmType, convertParmValueToUpperCase, isMixedCase)).join(' ')
            : quoteIfNeeded(vArr, allowedVals, parmType, convertParmValueToUpperCase, isMixedCase)
        );
        if (isMultiInstance) {
          const wrappedParts = elemParts.map(part => `(${part})`);
          cmd += ` ${key}(${wrappedParts.join(' ')})`;
        } else {
          cmd += ` ${key}(${elemParts.join(' ')})`;
        }
      }
    } else if (hasQualChildren && Array.isArray(value)) {
      const defaultVal = defaults && defaults[key];
      const userChanged = presentParms?.has(key);
      const allEmptyOrDefault = Array.isArray(value[0])
        ? value.every((vArr: any, idx: number) =>
          Array.isArray(vArr)
            ? vArr.every((v: any, j: number) =>
            (v === undefined || v === null || v === '' ||
              (!userChanged &&
                defaultVal &&
                (Array.isArray(defaultVal[idx])
                  ? v.toString().trim().toUpperCase() === (defaultVal[idx][j] || '').toString().trim().toUpperCase()
                  : v.toString().trim().toUpperCase() === (defaultVal[j] || '').toString().trim().toUpperCase())
              )
            )
            )
            : (vArr === undefined || vArr === null || vArr === '' ||
              (!userChanged &&
                defaultVal &&
                vArr.toString().trim().toUpperCase() === (Array.isArray(defaultVal) ? (defaultVal[idx] || '') : defaultVal).toString().trim().toUpperCase()
              )
            )
        )
        : value.every((v: any, idx: number) =>
        (v === undefined || v === null || v === '' ||
          (!userChanged &&
            defaultVal &&
            v.toString().trim().toUpperCase() === (Array.isArray(defaultVal) ? (defaultVal[idx] || '') : defaultVal).toString().trim().toUpperCase()
          )
        )
        );

      if (allEmptyOrDefault) {
        continue;
      }

      if (Array.isArray(value[0])) {
        const qualParts = value.map((vArr: any) =>
          Array.isArray(vArr)
            ? vArr.slice().filter((x: any) => x !== undefined && x !== null && x !== '').map((v: string) => quoteIfNeeded(v, allowedVals, parmType, convertParmValueToUpperCase, isMixedCase)).join('/')
            : quoteIfNeeded(vArr, allowedVals, parmType, convertParmValueToUpperCase, isMixedCase)
        );
        if (isMultiInstance) {
          const wrappedParts = qualParts.map(part => `(${part})`);
          cmd += ` ${key}(${wrappedParts.join(' ')})`;
        } else {
          cmd += ` ${key}(${qualParts.join(' ')})`;
        }
      } else {
        const qualPart = value.slice().filter((x: any) => x !== undefined && x !== null && x !== '').map((v: string) => quoteIfNeeded(v, allowedVals, parmType, convertParmValueToUpperCase, isMixedCase)).join('/');
        cmd += ` ${key}(${qualPart})`;
      }
    } else if (Array.isArray(value)) {
      if (isMultiInstance) {
        if (hasElemChildren || hasQualChildren) {
          const wrappedValues = value.map(v => `(${quoteIfNeeded(v, allowedVals, parmType, convertParmValueToUpperCase, isMixedCase)})`);
          cmd += ` ${key}(${wrappedValues.join(' ')})`;
        } else {
          const quotedParts = value.filter(v => v !== undefined && v !== null && v !== '').map(v => quoteIfNeeded(v, allowedVals, parmType, convertParmValueToUpperCase, isMixedCase));
          cmd += ` ${key}(${quotedParts.join(' ')})`;
        }
      } else {
        const quotedParts = value.filter(v => v !== undefined && v !== null && v !== '').map(v => quoteIfNeeded(v, allowedVals, parmType, convertParmValueToUpperCase, isMixedCase));
        cmd += ` ${key}(${quotedParts.join(' ')})`;
      }
    } else {
      let q = quoteIfNeeded(String(value).trim(), allowedVals, parmType, convertParmValueToUpperCase, isMixedCase);
      cmd += ` ${key}(${q})`;
    }
  }
  return cmd;
}


function normalizeValue(val: any): any {
  // Handle string values
  if (typeof val === 'string') {
    let trimmed = val.trim();

    // Remove outer parentheses if present
    if (trimmed.startsWith('(') && trimmed.endsWith(')')) {
      trimmed = trimmed.slice(1, -1).trim();
    }

    // Handle qualified values (LIB/OBJ)
    if (trimmed.includes('/')) {
      return trimmed.split('/').map(s => s.trim().toUpperCase());
    }

    // Handle space-separated values (ELEM parts)
    if (trimmed.includes(' ')) {
      return trimmed.split(/\s+/).map(s => s.trim().toUpperCase());
    }

    // Single value
    return trimmed.toUpperCase();
  }

  // Handle array values - normalize each element
  if (Array.isArray(val)) {
    return val.map(v => normalizeValue(v));
  }

  return val;
}

function deepEqual(a: any, b: any): boolean {
  // Handle null/undefined
  if (a === null || a === undefined || b === null || b === undefined) {
    return a === b;
  }

  // If both are arrays
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!deepEqual(a[i], b[i])) return false;
    }
    return true;
  }

  // If both are strings (or can be converted to strings)
  if (typeof a === 'string' || typeof b === 'string') {
    return String(a).trim().toUpperCase() === String(b).trim().toUpperCase();
  }

  // Direct comparison for other types
  return a === b;
}

function isCLExpression(val: string): boolean {
  const trimmed = val.trim();
  const upper = trimmed.toUpperCase();

  if (!trimmed) return false;
  if (upper.startsWith('(') && upper.endsWith(')')) return true;

  // Named CL operators not always surfaced as token type "operator" by simple contains checks.
  const namedOps = [
    '*CAT', '*TCAT', '*BCAT',
    '*AND', '*OR', '*NOT',
    '*EQ', '*NE', '*GT', '*GE', '*LT', '*LE', '*NG', '*NL'
  ];
  if (namedOps.some(op => upper.includes(op))) return true;

  // Detect built-ins like %SST(...), %SUBSTRING(...), etc.
  if (/%[A-Z][A-Z0-9]*\s*\(/i.test(upper)) return true;

  // Tokenized detection catches symbolic operators across all expression families:
  // arithmetic (+ - * /), character (|| |> |<), logical (& | ¬), relational (= > < >= <= ¬= ¬> ¬<).
  try {
    const tokens = tokenizeCL(trimmed);
    return tokens.some(token => token.type === 'operator');
  } catch {
    return false;
  }
}

/**
 * Uppercase CL variable names in expressions while preserving quoted strings.
 * Example: 'Customer' *BCAT &custno → 'Customer' *BCAT &CUSTNO
 */
function uppercaseVariablesInExpression(val: string): string {
  let result = '';
  let i = 0;

  while (i < val.length) {
    const char = val[i];

    // Handle quoted strings - preserve them as-is
    if (char === "'") {
      // Find the end of the quoted string, handling escaped quotes ''
      result += char;
      i++;
      while (i < val.length) {
        result += val[i];
        if (val[i] === "'") {
          // Check if it's an escaped quote
          if (i + 1 < val.length && val[i + 1] === "'") {
            result += val[i + 1];
            i += 2;
          } else {
            // End of quoted string
            i++;
            break;
          }
        } else {
          i++;
        }
      }
    }
    // Handle hex literals X'...' - preserve them as-is
    else if ((char === 'X' || char === 'x') && i + 1 < val.length && val[i + 1] === "'") {
      result += char + "'";
      i += 2;
      while (i < val.length && val[i] !== "'") {
        result += val[i];
        i++;
      }
      if (i < val.length) {
        result += val[i]; // closing '
        i++;
      }
    }
    // Handle CL variables &NAME
    else if (char === '&') {
      // Capture the whole variable name
      let varName = '&';
      i++;
      while (i < val.length && /[A-Z0-9_$#@.]/i.test(val[i])) {
        varName += val[i];
        i++;
      }
      // Uppercase the variable name
      result += varName.toUpperCase();
    }
    // Handle built-in functions %FUNCTION
    else if (char === '%') {
      // Capture the whole function name
      let funcName = '%';
      i++;
      while (i < val.length && /[A-Z0-9]/i.test(val[i])) {
        funcName += val[i];
        i++;
      }
      // Uppercase the function name
      result += funcName.toUpperCase();
    }
    // Everything else - copy as-is
    else {
      result += char;
      i++;
    }
  }

  return result;
}

export function quoteIfNeeded(val: string, allowedVals: string[] = [], parmType: string = "", convertParmValueToUpperCase: boolean = true, isMixedCase: boolean = false): string {
  const trimmed = val.trim();
  const type = parmType.toUpperCase().replace(/^[*]/, "");

  // TYPE(*CMD || *CMDSTR) are never quote processed.
  if (type.startsWith('CMD')) {
    return trimmed;
  }

  // Logical expressions (Type=LGL) must be emitted as expressions, not string literals.
  if (type === 'LGL') {
    return convertParmValueToUpperCase ? uppercaseVariablesInExpression(trimmed) : trimmed;
  }

  function isCLQuotedString(s: string): boolean {
    if (s.length < 2 || !s.startsWith("'") || !s.endsWith("'")) return false;
    const inner = s.slice(1, -1);
    let i = 0;
    while (i < inner.length) {
      if (inner[i] === "'") {
        if (inner[i + 1] === "'") {
          i += 2; // Escaped ''
        } else {
          return false; // Unescaped single quote
        }
      } else {
        i++;
      }
    }
    return true;
  }

  // 1. Do not quote CL variable names, including qualified names (e.g., &COUNT, &CUSTOMER_ADDRESS)
  // Format: &NAME or &NAME_QUALIFIER where each part is up to 10 chars
  // Max length: &(10)_(10) = 22 chars total
  if (CL_VARIABLE_PATTERN.test(trimmed)) {
    return trimmed;
  }

  // 2. Do not quote hexadecimal notation: X'...' (case-insensitive)
  if (/^[xX]'[0-9A-Fa-f]*'$/.test(trimmed)) {
    return trimmed;
  }

  // 3. Do not quote allowed keywords or values (e.g. *YES, *FILE)
  if (allowedVals.some(v => v.toUpperCase() === trimmed.toUpperCase()) || trimmed.startsWith("*")) {
    return trimmed;
  }

  // 4. Already a properly quoted CL string
  if (isCLQuotedString(trimmed)) {
    return trimmed;
  }

  // 5. Double-quoted string from user input
  if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
    return trimmed;
  }

  // 6. Library-qualified name like QGPL/CUST or with variables like &RMTLIB/&RMTFILE
  {
    const qualParts = trimmed.split('/');
    if (qualParts.length === 2) {
      const [lib, name] = qualParts;
      const isLibValid = /^[A-Z$#@][A-Z0-9$#@_]{0,10}$/i.test(lib) || CL_VARIABLE_PATTERN.test(lib);
      const isNameValid = /^[A-Z$#@][A-Z0-9$#@_]{0,10}$/i.test(name) || CL_VARIABLE_PATTERN.test(name);
      if (isLibValid && isNameValid) {
        return trimmed;
      }
    }
  }

  // 6b. Plain character types (CHAR, DATE, etc.) that are NOT name-typed do not need to
  // satisfy CL "valid name" rules (which require a leading letter). A CHAR value such as
  // a product ID (5733WQX) or license-key fragment (04747B) is valid unquoted as long as
  // it contains no blanks or CL delimiter characters (space, parens, quotes, operators).
  // Only NAME-family types (NAME/PNAME/SNAME/CNAME) must match the valid-name pattern.
  const isNameTyped = ["NAME", "PNAME", "SNAME", "CNAME"].includes(type);
  if (!isNameTyped && /^[^\s()'"/=<>&|*+%]+$/.test(trimmed)) {
    return trimmed;
  }

  // 7. Unqualified valid CL name
  if (/^[A-Z$#@][A-Z0-9$#@_]{0,10}$/i.test(trimmed)) {
    return trimmed;
  }

  // 8. If type hints at NAME-like field and it's valid
  if (["NAME", "PNAME", "SNAME", "CNAME"].includes(type) && isValidName(trimmed, type)) {
    return trimmed;
  }

  // 9. CL expression (e.g., *IF &X = &Y)
  if (isCLExpression(trimmed)) {
    // Conditionally uppercase variables in the expression based on setting
    return convertParmValueToUpperCase ? uppercaseVariablesInExpression(val) : val;
  }

  // 10. Special case: empty quoted or blank
  if (trimmed === "''" || trimmed === "") {
    return "";
  }

  // 11. Numeric literal
  if (/^-?\d+(\.\d+)?$/.test(trimmed)) {
    return trimmed;
  }

  // 12. Recover unescaped single-quoted string
  if (trimmed.startsWith("'") && trimmed.endsWith("'")) {
    const inner = trimmed.slice(1, -1).replace(/'/g, "''");
    return `'${inner}'`;
  }

  // 13. Default: Quote and escape embedded single quotes
  return `'${trimmed.replace(/'/g, "''")}'`;
}


export function isValidName(val: string, nameType: string = 'NAME'): boolean {
  return isValidNameValue(val, undefined, nameType);
}


export function extractAllowedValsAndTypes(xml: string): { allowedValsMap: AllowedValsMap, parmTypeMap: ParmTypeMap } {
  const allowedValsMap: AllowedValsMap = {};
  const parmTypeMap: ParmTypeMap = {};
  const parser = new DOMParser();
  const doc = parser.parseFromString(xml, "application/xml");
  const parms = doc.getElementsByTagName("Parm");
  for (let i = 0; i < parms.length; i++) {
    const parm = parms[i];
    const kwd = parm.getAttribute("Kwd");
    if (!kwd) continue;
    parmTypeMap[kwd] = parm.getAttribute("Type") || "";
    const vals: string[] = [];
    // SpcVal
    const spcVals = parm.getElementsByTagName("SpcVal");
    for (let s = 0; s < spcVals.length; s++) {
      const values = spcVals[s].getElementsByTagName("Value");
      for (let v = 0; v < values.length; v++) {
        vals.push(values[v].getAttribute("Val") || "");
      }
    }
    // SngVal
    const sngVals = parm.getElementsByTagName("SngVal");
    for (let s = 0; s < sngVals.length; s++) {
      const values = sngVals[s].getElementsByTagName("Value");
      for (let v = 0; v < values.length; v++) {
        vals.push(values[v].getAttribute("Val") || "");
      }
    }
    // Value
    const values = parm.getElementsByTagName("Value");
    for (let v = 0; v < values.length; v++) {
      vals.push(values[v].getAttribute("Val") || "");
    }
    allowedValsMap[kwd] = vals.map(v => v.toUpperCase());
  }
  return { allowedValsMap, parmTypeMap };
}

// Helper function to wrap comment content across continuation lines with + symbols
function wrapCommentOnContinuationLines(
  formattedLines: string[],
  commentContent: string,
  commentIndent: string,
  rightMargin: number
): void {
  const words = commentContent.split(/\s+/);
  let currentContent = '';

  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    const testContent = currentContent ? currentContent + ' ' + word : word;
    const isFirstWord = i === 0;
    const isLastWord = i === words.length - 1;

    // For first line, use "/* " prefix, for others no prefix
    const prefix = isFirstWord ? '/* ' : '';
    const suffix = isLastWord ? ' */' : ' +';

    const testLine = commentIndent + prefix + testContent + suffix;

    if (testLine.length <= rightMargin || !currentContent) {
      currentContent = testContent;
    } else {
      // Current line is full, push it and start new line
      const linePrefix = currentContent === testContent ? '/* ' : '';
      formattedLines.push(commentIndent + linePrefix + currentContent + ' +');
      currentContent = word;
    }
  }

  // Push final line with closing */
  if (currentContent) {
    const hasOpening = currentContent === words.join(' '); // All words fit on one line
    const prefix = hasOpening ? '/* ' : '';
    formattedLines.push(commentIndent + prefix + currentContent + ' */');
  }
}

export function formatCLSource(
  allLines: string[],
  options: FormatOptions,
  startIndex = 0
): string[] {
  let level = 1;
  let fromCase = '';
  let toCase = '';
  const lowercase = 'abcdefghijklmnopqrstuvwxyz';
  const uppercase = lowercase.toUpperCase();

  // Set up case conversion
  switch (options.cvtcase) {
    case '*UPPER':
      fromCase = lowercase;
      toCase = uppercase;
      break;
    case '*LOWER':
      fromCase = uppercase;
      toCase = lowercase;
      break;
    default:
      break;
  }

  const outputLines: string[] = [];
  let idx = startIndex;

  // Create a simple document-like object for collectCLCmdFromLine
  const mockDoc = {
    lineCount: allLines.length,
    lineAt: (index: number) => ({
      text: allLines[index] || ''
    })
  } as vscode.TextDocument;

  while (idx < allLines.length) {
    const currentLine = allLines[idx];
    const trimmedLine = currentLine.trim();

    // Handle empty lines - check trimmed length to preserve blank lines
    if (trimmedLine.length === 0) {
      outputLines.push('');
      idx++;
      continue;
    }

    // Handle comment lines
    if (trimmedLine.startsWith('/*')) {
      if (options.indrmks === '*NO') {
        // Keep comment at original position
        outputLines.push(currentLine);
      } else {
        // Indent comment to current level
        const commentIndent = level > 1 ? ' '.repeat(options.indcol * (level - 1)) : '';
        outputLines.push(commentIndent + trimmedLine);
      }
      idx++;
      continue;
    }

    // Use collectCLCmdFromLine to get the complete command and any trailing comment
    const cmdResult = collectCLCmdFromLine(mockDoc, idx);
    let command = cmdResult.command;
    const trailingComment = cmdResult.comment; // Use the comment from collectCLCmdFromLine
    idx = cmdResult.endLine + 1; // Move past the command

    // Handle CL tags (labels ending with :)
    let label: string | undefined;
    if (command.includes(':')) {
      const colonIdx = command.indexOf(':');
      const possibleTag = command.substring(0, colonIdx + 1).trim();
      if (/^[A-Z_][A-Z0-9_]*:$/.test(possibleTag)) {
        // Extract label
        label = possibleTag.slice(0, -1); // Remove the colon
        if (options.cvtcase !== '*NONE') {
          label = translateCase(label, fromCase, toCase);
        }

        // Get the rest after the tag
        command = command.substring(colonIdx + 1).trim();
        if (!command) {
          // Just a label line
          outputLines.push(label + ':');
          continue;
        }
      }
    }

    // Tokenize and format the command using formatCL_SEU
    try {
      const tokens = tokenizeCL(command);
      let node = parseCL(tokens, trailingComment);

      // Apply case conversion to the command name and parameter keywords if needed
      ({ ast: node, label } = applyCmdAndParmNameCase(node, label, options.cvtcase));

      // Format using the proper CL formatter
      // Get VS Code configuration for formatting
      const config = vscode.workspace.getConfiguration('clPrompter');
      const formatted = formatCLCommand_v2(node, label, {
        leftMargin: config.get<number>('formatCmdPosition', 14),
        rightMargin: config.get<number>('formatRightMargin', 70),
        contIndent: config.get<number>('formatContinuePosition', 27),
        continuationChar: '+',
        labelPosition: config.get<number>('formatLabelPosition', 2),
        kwdPosition: config.get<number>('formatKwdPosition', 25)
      });

      // Split into lines
      const formattedLines = formatted.split('\n');

      outputLines.push(...formattedLines);

      // Update nesting level based on command
      const upperCmd = command.toUpperCase();
      if (upperCmd.includes(' DO ') || upperCmd.startsWith('DO ') || upperCmd.endsWith(' DO')) {
        level++;
      }
      if (upperCmd.includes('ENDDO')) {
        level = Math.max(1, level - 1);
      }
    } catch (error) {
      // If tokenization fails, fall back to simple formatting
      console.error('[formatCLSource] Tokenization failed:', error);
      if (label) {
        outputLines.push(label + ':');
      }
      outputLines.push(...writeFormatted(command, level, options));
    }
  }

  return outputLines;
}

export function formatCLCommandText(commandText: string, cvtcase: CaseOption): string {
  const text = String(commandText ?? '');
  if (!text.trim() || cvtcase === '*NONE') {
    return text;
  }

  const firstLine = text.split(/\r?\n/)[0] ?? '';
  const firstLineTrimmed = firstLine.trim();
  if (!firstLineTrimmed) {
    return text;
  }

  const commandMatch = firstLineTrimmed.match(/^([^\s]+)(?:\s+([\s\S]*))?$/);
  if (!commandMatch) {
    return text;
  }

  const cmdName = commandMatch[1];
  const parmStr = commandMatch[2] ?? '';

  try {
    const { tokenizeCL, parseCL, applyCmdAndParmNameCase } = require('./tokenizeCL');
    const tokens = tokenizeCL(`${cmdName} ${parmStr}`.trim());
    let ast: CLNode = parseCL(tokens);
    ({ ast } = applyCmdAndParmNameCase(ast, undefined, cvtcase));
    return serializeCLNodePlain(ast);
  } catch {
    return text;
  }
}

function serializeCLNodePlain(node: CLNode): string {
  const parts: string[] = [];

  if (node.name) {
    parts.push(node.name);
  }

  for (const parm of node.parameters) {
    const serializedValue = serializeCLValuePlain(parm.value);
    if (parm.name.startsWith('__pos')) {
      if (serializedValue) {
        parts.push(serializedValue);
      }
      continue;
    }

    parts.push(`${parm.name}(${serializedValue})`);
  }

  if (node.comment) {
    parts.push(node.comment);
  }

  return parts.join(' ');
}

function serializeCLValuePlain(value: CLValue | any): string {
  if (typeof value === 'string') {
    return value;
  }

  if (Array.isArray(value)) {
    return value.map((item) => serializeCLValuePlain(item)).filter(item => item.length > 0).join(' ');
  }

  if (value && typeof value === 'object') {
    if ('type' in value && value.type === 'expression' && Array.isArray(value.tokens)) {
      const exprText = value.tokens.map((token: { value: string }) => token.value).join('');
      return value.wrapped ? `(${exprText})` : exprText;
    }

    if ('function' in value && Array.isArray(value.args)) {
      return `${value.function}(${value.args.map((arg: CLValue) => serializeCLValuePlain(arg)).join(' ')})`;
    }

    if ('type' in value && value.type === 'command_call' && typeof value.name === 'string' && Array.isArray(value.parameters)) {
      return serializeCLNodePlain(value as CLNode);
    }
  }

  return '';
}

// --- Helper Functions ---

export function translateCase(str: string, fromCase: string, toCase: string): string {
  let result = '';
  for (const ch of str) {
    const idx = fromCase.indexOf(ch);
    result += idx >= 0 ? toCase[idx] : ch;
  }
  return result;
}

function convertCaseWithQuotes(input: string, fromCase: string, toCase: string): string {
  let result = '';
  let inQuote = false;
  for (const ch of input) {
    if (ch === "'") {
      inQuote = !inQuote;
      result += ch;
    } else if (!inQuote) {
      const idx = fromCase.indexOf(ch);
      result += idx >= 0 ? toCase[idx] : ch;
    } else {
      result += ch;
    }
  }
  return result;
}

function formatDCL(input: string): string {
  // Align DCL parameters (simple version)
  const parts = input.trim().split(/\s+/);
  const dcl = parts[0];
  const variable = (parts[1] || '').padEnd(17, ' ');
  const type = (parts[2] || '').padEnd(12, ' ');
  let varlen = '';
  let other = '';
  if (parts[3] && parts[3].toUpperCase().startsWith('LEN(')) {
    varlen = parts[3].padEnd(11, ' ');
    other = parts.slice(4).join(' ');
  } else {
    other = parts.slice(3).join(' ');
  }
  return `${dcl} ${variable}${type}${varlen}${other}`;
}

function writeFormatted(
  input: string,
  level: number,
  options: FormatOptions
): string[] {
  // Indent based on nesting level
  let indent = '';
  if (level <= 10) {
    indent = ' '.repeat(options.indcol * (level - 1) + options.bgncol);
  } else {
    indent = ' '.repeat(options.indcol * 9 + options.bgncol);
  }
  const maxlength = 70 - indent.length;
  const lines: string[] = [];

  const lastNonSpaceChar = (s: string): string => {
    for (let i = s.length - 1; i >= 0; i--) {
      const ch = s[i];
      if (ch !== ' ' && ch !== '\t') return ch;
    }
    return '';
  };
  const needsLeadingSpace = (prevTail: string, nextHead: string): boolean => {
    if (!prevTail || !nextHead) return false;
    // Treat '/', '&', quotes, parens, operators as tokens
    const prevToken = /[A-Za-z0-9_*')&/]/.test(prevTail);
    const nextToken = /['"(A-Za-z0-9_*&/]/.test(nextHead);
    return prevToken && nextToken;
  };

  let inputLeft = input;
  let continued = false;
  let prevTail = '';

  // Helper to check if we're inside a quoted string at the break point
  const isInsideQuotes = (text: string): boolean => {
    let inQuote = false;
    for (let i = 0; i < text.length; i++) {
      if (text[i] === "'") {
        // Check for doubled quote (escaped)
        if (i + 1 < text.length && text[i + 1] === "'") {
          i++; // Skip the doubled quote
          continue;
        }
        inQuote = !inQuote;
      }
    }
    return inQuote;
  };

  while (inputLeft.length > 0) {
    let chunk = '';
    const limit = (!continued ? maxlength : (maxlength - options.indcont));

    if (inputLeft.length <= limit) {
      chunk = inputLeft;
      inputLeft = '';
      // Ensure leading space on continued lines if we split between tokens previously
      if (continued && chunk.length > 0 && chunk[0] !== ' ' && needsLeadingSpace(prevTail, chunk[0])) {
        chunk = ' ' + chunk;
      }
    } else {
      // Break at last space before limit
      let breakPos = inputLeft.lastIndexOf(' ', limit - 1);
      if (breakPos <= 0) { breakPos = limit - 1; }

      // Left piece FOR THIS LINE; drop trailing spaces
      const leftPiece = inputLeft.slice(0, breakPos).replace(/[ \t]+$/, '');

      // Check if we're breaking inside a quoted string
      const inQuotes = isInsideQuotes(leftPiece);

      // If inside quotes, no space before +; otherwise add space
      chunk = inQuotes ? leftPiece + '+' : leftPiece + ' +';

      // Remainder AFTER the split-space (skip it explicitly)
      const remainder = inputLeft.slice(breakPos + 1);
      inputLeft = remainder;

      // Record tail before we add " +" and track if we're continuing inside quotes
      prevTail = lastNonSpaceChar(leftPiece);
      const wasInQuotes = inQuotes;

      // Push this wrapped line now
      if (continued) {
        lines.push(indent + ' '.repeat(options.indcont) + chunk);
      } else {
        lines.push(indent + chunk);
      }
      continued = true;

      // Before next iteration, if remainder starts with a token and prevTail is a token,
      // insert a leading space to preserve separation
      // BUT: Don't add space if we broke inside a quoted string
      if (!wasInQuotes && inputLeft.length > 0 && inputLeft[0] !== ' ' && needsLeadingSpace(prevTail, inputLeft[0])) {
        inputLeft = ' ' + inputLeft;
      }

      continue;
    }

    // Push the final/non-wrapped chunk
    if (continued) {
      lines.push(indent + ' '.repeat(options.indcont) + chunk);
    } else {
      lines.push(indent + chunk);
    }
  }
  return lines;
}

export function safeExtractKwdArg(cmd: string, kwd: string): string | null {
  const s = String(cmd ?? '');
  const kwdU = kwd.toUpperCase();
  let inStr = false, quote: "'" | '"' | '' = '';
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (inStr) {
      if (ch === quote) {
        if (quote === "'" && s[i + 1] === "'") { i++; continue; }
        inStr = false; quote = '';
      }
      continue;
    } else if (ch === "'" || ch === '"') { inStr = true; quote = ch as any; continue; }

    if (ch.toUpperCase() === kwdU[0]) {
      let k = 0;
      while (k < kwdU.length && s[i + k] && s[i + k].toUpperCase() === kwdU[k]) k++;
      if (k === kwdU.length) {
        let j = i + k;
        while (j < s.length && (s[j] === ' ' || s[j] === '\t')) j++;
        if (s[j] === '(') {
          let depth = 1; inStr = false; quote = ''; let p = j + 1;
          while (p < s.length && depth > 0) {
            const c = s[p];
            if (inStr) {
              if (c === quote) {
                if (quote === "'" && s[p + 1] === "'") { p += 2; continue; }
                inStr = false; quote = '';
              }
            } else {
              if (c === "'" || c === '"') { inStr = true; quote = c as any; }
              else if (c === '(') depth++;
              else if (c === ')') { depth--; if (depth === 0) return s.slice(j + 1, p); }
            }
            p++;
          }
          return null;
        }
      }
    }
  }
  return null;
}



export function rewriteLeadingPositionalsByList(fullCmd: string, positionalKwds: string[], cmdMaxPos?: number): string {
  const tokens = tokenizeCL(fullCmd);
  if (!tokens.length || positionalKwds.length === 0) return fullCmd;
  const cmdIdx = tokens.findIndex(t => t.type === 'command');
  if (cmdIdx < 0) return fullCmd;

  const limit = Number.isFinite(cmdMaxPos as number) && (cmdMaxPos as number)! >= 0
    ? Math.min(positionalKwds.length, (cmdMaxPos as number))
    : positionalKwds.length;

  const kwdList = positionalKwds.slice(0, limit);
  const outVals = tokens.map(t => t.value);
  const isNamedAt = (idx: number) => tokens[idx]?.type === 'keyword' && tokens[idx + 1]?.type === 'paren_open';

  let i = cmdIdx + 1, posIdx = 0;
  while (i < tokens.length && posIdx < kwdList.length) {
    const t = tokens[i];
    if (t.type === 'space') { i++; continue; }
    if (isNamedAt(i)) break;

    if (t.type === 'paren_open') {
      let depth = 1, j = i + 1;
      while (j < tokens.length && depth > 0) {
        if (tokens[j].type === 'paren_open') depth++;
        else if (tokens[j].type === 'paren_close') depth--;
        j++;
      }
      const closeIdx = j - 1;
      if (closeIdx <= i) break;
      const inner = tokens.slice(i + 1, closeIdx).map(x => x.value).join('');
      const kwd = kwdList[posIdx++];
      outVals[i] = `${kwd}(${inner})`;
      for (let k = i + 1; k <= closeIdx; k++) outVals[k] = '';
      i = closeIdx + 1;
      continue;
    }

    const isBareKeyword = t.type === 'keyword' && tokens[i + 1]?.type !== 'paren_open';
    const isPositional = isBareKeyword || t.type === 'value' || t.type === 'string' || t.type === 'variable' || t.type === 'symbolic_value' || t.type === 'function';
    if (!isPositional) break;

    const kwd = kwdList[posIdx++];
    outVals[i] = `${kwd}(${t.value})`;
    i++;
  }

  return outVals.join('');
}

