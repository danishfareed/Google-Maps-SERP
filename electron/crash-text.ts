/** Text cleaning for crash reports. No Electron imports, so it can be tested. */
import os from 'os';

/**
 * Remove the user's name from paths. The data folder is inside the home
 * directory on every platform, so that is covered as well.
 */
export function sanitizePaths(text: string, home: string = os.homedir()): string {
  return (home ? text.split(home).join('<home>') : text)
    .replace(/[A-Z]:\\Users\\[^\\\n"']+/gi, '<home>')
    .replace(/\/(home|Users)\/[^\s/"']+/g, '<home>');
}

/**
 * The last entries of the log without the output of the server process, which
 * contains keywords and business names. An entry starts with "[time] [level]"
 * and can span several lines.
 */
export function tailWithoutServerOutput(log: string, maxLines: number): string {
  return log
    .split(/\n(?=\[\d{4}-\d\d-\d\dT[^\]]*\] \[)/)
    .filter((entry) => entry.trim() && !/^\[[^\]]*\] \[\w+\] \[next\]/.test(entry))
    .join('\n')
    .split('\n')
    .slice(-maxLines)
    .join('\n');
}
