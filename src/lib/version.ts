/** True when `candidate` ("1.10.0") is a later release than `current` ("1.9.6"). */
export function isNewerVersion(candidate: string, current: string): boolean {
    const parse = (version: string) => version.trim().match(/^v?(\d+)\.(\d+)\.(\d+)/)?.slice(1).map(Number);
    const a = parse(candidate);
    const b = parse(current);
    if (!a || !b) return false;
    const i = a.findIndex((n, index) => n !== b[index]);
    return i !== -1 && a[i] > b[i];
}
