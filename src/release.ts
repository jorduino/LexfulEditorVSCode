/** The parts of GitHub's answer about a release that we use. */
export interface GitHubRelease {
  tag_name: string;
  html_url: string;
  assets: { name: string; browser_download_url: string; digest?: string | null }[];
}

export interface Update {
  version: string;
  page: string;
  download: string;
  /** What the file's SHA-256 checksum should be. */
  sha256: string;
}

/** Returns the update, or undefined if this version is already the latest. */
export function findUpdate(release: GitHubRelease, installed: string, downloads: string): Update | undefined {
  const version = release.tag_name.replace(/^v/, "");
  if (!isNewer(version, installed)) {
    return undefined;
  }
  const file = release.assets.find(({ name }) => name.endsWith(".vsix"));
  const sha256 = /^sha256:([0-9a-f]{64})$/i.exec(file?.digest ?? "")?.[1];
  if (!file || !sha256 || !file.browser_download_url.startsWith(downloads)) {
    throw new Error(`Version ${version} is out, but its file can't be checked. Download it from GitHub instead.`);
  }
  return { version, page: release.html_url, download: file.browser_download_url, sha256: sha256.toLowerCase() };
}

/** Compares versions like 0.6.10 and 0.6.9 by number. Anything else never counts as newer. */
export function isNewer(candidate: string, installed: string): boolean {
  const a = parse(candidate);
  const b = parse(installed);
  if (!a || !b) {
    return false;
  }
  const index = a.findIndex((part, position) => part !== b[position]);
  return index !== -1 && (a[index] ?? 0) > (b[index] ?? 0);
}

function parse(version: string): number[] | undefined {
  return /^\d+\.\d+\.\d+$/.test(version) ? version.split(".").map(Number) : undefined;
}
