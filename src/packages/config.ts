/** Where the package manager gets its data. Everything here is a public, read-only URL. */
export const CATALOG_URL =
  "https://raw.githubusercontent.com/kyledev29/TypstPackageIndex/refs/heads/main/typst-packages.json";
/**
 * File list of every package version ({"name": {"1.2.3": ["LICENSE", "src/", …"]}).
 * Used to show the source tree of a package and to let the AI browse its files.
 */
export const TREE_URL =
  "https://raw.githubusercontent.com/kyledev29/TypstPackageIndex/refs/heads/main/typst-packages-tree.json";
/** Official registry: <REGISTRY_URL>/<name>-<version>.tar.gz */
export const REGISTRY_URL = "https://packages.typst.org/preview";
/** Source tree of the official registry, used for README, LICENSE and thumbnails. */
export const RAW_URL = "https://raw.githubusercontent.com/typst/packages/main/packages/preview";
/** GitHub REST API of the registry repository (public, no token needed). */
export const GITHUB_API_URL = "https://api.github.com/repos/typst/packages";
export const GITHUB_URL = "https://github.com/typst/packages/tree/main/packages/preview";
/** The catalog is refreshed in the background when the cached copy is older than this. */
export const CATALOG_TTL_MS = 6 * 60 * 60 * 1000;
