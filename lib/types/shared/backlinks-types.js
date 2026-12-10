/**
 * Browser-safe and Host-shared data structures for the backlinks capability seam.
 */
/** Exhaustiveness helper for closed discriminated unions. */
export function assertNever(_value, message) {
    throw new Error(message);
}
function findOpeningTagEnd(html, startAfterTagName) {
    let quote = null;
    for (let i = startAfterTagName; i < html.length; i += 1) {
        const ch = html[i];
        if (quote !== null) {
            if (ch === quote)
                quote = null;
            continue;
        }
        if (ch === '"' || ch === "'") {
            quote = ch;
            continue;
        }
        if (ch === '>')
            return i;
    }
    return -1;
}
function rewriteAnchorOpeningTag(rawTag) {
    const prefix = rawTag.slice(0, 2);
    const innerEnd = rawTag.length - 1;
    const keptChunks = [];
    let trailingClose = '>';
    let k = 2;
    while (k < innerEnd) {
        const wsStart = k;
        while (k < innerEnd && /\s/u.test(rawTag[k]))
            k += 1;
        if (k >= innerEnd)
            break;
        if (rawTag[k] === '/' && k + 1 === innerEnd) {
            trailingClose = `${rawTag.slice(wsStart, k)}/>`;
            break;
        }
        const nameStart = k;
        while (k < innerEnd && !/[\s=/>]/u.test(rawTag[k]))
            k += 1;
        if (k === nameStart) {
            keptChunks.push(rawTag.slice(wsStart, k + 1));
            k += 1;
            continue;
        }
        const attrName = rawTag.slice(nameStart, k);
        const afterName = k;
        while (k < innerEnd && /\s/u.test(rawTag[k]))
            k += 1;
        if (k < innerEnd && rawTag[k] === '=') {
            k += 1;
            while (k < innerEnd && /\s/u.test(rawTag[k]))
                k += 1;
            if (k < innerEnd && (rawTag[k] === '"' || rawTag[k] === "'")) {
                const q = rawTag[k];
                k += 1;
                while (k < innerEnd && rawTag[k] !== q)
                    k += 1;
                if (k < innerEnd && rawTag[k] === q)
                    k += 1;
            }
            else {
                while (k < innerEnd && !/\s/u.test(rawTag[k])) {
                    if (rawTag[k] === '/' && k + 1 === innerEnd)
                        break;
                    k += 1;
                }
            }
        }
        else {
            k = afterName;
        }
        if (attrName.toLowerCase() !== 'rel') {
            keptChunks.push(rawTag.slice(wsStart, k));
        }
    }
    return `${prefix}${keptChunks.join('')} rel="nofollow"${trailingClose}`;
}
/**
 * Forces every `<a ...>` opening tag in reciprocal badge HTML to carry pure `rel="nofollow"`,
 * stripping/overwriting any existing `rel` attribute (`noopener`, `noreferrer`, `dofollow`, etc.).
 */
export function enforceNofollowOnAnchors(html) {
    let out = '';
    let i = 0;
    while (i < html.length) {
        if (html.startsWith('<!--', i)) {
            const commentEnd = html.indexOf('-->', i + 4);
            if (commentEnd === -1) {
                out += html.slice(i);
                break;
            }
            out += html.slice(i, commentEnd + 3);
            i = commentEnd + 3;
            continue;
        }
        if (html[i] === '<'
            && i + 2 < html.length
            && (html[i + 1] === 'a' || html[i + 1] === 'A')
            && /[\s>/]/u.test(html[i + 2])) {
            const tagEnd = findOpeningTagEnd(html, i + 2);
            if (tagEnd === -1) {
                out += html.slice(i);
                break;
            }
            out += rewriteAnchorOpeningTag(html.slice(i, tagEnd + 1));
            i = tagEnd + 1;
            continue;
        }
        out += html[i];
        i += 1;
    }
    return out;
}
