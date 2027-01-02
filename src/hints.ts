/** A line of key hints. Those at the end of `hints` are left out if it gets too long, but never the `always` ones. */
export function fitHints(hints: readonly string[], always: readonly string[], width: number): string {
    const line = (count: number) => [...hints.slice(0, count), ...always].join('  ');
    let count = hints.length;
    while (count > 0 && line(count).length > width) count--;
    return line(count);
}
