export declare const hasGlob: (pattern: string) => boolean;
/**
 * The files under `cwd` that match the patterns, sorted, each once, with forward slashes. A pattern without glob
 * characters is returned as written, whether or not the file exists, so a mistyped name is reported by the caller.
 */
export declare function expandPatterns(patterns: string[], cwd: string): string[];
