function equalScriptProperties(a: any, b: any): boolean {
    if (Object.is(a, b)) return true;
    if (!a || !b || typeof a !== "object" || typeof b !== "object" || Array.isArray(a) !== Array.isArray(b)) return false;

    // Script arrays serialize by index. A single terrain light map has 66,049 entries.
    if (Array.isArray(a)) {
        if (a.length !== b.length) return false;
        let i = 0;
        for (; i < a.length; i++) {
            if (!(i in a) || !(i in b)) break; // compare sparse arrays by their own keys below
            if (!equalScriptProperties(a[i], b[i])) return false;
        }
        if (i === a.length) return true;
    }

    const keys = Object.keys(a);

    if (keys.length !== Object.keys(b).length) return false;

    for (let i = 0; i < keys.length; i++) {
        const key = keys[i];

        if (!Object.prototype.hasOwnProperty.call(b, key) || !equalScriptProperties(a[key], b[key])) return false;
    }

    return true;
}

export default equalScriptProperties;
